/**
 * Trains, offline, the universal driver: one driver for every real circuit but one, the holdout,
 * which it never sees before it is checked on it.
 *
 *   npm run universal -- --holdout monaco --generations 300 --seed 1
 *
 * It trains from scratch with 'es' and 60 cars for `--generations` generations. Every generation
 * the same 60 drivers race on each of the eleven training circuits, one worker thread per circuit,
 * and a driver scores the sum of its scores there, added in menu order rather than in the order the
 * workers answer in. Each time a generation brings a new best sum, that driver becomes a candidate.
 * At the end every candidate races alone on each training circuit as the page times it
 * (evaluateCircuit), and the one that does best there is picked: the holdout plays no part in it.
 *
 * The pick is then checked on all twelve circuits and on twenty drawn tracks no driver trains on.
 * It goes into src/core/champions.ts (`--out <file>` writes elsewhere) only if it completes 8 of the
 * twelve, its unseen circuit included, and beats the universal driver the file holds, checked again
 * the same way; one trained for another BRAIN_VERSION counts as none. The circuit champions in the
 * file stay as they are, but for those of another BRAIN_VERSION, which are dropped. `--json <file>`
 * also writes what was found. On Windows give both paths relative to the project: npm mangles an
 * absolute path with spaces, even in quotes. Its holdout, seed and generation are enough to train
 * it again.
 */
import { writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { CHAMPIONS, championFor, UNIVERSAL_ID, type ChampionEntry } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluateCircuit, evaluatePilot, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { createRng } from '../src/core/rng';
import { Episode, netShape } from '../src/core/simulation';
import { trackById } from '../src/core/tracks';
import { BRAIN_VERSION } from '../src/core/version';
import { algorithmInfo } from '../src/evolution';
import { argmax } from '../src/evolution/optimizer';
import {
  CHAMPION_ALGORITHM,
  CHAMPION_POPULATION,
  DRAWN_CHECK_IDS,
  mergeChampions,
  passesUniversal,
  pickUniversal,
  renderChampions,
  sumScores,
  UNIVERSAL_MIN_COMPLETED,
  writesUniversal,
  type UniversalCandidate,
  type UniversalReport,
} from './championTools';

/** What the main thread asks of a training circuit's worker. */
type Request =
  /** One generation's race on the circuit: every car's score. */
  | { kind: 'race'; genomes: Float32Array[] }
  /** Each driver alone on the circuit, timed as the page times it. */
  | { kind: 'check'; genomes: Float32Array[] };

const cfg = defaultConfig;

if (!isMainThread) {
  // A worker lives as long as the training and races on the one circuit it was started for.
  const trackId = workerData as string;
  parentPort!.on('message', (request: Request) => {
    if (request.kind === 'race') {
      const episode = new Episode(trackById(trackId), request.genomes, cfg);
      episode.runToEnd();
      parentPort!.postMessage(episode.scores().map((score) => score.total));
    } else {
      parentPort!.postMessage(request.genomes.map((genome) => evaluateCircuit(genome, cfg, trackId)));
    }
  });
} else {
  const option = (name: string, fallback: string): string => {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
  };
  await main(option);
}

async function main(option: (name: string, fallback: string) => string): Promise<void> {
  const holdout = option('holdout', '');
  const generations = Number(option('generations', '300'));
  const seed = Number(option('seed', '1'));
  const json = option('json', '');
  const out = option('out', 'src/core/champions.ts');
  if (!CHECK_TRACK_IDS.includes(holdout)) {
    const known = `one of ${CHECK_TRACK_IDS.join(', ')}`;
    console.error(holdout ? `unknown circuit in --holdout: ${holdout} (${known})` : `--holdout is required: the circuit left out of training, ${known}`);
    process.exit(1);
  }
  // Anything else would train no generation, and leave no candidate to pick.
  for (const [name, value] of [['generations', generations], ['seed', seed]] as const) {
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

  const training = CHECK_TRACK_IDS.filter((id) => id !== holdout);
  console.log(`\nUniversal | ${generations} gerações | ${CHAMPION_POPULATION} carros | ${CHAMPION_ALGORITHM} | seed ${seed}`);
  console.log(`${training.length} workers, um por circuito de treino: ${training.join(', ')}`);
  console.log(`Fora do treino: ${holdout}\n`);

  const started = performance.now();
  // In menu order, holdout left out: Promise.all answers in this order, so every sum is added in it.
  const workers = training.map((trackId) => new Worker(new URL(import.meta.url), { workerData: trackId }));
  let candidates: UniversalCandidate[];
  try {
    const found = await train(workers, generations, seed);
    console.error(`  conferindo ${found.length} candidatos nos ${training.length} circuitos de treino`);
    const checks = await Promise.all(workers.map((worker) => ask<CircuitResult[]>(worker, { kind: 'check', genomes: found.map((f) => f.genome) })));
    candidates = found.map(({ genome, generation }, i) => ({ genome, generation, results: checks.map((results) => results[i]) }));
  } finally {
    // Nothing else would end them, and the process waits for them.
    await Promise.all(workers.map((worker) => worker.terminate()));
  }

  const chosen = pickUniversal(candidates, holdout);
  const report = checkUniversal(chosen.genome);
  const completed = report.results.filter((result) => result.completed).length;
  const holdoutCompleted = report.results.some((result) => result.trackId === holdout && result.completed);

  console.log(`\nEscolhido: geração ${chosen.generation}, entre ${candidates.length} candidatos\n`);
  console.log('| Circuito | Completou | Volta | Campeão especialista | Diferença |');
  console.log('|---|---|---|---|---|');
  for (const result of report.results) {
    const name = trackById(result.trackId).name + (result.trackId === holdout ? ' (fora do treino)' : '');
    const lap = result.completed ? result.lapTime : null;
    const specialist = championFor(result.trackId)?.lapTime ?? null;
    const gap = lap !== null && specialist !== null ? `${signed(lap - specialist, 3)} s (${signed((lap / specialist - 1) * 100, 1)}%)` : '-';
    console.log(
      `| ${name} | ${result.completed ? 'sim' : 'não'} | ${lap === null ? '-' : `${lap.toFixed(3)} s`} | ` +
        `${specialist === null ? 'sem campeão' : `${specialist.toFixed(3)} s`} | ${gap} |`,
    );
  }
  console.log(
    `\nCompletou ${completed} de ${CHECK_TRACK_IDS.length}, o de fora: ${holdoutCompleted ? 'sim' : 'não'}. ` +
      `Pistas sorteadas: ${report.drawnCompleted} de ${DRAWN_CHECK_IDS.length}.`,
  );

  const genome = encodeGenome(chosen.genome);
  const reason = whyNotWritten(report, holdout, genome);
  const written = reason === null;
  if (written) {
    const entry: ChampionEntry = {
      trackId: UNIVERSAL_ID,
      genome,
      lapTime: null,
      brainVersion: BRAIN_VERSION,
      generations: chosen.generation,
      seed,
      holdout,
    };
    // A driver of another simulator is dropped rather than kept: the page refuses it, and the tests
    // fail while it is in the file.
    const kept = CHAMPIONS.filter((e) => e.brainVersion === BRAIN_VERSION);
    writeFileSync(out, renderChampions(mergeChampions(kept, [entry])));
  }
  // Only what decides the result goes in, neither the paths nor any clock, so the same training
  // writes the same file.
  if (json) {
    const args = { holdout, generations, seed };
    const { results, drawnCompleted } = report;
    writeFileSync(json, JSON.stringify({ args, holdout, seed, generation: chosen.generation, results, drawnCompleted, written, genome }, null, 2));
  }

  console.log(written ? `Universal gravado em ${out}.` : `Não gravou: ${reason}.`);
  console.log(`${generations} gerações em ${((performance.now() - started) / 1000).toFixed(0)} s`);
}

/**
 * The 'es' training over the workers' circuits. Returns each driver that brought a new best sum,
 * with its generation.
 */
async function train(workers: Worker[], generations: number, seed: number): Promise<Omit<UniversalCandidate, 'results'>[]> {
  const started = performance.now();
  const optimizer = algorithmInfo(CHAMPION_ALGORITHM).create({
    dim: genomeSize(netShape(cfg)),
    popSize: CHAMPION_POPULATION,
    rng: createRng(seed),
    seeds: [],
  });
  const found: Omit<UniversalCandidate, 'results'>[] = [];
  let bestSum = -Infinity;
  for (let generation = 1; generation <= generations; generation++) {
    const genomes = optimizer.ask();
    const perCircuit = await Promise.all(workers.map((worker) => ask<number[]>(worker, { kind: 'race', genomes })));
    const sums = sumScores(perCircuit);
    const best = argmax(sums);
    const isNew = sums[best] > bestSum;
    if (isNew) {
      bestSum = sums[best];
      // A copy, taken before tell(): the optimiser owns the arrays it hands out.
      found.push({ genome: Float32Array.from(genomes[best]), generation });
    }
    optimizer.tell(sums);
    if (isNew || generation % 10 === 0 || generation === generations) {
      const seconds = ((performance.now() - started) / 1000).toFixed(0);
      console.error(`  geração ${generation}/${generations}: soma ${sums[best].toFixed(1)}${isNew ? ' (nova melhor)' : ''} [${seconds} s]`);
    }
  }
  return found;
}

/**
 * Sends one request to a worker and waits for its answer. A worker gets its next request only once
 * it has answered the last, so the answer that comes is this request's.
 */
function ask<T>(worker: Worker, request: Request): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const answered = (reply: T) => {
      worker.off('error', failed);
      resolve(reply);
    };
    const failed = (error: Error) => {
      worker.off('message', answered);
      reject(error);
    };
    worker.once('message', answered);
    worker.once('error', failed);
    worker.postMessage(request);
  });
}

/** A universal driver on all the real circuits, and how many of the drawn tracks it completes. */
function checkUniversal(genome: Float32Array): UniversalReport {
  return {
    results: evaluatePilot(genome, cfg),
    drawnCompleted: DRAWN_CHECK_IDS.filter((id) => evaluateCircuit(genome, cfg, id).completed).length,
  };
}

/**
 * Why the new universal driver does not go into the file, or null if it does (writesUniversal). The
 * one the file holds is checked again rather than trusted, since its entry says nothing of the drawn
 * tracks, and what it does is printed beside the new one's summary.
 */
function whyNotWritten(report: UniversalReport, holdout: string, genome: string): string | null {
  // The summary just printed says how many it completed and whether the holdout was one.
  if (!passesUniversal(report.results, holdout)) return `precisa completar ${UNIVERSAL_MIN_COMPLETED} de ${CHECK_TRACK_IDS.length}, o de fora incluído`;
  const size = genomeSize(netShape(cfg));
  // The page reads the file with decodeGenome: a genome it would refuse must not ship.
  if (!decodeGenome(genome, size)) return 'o genoma não se lê de volta';
  const current = championFor(UNIVERSAL_ID);
  // writesUniversal does not race it: say why it is passed over.
  if (current && current.brainVersion !== BRAIN_VERSION) {
    console.log(`O universal do arquivo é de outra versão do simulador (BRAIN_VERSION ${current.brainVersion}, não ${BRAIN_VERSION}): este fica no lugar dele.`);
  }
  const check = (held: ChampionEntry): UniversalReport | null => {
    const heldGenome = decodeGenome(held.genome, size);
    if (!heldGenome) {
      console.log('O universal do arquivo não se lê de volta: este fica no lugar dele.');
      return null;
    }
    const heldReport = checkUniversal(heldGenome);
    console.log(
      `Universal do arquivo (fora do treino: ${held.holdout}, seed ${held.seed}, geração ${held.generations}): ` +
        `completou ${heldReport.results.filter((result) => result.completed).length} de ${CHECK_TRACK_IDS.length}, ` +
        `pistas sorteadas: ${heldReport.drawnCompleted} de ${DRAWN_CHECK_IDS.length}.`,
    );
    return heldReport;
  };
  return writesUniversal(report, holdout, current, BRAIN_VERSION, check) ? null : 'não supera o universal do arquivo';
}

/** The number with its sign, + included. */
function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}
