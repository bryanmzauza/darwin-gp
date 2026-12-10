/**
 * How alike two brains are, for the ranking's "descends from" when the sender declared no ancestor.
 * Likeness only finds near copies: real descent arrives declared, by a training started from a
 * ranked driver.
 */

/** Mean of |a_i − b_i| over the weights; Infinity between brains of different shapes, never related. */
export function weightDistance(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * Below this distance a brain is taken for a copy of another. Half the smallest distance measured
 * between champions of independent trainings, so no two of them ever pass for kin:
 *  - 4 000 pairs among the champions of generations 1, 5, 20 and 60 of 25 trainings on Interlagos
 *    with 60 cars (5 seeds by 5 algorithms), only across different seeds, since one seed can give
 *    several algorithms the same first population: smallest 0.3496, median 0.5005;
 *  - the 78 pairs of the shipped champions: smallest 0.6601, median 0.9908.
 * One weight moved by 0.5 is 0.0015 away. Of the 341 times a new champion took over in those
 * trainings, 128 were closer than this to the one before, 84 of them hill climbing's small steps;
 * a generation of the evolution strategy moves 0.0484 to 0.3175, one of differential evolution up
 * to 0.7586.
 */
export const LINEAGE_THRESHOLD = 0.3496 / 2;

/**
 * The id of the candidate nearest to `genome` if it is closer than `threshold`, the first listed on
 * a tie; null when none is.
 */
export function nearestAncestor(
  genome: Float32Array,
  candidates: readonly { id: string; genome: Float32Array }[],
  threshold = LINEAGE_THRESHOLD,
): string | null {
  let nearest: string | null = null;
  let best = threshold;
  for (const candidate of candidates) {
    const distance = weightDistance(genome, candidate.genome);
    if (distance < best) {
      nearest = candidate.id;
      best = distance;
    }
  }
  return nearest;
}
