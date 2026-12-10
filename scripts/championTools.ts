/**
 * What the scripts that train the shipped champions share: how a champion is picked, and the file
 * they write, src/core/champions.ts. Pure (no Node), so the tests read it as it is.
 */
// Only the type comes from the file this one writes, so this one loads even before that file exists.
import type { ChampionEntry } from '../src/core/champions';
import { CHECK_TRACK_IDS, compareOverall, overallOf, poleTimes, type CircuitResult } from '../src/core/evaluation';

/**
 * How every shipped champion is trained, so that its seed and its generation are all it takes to
 * train it again.
 */
export const CHAMPION_ALGORITHM = 'es';
export const CHAMPION_POPULATION = 60;

/** A driver met during training, with its checked time on the circuit it trained on. */
export interface Candidate {
  genome: Float32Array;
  seed: number;
  generation: number;
  result: CircuitResult;
}

/**
 * The whole of src/core/champions.ts. The file sits in src/core, under the guard of
 * tests/guard.test.ts, so it holds data and a lookup only: no sums, no imports. JSON gives back
 * every number bit for bit, and it is valid TypeScript.
 */
export function renderChampions(entries: readonly ChampionEntry[]): string {
  return [
    '// Written by `npm run champions` and `npm run universal`: run them again rather than change this file.',
    '',
    '/** The trackId of the driver trained on every circuit but one, rather than on a single circuit. */',
    "export const UNIVERSAL_ID = 'universal';",
    '',
    'export interface ChampionEntry {',
    "  /** A real circuit's id, or UNIVERSAL_ID. */",
    '  trackId: string;',
    '  /** encodeGenome of its weights. */',
    '  genome: string;',
    '  /** Its checked lap on its circuit, s (evaluateCircuit); null for the universal driver. */',
    '  lapTime: number | null;',
    '  brainVersion: string;',
    "  /** The generation it raced in: `seed` and this many generations of 'es' with 60 cars train it again. */",
    '  generations: number;',
    '  seed: number;',
    '  /** The universal driver only: the circuit left out of its training. */',
    '  holdout?: string;',
    '}',
    '',
    `export const CHAMPIONS: ChampionEntry[] = ${JSON.stringify(entries, null, 2)};`,
    '',
    '/** The champion of a circuit, or the universal driver for UNIVERSAL_ID; undefined if none ships. */',
    'export function championFor(trackId: string): ChampionEntry | undefined {',
    '  return CHAMPIONS.find((entry) => entry.trackId === trackId);',
    '}',
    '',
  ].join('\n');
}

/**
 * `current` with each entry of `updates` in place of the one for the same circuit, and every other
 * entry kept, so training some circuits again leaves the rest alone. Ordered as the menus list the
 * circuits, then the universal driver, so the same drivers always write the same file.
 */
export function mergeChampions(current: readonly ChampionEntry[], updates: readonly ChampionEntry[]): ChampionEntry[] {
  const byTrack = new Map<string, ChampionEntry>();
  for (const entry of [...current, ...updates]) byTrack.set(entry.trackId, entry);
  // The universal driver is the one entry that is not a circuit: it goes after them all.
  const rank = (trackId: string) => {
    const index = CHECK_TRACK_IDS.indexOf(trackId);
    return index < 0 ? CHECK_TRACK_IDS.length : index;
  };
  return [...byTrack.values()].sort((a, b) => rank(a.trackId) - rank(b.trackId));
}

/**
 * The candidate with the quickest checked lap; null when none completed its race. A tie goes to the
 * lower seed, then to the earlier generation, so the pick never hangs on the order the candidates
 * come in.
 */
export function pickFastest(candidates: readonly (Candidate | null)[]): Candidate | null {
  let best: Candidate | null = null;
  let bestLap = Infinity;
  for (const candidate of candidates) {
    if (candidate === null || !candidate.result.completed || candidate.result.lapTime === null) continue;
    const lap = candidate.result.lapTime;
    const better =
      best === null ||
      lap < bestLap ||
      (lap === bestLap && (candidate.seed < best.seed || (candidate.seed === best.seed && candidate.generation < best.generation)));
    if (better) {
      best = candidate;
      bestLap = lap;
    }
  }
  return best;
}

/** How many of the real circuits a universal driver must complete to ship, its unseen one included. */
export const UNIVERSAL_MIN_COMPLETED = 8;

/** Procedural tracks no driver trains on, which a universal driver is checked on too. */
export const DRAWN_CHECK_IDS: readonly string[] = Array.from({ length: 20 }, (_, i) => `seed-${i + 1}`);

/**
 * Each car's score over several circuits: one list of scores per circuit, a score per car. Floating
 * point addition depends on its order, so the sum goes circuit by circuit in the order given, never
 * in the order the workers answer in.
 */
export function sumScores(perCircuit: readonly (readonly number[])[]): number[] {
  const sums = new Array<number>(perCircuit[0]?.length ?? 0).fill(0);
  for (const scores of perCircuit) {
    for (let car = 0; car < sums.length; car++) sums[car] += scores[car];
  }
  return sums;
}

/** A universal driver met during training, with its checked results on the circuits it trained on. */
export interface UniversalCandidate {
  genome: Float32Array;
  generation: number;
  results: CircuitResult[];
}

/**
 * The candidate that does best on the circuits it trained on: compareOverall, then the later
 * generation on a tie, whatever order the candidates come in. A result on `holdout` is dropped even
 * if one is given, so the circuit kept for the test never sways which driver takes it.
 */
export function pickUniversal(candidates: readonly UniversalCandidate[], holdout: string): UniversalCandidate {
  if (candidates.length === 0) throw new Error('no universal candidate to pick from');
  const poles = poleTimes();
  const overall = (candidate: UniversalCandidate) => overallOf(candidate.results.filter((result) => result.trackId !== holdout), poles);
  let best = candidates[0];
  let bestOverall = overall(best);
  for (const candidate of candidates.slice(1)) {
    const candidateOverall = overall(candidate);
    const order = compareOverall(candidateOverall, bestOverall);
    if (order < 0 || (order === 0 && candidate.generation > best.generation)) {
      best = candidate;
      bestOverall = candidateOverall;
    }
  }
  return best;
}

/**
 * Whether a universal driver may ship, given its results on all the real circuits: it completes at
 * least UNIVERSAL_MIN_COMPLETED of them, and the one it never trained on is among them.
 */
export function passesUniversal(results: readonly CircuitResult[], holdout: string): boolean {
  const completed = results.filter((result) => result.completed);
  return completed.length >= UNIVERSAL_MIN_COMPLETED && completed.some((result) => result.trackId === holdout);
}

/** A universal driver checked on every real circuit, and how many of DRAWN_CHECK_IDS it completed. */
export interface UniversalReport {
  results: CircuitResult[];
  drawnCompleted: number;
}

/**
 * Order of universal drivers, for Array.prototype.sort: more drawn tracks completed first, since
 * no driver ever saw those, then compareOverall over the real circuits.
 */
export function compareUniversal(a: UniversalReport, b: UniversalReport): number {
  if (a.drawnCompleted !== b.drawnCompleted) return b.drawnCompleted - a.drawnCompleted;
  const poles = poleTimes();
  return compareOverall(overallOf(a.results, poles), overallOf(b.results, poles));
}

/**
 * Whether a new universal driver, checked as `report`, goes into the file: it must pass
 * (passesUniversal), then do better (compareUniversal) than `held`, the universal driver the file
 * holds, which `check` races again and gives null for when its genome no longer reads back. A held
 * driver of another `brainVersion` counts as absent and is not raced: it no longer drives the way it
 * did when it was trained, and keeping it would leave the file with a driver the page refuses.
 */
export function writesUniversal(
  report: UniversalReport,
  holdout: string,
  held: ChampionEntry | undefined,
  brainVersion: string,
  check: (held: ChampionEntry) => UniversalReport | null,
): boolean {
  if (!passesUniversal(report.results, holdout)) return false;
  if (held === undefined || held.brainVersion !== brainVersion) return true;
  const heldReport = check(held);
  return heldReport === null || compareUniversal(report, heldReport) < 0;
}
