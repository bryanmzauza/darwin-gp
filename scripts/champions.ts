/**
 * Trains, offline, the champion that ships for each real circuit, and writes them into
 * src/core/champions.ts.
 *
 *   npm run champions -- --track interlagos,spa --seeds 4 --generations 400
 *
 * For every circuit (`--track`, default: all of them) and seed it trains from scratch with 'es' and
 * 60 cars for `--generations` generations. The training's score counts the average speed of the
 * whole race, the standing start included, while the checked lap is the last one alone: the best
 * scorer is not always the quickest on the clock. So each time a generation brings a new champion,
 * that driver races alone on the circuit as the page times it (evaluateCircuit), and the quickest
 * checked lap is kept; across the seeds the quickest wins again. Its seed and generation are enough
 * to train it again.
 *
 * The new champions are merged into the ones the file holds: circuits left out of `--track` keep
 * theirs, and so does the universal driver; a circuit where no driver completed its race gets no
 * new champion. Any entry of another BRAIN_VERSION is dropped instead, whatever circuits the run
 * trains. `--out <file>` writes elsewhere (default: src/core/champions.ts), and
 * `--json <file>` also writes every seed's best. On Windows give both paths relative to the
 * project: npm mangles an absolute path with spaces, even in quotes. Seeds run in parallel on
 * worker threads (`--workers`, default: one per core but one); the result is the same with any
 * number of them.
 */
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { CHAMPIONS, type ChampionEntry } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluateCircuit, poleTimes, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { Trainer } from '../src/core/trainer';
import { trackById } from '../src/core/tracks';
import { BRAIN_VERSION } from '../src/core/version';
import { CHAMPION_ALGORITHM, CHAMPION_POPULATION, mergeChampions, pickFastest, renderChampions, type Candidate } from './championTools';

interface Task {
  trackId: string;
  seed: number;
  generations: number;
}

interface Outcome {
  task: Task;
  /** The quickest checked lap of the seed, its genome already as text; null if none completed. */
  best: { genome: string; generation: number; result: CircuitResult } | null;
  seconds: number;
}

const cfg = defaultConfig;

function train(task: Task): Outcome {
  const started = performance.now();
  const trainer = new Trainer({ track: trackById(task.trackId), algorithm: CHAMPION_ALGORITHM, popSize: CHAMPION_POPULATION, seed: task.seed, cfg });
  let best: Candidate | null = null;
  for (let g = 1; g <= task.generations; g++) {
    const record = trainer.runGeneration();
    const champion = trainer.champion!;
    // A champion that stays was timed in the generation that brought it.
    if (champion.generation !== record.generation) continue;
    const result = evaluateCircuit(champion.genome, cfg, task.trackId);
    best = pickFastest([best, { genome: champion.genome, seed: task.seed, generation: record.generation, result }]);
  }
  return {
    task,
    best: best && { genome: encodeGenome(best.genome), generation: best.generation, result: best.result },
    seconds: (performance.now() - started) / 1000,
  };
}

if (!isMainThread) {
  parentPort!.on('message', (task: Task | null) => {
    if (task === null) process.exit(0);
    parentPort!.postMessage(train(task));
  });
} else {
  const option = (name: string, fallback: string): string => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
  };
  await main(option);
}

async function main(option: (name: string, fallback: string) => string): Promise<void> {
  const tracks = option('track', CHECK_TRACK_IDS.join(',')).split(',');
  const seeds = Number(option('seeds', '4'));
  const generations = Number(option('generations', '400'));
  // A core is left to the rest of the machine, unless it has only the one.
  const workers = Number(option('workers', String(Math.max(1, availableParallelism() - 1))));
  const json = option('json', '');
  const out = option('out', 'src/core/champions.ts');
  // Only the real circuits ship a champion: a procedural seed-<n> track is refused too.
  const unknown = tracks.filter((id) => !CHECK_TRACK_IDS.includes(id));
  if (unknown.length > 0) {
    console.error(`unknown circuit in --track: ${unknown.join(', ')} (known: ${CHECK_TRACK_IDS.join(', ')})`);
    process.exit(1);
  }
  // Anything else trains nothing: with no seed or no worker the run would wait on answers that never
  // come, and with no generation no circuit would get a champion. Checked before --out is touched.
  for (const [name, value] of [['seeds', seeds], ['generations', generations], ['workers', workers]] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      console.error(`--${name} must be a positive integer, not ${option(name, '')}`);
      process.exit(1);
    }
  }
  // Both are written only after all the training, so a bad path would throw that work away: try
  // them now. Appending nothing creates the file if needed and fails on a bad folder, but leaves
  // what it holds alone, should this run stop before writing (Ctrl-C).
  for (const [name, path] of [['json', json], ['out', out]]) {
    if (!path) continue;
    try {
      writeFileSync(path, '', { flag: 'a' });
    } catch (error) {
      console.error(`cannot write --${name} ${path}: ${(error as Error).message}`);
      process.exit(1);
    }
  }

  const tasks: Task[] = [];
  for (const trackId of tracks) {
    for (let seed = 1; seed <= seeds; seed++) tasks.push({ trackId, seed, generations });
  }

  const started = performance.now();
  const outcomes = await runAll(tasks, workers);
  const wall = (performance.now() - started) / 1000;

  // Written before anything is picked from it, so every seed's best survives whatever comes next.
  // Only what decides the result goes in, neither the paths nor the workers nor any clock, so the
  // same training writes the same file.
  if (json) {
    const results = outcomes.map(({ task, best }) => ({
      trackId: task.trackId,
      seed: task.seed,
      lapTime: best?.result.lapTime ?? null,
      generation: best?.generation ?? null,
      genome: best?.genome ?? null,
    }));
    writeFileSync(json, JSON.stringify({ args: { track: tracks, seeds, generations }, results }, null, 2));
  }

  const size = genomeSize(netShape(cfg));
  const poles = poleTimes();
  const entries: ChampionEntry[] = [];
  console.log(`\nCampeões | ${seeds} seeds | ${generations} gerações | ${CHAMPION_POPULATION} carros | ${CHAMPION_ALGORITHM}\n`);
  console.log('| Circuito | Volta do campeão | Pole | Diferença | Seed | Geração |');
  console.log('|---|---|---|---|---|---|');
  for (const trackId of tracks) {
    const candidates = outcomes
      .filter((o) => o.task.trackId === trackId)
      .map(({ task, best }): Candidate | null => {
        if (!best) return null;
        // The page reads the file with decodeGenome: a genome it would refuse must not ship.
        const genome = decodeGenome(best.genome, size);
        if (!genome) throw new Error(`${trackId} seed ${task.seed}: the genome does not read back`);
        return { genome, seed: task.seed, generation: best.generation, result: best.result };
      });
    const winner = pickFastest(candidates);
    const name = trackById(trackId).name;
    const pole = poles[trackId];
    if (!winner) {
      console.log(`| ${name} | sem campeão | ${pole} s | - | - | - |`);
      continue;
    }
    const lap = winner.result.lapTime!;
    entries.push({
      trackId,
      genome: encodeGenome(winner.genome),
      lapTime: lap,
      brainVersion: BRAIN_VERSION,
      generations: winner.generation,
      seed: winner.seed,
    });
    console.log(
      `| ${name} | ${lap.toFixed(3)} s | ${pole} s | ${signed(lap - pole, 3)} s (${signed((lap / pole - 1) * 100, 1)}%) | ` +
        `${winner.seed} | ${winner.generation} |`,
    );
  }

  // A driver of another simulator is dropped rather than kept, whatever circuits this run trains:
  // the page refuses it, and the tests fail while it is in the file.
  const kept = CHAMPIONS.filter((e) => e.brainVersion === BRAIN_VERSION);
  writeFileSync(out, renderChampions(mergeChampions(kept, entries)));
  const cpu = outcomes.reduce((sum, o) => sum + o.seconds, 0);
  console.log(`\n${tasks.length} treinos em ${wall.toFixed(0)} s (${workers} threads, ${cpu.toFixed(0)} s de CPU somados)`);
  console.log(`${entries.length} de ${tracks.length} campeões gravados em ${out}`);
}

/** Every task's outcome, in the order of the tasks rather than the order the workers finish in. */
function runAll(tasks: Task[], count: number): Promise<Outcome[]> {
  return new Promise((resolve, reject) => {
    const outcomes: Outcome[] = new Array(tasks.length);
    const working = new Map<Worker, number>();
    let next = 0;
    let done = 0;
    const pool = Array.from({ length: Math.min(count, tasks.length) }, () => new Worker(new URL(import.meta.url)));
    const feed = (worker: Worker) => {
      if (next < tasks.length) working.set(worker, next);
      worker.postMessage(next < tasks.length ? tasks[next++] : null);
    };
    for (const worker of pool) {
      worker.on('message', (outcome: Outcome) => {
        outcomes[working.get(worker)!] = outcome;
        done++;
        const { task, best } = outcome;
        const found = best ? `volta ${best.result.lapTime!.toFixed(3)} s na geração ${best.generation}` : 'sem volta';
        console.error(`  ${task.trackId} seed ${task.seed}: ${found} (${outcome.seconds.toFixed(0)} s) [${done}/${tasks.length}]`);
        if (done === tasks.length) {
          for (const w of pool) w.postMessage(null);
          resolve(outcomes);
        } else feed(worker);
      });
      worker.on('error', reject);
      feed(worker);
    }
  });
}

/** The number with its sign, + included. */
function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}
