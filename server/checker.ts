/**
 * The races that time a driver sent to the ranking, the only times the ranking counts.
 *
 * A driver takes from 0.1 to 1.5 s to race on every circuit, too long for the thread that answers
 * requests, so the races run in worker threads, a few at a time, behind a line of bounded length:
 * past that the server says it is busy rather than keep a sender waiting beyond its time-out.
 *
 * Both sides of the worker protocol live here. The server is built into one file that is started
 * again as each worker; that file calls `serveChecks` when it is not the main thread.
 */
import { parentPort, Worker } from 'node:worker_threads';
import type { SimConfig } from '../src/core/config';
import { evaluatePilot, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';

/** Races a driver, given as encodeGenome text, on every circuit it is checked on. */
export type CheckRun = (genomeText: string) => Promise<CircuitResult[]>;

/**
 * Runs at most `workers` checks at once, in order of arrival, with at most `limit` more waiting.
 * A failed run fails its own request only.
 */
export class CheckQueue {
  private running = 0;
  /** The requests waiting for a free worker, first come first; each starts its run when called. */
  private readonly line: Array<() => void> = [];

  constructor(
    private readonly run: CheckRun,
    private readonly workers: number,
    private readonly limit: number,
  ) {}

  /** The driver's results, or null when `limit` requests are waiting already. */
  check(genomeText: string): Promise<CircuitResult[]> | null {
    // Requests wait only while every worker is busy, so one that finds a worker free jumps no one.
    if (this.running < this.workers) return this.start(genomeText);
    if (this.line.length >= this.limit) return null;
    return new Promise((resolve, reject) => {
      this.line.push(() => void this.start(genomeText).then(resolve, reject));
    });
  }

  /** How many requests wait for a worker. */
  get waiting(): number {
    return this.line.length;
  }

  private start(genomeText: string): Promise<CircuitResult[]> {
    this.running++;
    let race: Promise<CircuitResult[]>;
    try {
      race = this.run(genomeText);
    } catch (error) {
      // A run that throws instead of rejecting still fails its own request only, and frees its place.
      race = Promise.reject(error);
    }
    return race.finally(() => {
      this.running--;
      this.line.shift()?.();
    });
  }
}

/**
 * The genome in `genomeText` raced on every checked circuit. Throws on text that is not a genome of
 * this network: a submission is checked before it is queued, but a genome is never raced unread.
 */
function checkGenome(genomeText: string, cfg: SimConfig): CircuitResult[] {
  const genome = decodeGenome(genomeText, genomeSize(netShape(cfg)));
  if (!genome) throw new Error('not a genome of this network');
  return evaluatePilot(genome, cfg);
}

/** Races in this thread, blocking it while they run: for tests. */
export function inProcessRun(cfg: SimConfig): CheckRun {
  return async (genomeText) => checkGenome(genomeText, cfg);
}

/** What the main thread asks a worker: a driver to time, and the number its answer comes back with. */
interface CheckRequest {
  n: number;
  genome: string;
}

/** A worker's answer: the driver's results, or why it could not time it. */
type CheckAnswer = { n: number; results: CircuitResult[] } | { n: number; error: string };

/** The worker's side: answers every request its main thread sends, one at a time, for as long as it lives. */
export function serveChecks(cfg: SimConfig): void {
  const port = parentPort;
  if (!port) throw new Error('serveChecks runs in a worker thread only');
  port.on('message', ({ n, genome }: CheckRequest) => {
    let answer: CheckAnswer;
    try {
      answer = { n, results: checkGenome(genome, cfg) };
    } catch (error) {
      answer = { n, error: error instanceof Error ? error.message : String(error) };
    }
    port.postMessage(answer);
  });
}

/** A worker, and the requests it was sent that it has not answered, by number. */
interface Place {
  worker: Worker;
  pending: Map<number, { resolve: (results: CircuitResult[]) => void; reject: (error: unknown) => void }>;
}

/**
 * The main thread's side: `count` workers, each a `new Worker(file)` that lives until `close`.
 * Answers may come back in any order, so each request carries a number and its answer is matched
 * by it. A worker that stops fails the requests it held and is replaced by the next request that
 * needs its place: started there and not at once, one that dies as it starts cannot spin.
 */
export function workerRun(file: URL, count: number): { run: CheckRun; close(): Promise<void> } {
  const places: Array<Place | null> = [];
  let last = 0;
  let closed = false;

  /** Fails what the place held and frees it. A worker that throws sends 'error', then 'exit': only the first counts. */
  const lose = (place: Place, error: unknown) => {
    const index = places.indexOf(place);
    if (index < 0) return;
    places[index] = null;
    for (const request of place.pending.values()) request.reject(error);
    place.pending.clear();
  };

  const startWorker = (): Place => {
    const place: Place = { worker: new Worker(file), pending: new Map() };
    place.worker.on('message', (answer: CheckAnswer) => {
      const request = place.pending.get(answer.n);
      if (!request) return;
      place.pending.delete(answer.n);
      if ('results' in answer) request.resolve(answer.results);
      else request.reject(new Error(answer.error));
    });
    place.worker.on('error', (error) => lose(place, error));
    place.worker.on('exit', (code) => lose(place, new Error(`a check worker stopped with code ${code}`)));
    return place;
  };

  for (let i = 0; i < count; i++) places.push(startWorker());

  const run: CheckRun = (genomeText) => {
    if (closed) return Promise.reject(new Error('the check workers are closed'));
    // The place with the fewest requests: with a CheckQueue of as many workers in front, an idle one.
    let index = 0;
    const load = (i: number) => places[i]?.pending.size ?? 0;
    for (let i = 1; i < places.length; i++) if (load(i) < load(index)) index = i;
    const place = (places[index] ??= startWorker());
    const n = ++last;
    return new Promise((resolve, reject) => {
      place.pending.set(n, { resolve, reject });
      place.worker.postMessage({ n, genome: genomeText } satisfies CheckRequest);
    });
  };

  const close = async () => {
    closed = true;
    const live = places.filter((place): place is Place => place !== null);
    for (const place of live) lose(place, new Error('the check workers were closed'));
    await Promise.all(live.map((place) => place.worker.terminate()));
  };

  return { run, close };
}
