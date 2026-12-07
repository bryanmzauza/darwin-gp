import { exp, log } from '../core/fmath';
import { randomGenome, ranking, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Evolution strategy, (μ/μ_w, λ) with self-adapted step size: instead of a population of
 * individuals it keeps a single search distribution (a mean genome and a spread σ). Each
 * generation samples λ genomes around the mean, then moves the mean to the weighted average of
 * the best μ. Every sample also carries its own slightly different σ, and the σ values that
 * produced the winners are inherited, so the step size tunes itself.
 */
export class EvolutionStrategy implements Optimizer {
  private mean: Float32Array;
  private sigma: number;
  private current: Float32Array[] = [];
  private sigmas: number[] = [];
  private readonly weights: number[];
  private readonly tau: number;

  constructor(
    private readonly options: OptimizerOptions,
    initialSigma = 0.25,
  ) {
    this.mean = options.seeds?.[0] ? Float32Array.from(options.seeds[0]) : randomGenome(options.dim, options.rng);
    this.sigma = initialSigma;
    this.tau = 1 / Math.sqrt(2 * options.dim);

    const mu = Math.max(2, Math.floor(options.popSize / 4));
    const raw = Array.from({ length: mu }, (_, rank) => log(mu + 0.5) - log(rank + 1));
    const total = raw.reduce((a, b) => a + b, 0);
    this.weights = raw.map((w) => w / total);
  }

  ask(): Float32Array[] {
    const { dim, popSize, rng } = this.options;
    // Car 0 drives the mean itself, so the current "best guess" is always on track.
    this.current = [this.mean];
    this.sigmas = [this.sigma];
    while (this.current.length < popSize) {
      const sigma = this.sigma * exp(this.tau * rng.normal());
      const sample = new Float32Array(dim);
      for (let i = 0; i < dim; i++) sample[i] = this.mean[i] + rng.normal() * sigma;
      this.current.push(sample);
      this.sigmas.push(sigma);
    }
    return this.current;
  }

  tell(fitness: ArrayLike<number>): void {
    const { dim } = this.options;
    const order = ranking(fitness);
    const mean = new Float32Array(dim);
    let logSigma = 0;
    this.weights.forEach((weight, rank) => {
      const genome = this.current[order[rank]];
      for (let i = 0; i < dim; i++) mean[i] += weight * genome[i];
      logSigma += weight * log(this.sigmas[order[rank]]);
    });
    this.mean = mean;
    this.sigma = Math.min(1, Math.max(0.01, exp(logSigma)));
  }
}
