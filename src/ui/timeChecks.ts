/**
 * The queue that checks saved drivers' times: each one races alone on every circuit, a few steps
 * at a time inside the page's frames. One driver over twelve circuits takes from under a tenth of a
 * second (it leaves the track early) to over a second (every race runs to its time limit), far too
 * long for one frame, so the work is cut into blocks and each frame gets a budget of milliseconds.
 * Pure (no DOM), so it runs under Node with a fake clock.
 */
import type { SimConfig } from '../core/config';
import { CHECK_TRACK_IDS, CircuitCheck, type CircuitResult } from '../core/evaluation';

/**
 * Control steps per block. The clock is read only between blocks, so this is how far a frame can
 * overrun its budget: 250 steps take about a millisecond.
 */
export const CHECK_CHUNK = 250;

export interface CheckListener {
  /** `done` of the `total` circuits are checked; called as each one ends. */
  progress(id: string, done: number, total: number): void;
  /** The driver's times, one per circuit in the queue's order; it has left the queue. */
  finished(id: string, results: CircuitResult[]): void;
}

/** A driver in the queue, with the circuits it has done and the race it is in. */
interface Job {
  readonly id: string;
  readonly genome: Float32Array;
  readonly results: CircuitResult[];
  race: CircuitCheck | null;
}

export class TimeChecks {
  private readonly queue: Job[] = [];

  constructor(
    private readonly cfg: SimConfig,
    private readonly listener: CheckListener,
    private readonly trackIds: readonly string[] = CHECK_TRACK_IDS,
  ) {}

  /**
   * Puts a driver at the back of the queue, unless it is waiting already. The genome is copied: the
   * queue races its own weights, whatever the caller does later with the array it handed in.
   */
  enqueue(id: string, genome: Float32Array): void {
    if (this.queue.some((job) => job.id === id)) return;
    this.queue.push({ id, genome: genome.slice(), results: [], race: null });
  }

  /** Takes a driver out of the queue, its race too if it is running: a deleted driver is never finished. */
  cancel(id: string): void {
    const index = this.queue.findIndex((job) => job.id === id);
    if (index >= 0) this.queue.splice(index, 1);
  }

  /** How many drivers are waiting, the one being checked included. */
  get pending(): number {
    return this.queue.length;
  }

  /**
   * Checks the first driver in the queue, circuit after circuit, in blocks of CHECK_CHUNK steps,
   * moving on to the next driver when one is done. Stops once `budgetMs` have passed by `now`, or the
   * queue is empty, but always runs at least one block: a page that never has time to spare still
   * gets its times checked, a block per frame.
   */
  run(budgetMs: number, now: () => number): void {
    const start = now();
    const total = this.trackIds.length;
    for (;;) {
      const job = this.queue[0];
      if (!job) return;
      if (job.results.length < total) {
        job.race ??= new CircuitCheck(job.genome, this.cfg, this.trackIds[job.results.length]);
        const result = job.race.advance(CHECK_CHUNK);
        if (result) {
          job.results.push(result);
          job.race = null;
          this.listener.progress(job.id, job.results.length, total);
        }
      }
      if (job.results.length === total) {
        // Looked up again, not assumed first: the listener may have cancelled it in progress().
        const index = this.queue.indexOf(job);
        if (index >= 0) {
          this.queue.splice(index, 1);
          this.listener.finished(job.id, job.results);
        }
      }
      if (now() - start >= budgetMs) return;
    }
  }
}
