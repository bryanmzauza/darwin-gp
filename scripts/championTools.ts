/**
 * What the scripts that train the shipped champions share: how a champion is picked, and the file
 * they write, src/core/champions.ts. Pure (no Node), so the tests read it as it is.
 */
// Only the type comes from the file this one writes, so this one loads even before that file exists.
import type { ChampionEntry } from '../src/core/champions';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';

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
