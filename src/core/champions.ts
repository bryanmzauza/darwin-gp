// Written by `npm run champions` and `npm run universal`: run them again rather than change this file.

/** The trackId of the driver trained on every circuit but one, rather than on a single circuit. */
export const UNIVERSAL_ID = 'universal';

export interface ChampionEntry {
  /** A real circuit's id, or UNIVERSAL_ID. */
  trackId: string;
  /** encodeGenome of its weights. */
  genome: string;
  /** Its checked lap on its circuit, s (evaluateCircuit); null for the universal driver. */
  lapTime: number | null;
  brainVersion: string;
  /** The generation it raced in: `seed` and this many generations of 'es' with 60 cars train it again. */
  generations: number;
  seed: number;
  /** The universal driver only: the circuit left out of its training. */
  holdout?: string;
}

export const CHAMPIONS: ChampionEntry[] = [];

/** The champion of a circuit, or the universal driver for UNIVERSAL_ID; undefined if none ships. */
export function championFor(trackId: string): ChampionEntry | undefined {
  return CHAMPIONS.find((entry) => entry.trackId === trackId);
}
