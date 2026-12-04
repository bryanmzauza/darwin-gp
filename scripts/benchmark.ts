/**
 * Headless comparison of the learning algorithms.
 *
 *   npm run bench -- --track interlagos,spielberg,monza --seeds 10 --generations 120 --algorithms es,genetic
 *
 * For every track, algorithm and seed it trains from scratch and records the first generation
 * in which a car completes one lap and the first in which a car completes the full race
 * (targetLaps consecutive laps). One lucky run proves little, so the table reports success rate
 * and median over all seeds. Seeds run in parallel on worker threads (`--workers`, default: one
 * per core but one).
 *
 * Each run stops at its first full race, so the lap column shows drivers that are still careful.
 * With `--full` every run trains all the `--generations` instead, and the lap column measures how
 * fast the drivers get:
 *
 *   npm run bench -- --track interlagos,spa --seeds 5 --generations 300 --algorithms es --full
 *
 * `--set key=value,…` turns on experimental parts of the simulation for every run (the switches
 * are in `overrides.ts`), and each table's header shows the config the workers actually built and
 * the size of its network. `--json <file>` also writes the arguments and every run's outcome.
 *
 *   npm run bench -- --timing [--generations 300] [--algorithms cmaes] [--set memory=elman]
 *
 * measures instead how long one generation takes when all 60 cars drive the full race on the
 * default track: it trains with the first of `--algorithms` (`es` by default) until a car finishes
 * (and on to `--generations`, if given, so the driver is quicker), then races 60 copies of the
 * best driver. The time depends on how long the race lasts, so both are printed, and so is the
 * cost per second of race.
 */
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { defaultConfig, type SimConfig } from '../src/core/config';
import { genomeSize } from '../src/core/network';
import { Episode, netShape } from '../src/core/simulation';
import { Trainer } from '../src/core/trainer';
import { DEFAULT_TRACK_ID, trackById } from '../src/core/tracks';
import { algorithmInfo, algorithms, type AlgorithmId } from '../src/evolution';
import { parseOverrides } from './overrides';

interface Task {
  track: string;
  algorithm: AlgorithmId;
  seed: number;
  generations: number;
  population: number;
  /** Keep training after the first full race. */
  full: boolean;
  /** The `--set` text; each worker builds its config from it. */
  overrides: string;
}

interface Outcome {
  task: Task;
  /** The config and network size the worker trained with. */
  config: string;
  inputs: number;
  weights: number;
  firstLap: number | null;
  fullRace: number | null;
  bestLap: number | null;
  seconds: number;
}

function train(task: Task): Outcome {
  const started = performance.now();
  const overrides = parseOverrides(task.overrides);
  const cfg = { ...defaultConfig, ...overrides };
  const shape = netShape(cfg);
  const trainer = new Trainer({ track: trackById(task.track), algorithm: task.algorithm, popSize: task.population, seed: task.seed, cfg });
  let firstLap: number | null = null;
  let fullRace: number | null = null;
  for (let g = 1; g <= task.generations && (fullRace === null || task.full); g++) {
    const record = trainer.runGeneration();
    if (firstLap === null && record.bestLaps >= 1) firstLap = g;
    if (fullRace === null && record.finished) fullRace = g;
  }
  return {
    task,
    config: describeConfig(overrides),
    inputs: shape.inputs,
    weights: genomeSize(shape),
    firstLap,
    fullRace,
    bestLap: trainer.bestLapTime,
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
  if (process.argv.includes('--timing')) timing(option);
  else await compare(option);
}

async function compare(option: (name: string, fallback: string) => string): Promise<void> {
  const tracks = option('track', DEFAULT_TRACK_ID).split(',');
  const seeds = Number(option('seeds', '10'));
  const generations = Number(option('generations', '120'));
  const population = Number(option('population', '60'));
  const chosen = option('algorithms', algorithms.map((a) => a.id).join(',')).split(',') as AlgorithmId[];
  const workers = Math.max(1, Number(option('workers', String(availableParallelism() - 1))));
  const full = process.argv.includes('--full');
  const overrides = option('set', '');
  const cfg = { ...defaultConfig, ...parseOverrides(overrides) }; // a bad --set fails here, before any training
  const json = option('json', '');

  const tasks: Task[] = [];
  for (const track of tracks) {
    trackById(track); // fail early on an unknown id
    for (const algorithm of chosen) {
      for (let seed = 1; seed <= seeds; seed++) tasks.push({ track, algorithm, seed, generations, population, full, overrides });
    }
  }

  const started = performance.now();
  const outcomes = await runAll(tasks, workers);
  const wall = (performance.now() - started) / 1000;

  for (const track of tracks) {
    const info = trackById(track);
    // As the workers report it: a --set that never reached them would show here as the default.
    const built = outcomes.find((o) => o.task.track === track)!;
    console.log(
      `\nPista: ${info.name} (${info.length.toFixed(0)} m) | ${seeds} seeds | ${full ? '' : 'até '}${generations} gerações | ` +
        `${population} carros | corrida = ${cfg.targetLaps} voltas seguidas`,
    );
    console.log(`config: ${built.config} | entradas ${built.inputs}, pesos ${built.weights}\n`);
    console.log('| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |');
    console.log('|---|---|---|---|---|---|');
    for (const algorithm of chosen) {
      const runs = outcomes.filter((o) => o.task.track === track && o.task.algorithm === algorithm);
      const firstLap = runs.flatMap((o) => (o.firstLap === null ? [] : [o.firstLap]));
      const fullRace = runs.flatMap((o) => (o.fullRace === null ? [] : [o.fullRace]));
      const lapTimes = runs.flatMap((o) => (o.bestLap === null ? [] : [o.bestLap]));
      const name = algorithms.find((a) => a.id === algorithm)!.name;
      console.log(
        `| ${name} | ${firstLap.length}/${seeds} | ${cell(median(firstLap))} | ` +
          `${fullRace.length}/${seeds} | ${cell(median(fullRace))} | ${cell(median(lapTimes), 1)} |`,
      );
    }
  }
  const cpu = outcomes.reduce((sum, o) => sum + o.seconds, 0);
  console.log(`\n${tasks.length} treinos em ${wall.toFixed(0)} s (${workers} threads, ${cpu.toFixed(0)} s de CPU somados)`);
  if (json) writeFileSync(json, JSON.stringify({ args: process.argv.slice(2), outcomes }, null, 2));
}

function runAll(tasks: Task[], count: number): Promise<Outcome[]> {
  return new Promise((resolve, reject) => {
    const outcomes: Outcome[] = [];
    let next = 0;
    const pool = Array.from({ length: Math.min(count, tasks.length) }, () => new Worker(new URL(import.meta.url)));
    const feed = (worker: Worker) => worker.postMessage(next < tasks.length ? tasks[next++] : null);
    for (const worker of pool) {
      worker.on('message', (outcome: Outcome) => {
        outcomes.push(outcome);
        const { task } = outcome;
        console.error(
          `  ${task.track} ${task.algorithm} seed ${task.seed}: volta ${outcome.firstLap ?? '-'}, corrida ${outcome.fullRace ?? '-'}, ` +
            `melhor volta ${outcome.bestLap?.toFixed(1) ?? '-'} s (${outcome.seconds.toFixed(0)} s) [${outcomes.length}/${tasks.length}]`,
        );
        if (outcomes.length === tasks.length) {
          for (const w of pool) w.postMessage(null);
          resolve(outcomes);
        } else feed(worker);
      });
      worker.on('error', reject);
      feed(worker);
    }
  });
}

/** Seconds for one generation in which every car drives the whole race. */
function timing(option: (name: string, fallback: string) => string): void {
  const population = Number(option('population', '60'));
  const generations = Number(option('generations', '0'));
  const algorithm = algorithmInfo(option('algorithms', 'es').split(',')[0] as AlgorithmId);
  const overrides = parseOverrides(option('set', ''));
  const cfg = { ...defaultConfig, ...overrides };
  const shape = netShape(cfg);
  console.log(`${algorithm.name} | config: ${describeConfig(overrides)} | entradas ${shape.inputs}, pesos ${genomeSize(shape)}`);
  const track = trackById(DEFAULT_TRACK_ID);
  const trainer = new Trainer({ track, algorithm: algorithm.id, popSize: population, seed: 1, cfg });
  let generation = 0;
  while ((!trainer.history.some((r) => r.finished) || generation < generations) && generation < Math.max(300, generations)) {
    trainer.runGeneration();
    generation++;
  }
  if (!trainer.history.some((r) => r.finished)) throw new Error('no car finished the race to time it');
  const winner = trainer.champion!.genome;
  const times: number[] = [];
  const raceTimes: number[] = [];
  for (let run = 0; run < 5; run++) {
    const episode = new Episode(track, Array.from({ length: population }, () => winner), cfg);
    const started = performance.now();
    episode.runToEnd();
    times.push((performance.now() - started) / 1000);
    raceTimes.push(episode.time);
    const finished = episode.cars.filter((car) => car.status === 'finished').length;
    console.log(`  ${finished}/${population} carros completaram ${cfg.targetLaps} voltas em ${episode.time.toFixed(1)} s de prova: ${times.at(-1)!.toFixed(2)} s`);
  }
  console.log(`Pista: ${track.name} | ${generation} gerações de treino; melhor volta do treino ${trainer.bestLapTime!.toFixed(1)} s`);
  console.log(`Uma geração com ${population} carros fazendo a corrida inteira: mediana ${median(times)!.toFixed(2)} s`);
  // A quicker driver makes a shorter race, so the cost per simulated second compares networks too.
  console.log(`Custo: ${((median(times)! * 1000) / median(raceTimes)!).toFixed(1)} ms por segundo de prova`);
}

/** The overrides as `key=value,…`, or "padrão" when there are none. */
function describeConfig(overrides: Partial<SimConfig>): string {
  return Object.entries(overrides).map(([key, value]) => `${key}=${value}`).join(',') || 'padrão';
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function cell(value: number | null, digits = 0): string {
  return value === null ? 'n/a' : value.toFixed(digits);
}
