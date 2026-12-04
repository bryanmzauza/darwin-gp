import type { Rng } from '../core/rng';

/**
 * Every learning algorithm speaks the same two-verb protocol:
 *   ask()  → the genomes it wants raced this generation
 *   tell() → how each of them scored
 * Nothing here knows about cars or tracks, and no gradient is ever computed. That is what makes
 * it possible to swap the algorithm in the middle of a training run.
 */
export interface Optimizer {
  ask(): Float32Array[];
  tell(fitness: ArrayLike<number>): void;
}

export interface OptimizerOptions {
  /** Genome length. */
  dim: number;
  popSize: number;
  rng: Rng;
  /**
   * Genomes inherited from whatever was training before, best first. Their scores are not
   * trusted (the track may have changed), so every algorithm re-races what it keeps.
   */
  seeds?: Float32Array[];
}

/** Spread of a freshly sampled random genome. */
export const INITIAL_SIGMA = 0.35;

export function randomGenome(dim: number, rng: Rng, sigma = INITIAL_SIGMA): Float32Array {
  const genome = new Float32Array(dim);
  for (let i = 0; i < dim; i++) genome[i] = rng.normal() * sigma;
  return genome;
}

/** Initial population: inherited genomes first, random ones to fill the rest. */
export function initialPopulation(options: OptimizerOptions): Float32Array[] {
  const population: Float32Array[] = [];
  for (const seed of options.seeds ?? []) {
    if (population.length === options.popSize) break;
    if (seed.length === options.dim) population.push(Float32Array.from(seed));
  }
  while (population.length < options.popSize) population.push(randomGenome(options.dim, options.rng));
  return population;
}

export function argmax(values: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

/** Indices sorted by descending fitness. */
export function ranking(fitness: ArrayLike<number>): number[] {
  return Array.from({ length: fitness.length }, (_, i) => i).sort((a, b) => fitness[b] - fitness[a]);
}
