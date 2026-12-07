import { pow } from '../core/fmath';
import { argmax, randomGenome, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Hill climbing: keep one genome, try small random variations of it, and move only when a
 * variation scores strictly better. Step sizes are spread over three octaves so the same
 * generation contains both careful refinements and long jumps out of a plateau.
 */
export class HillClimbing implements Optimizer {
  private incumbent: Float32Array;
  private current: Float32Array[] = [];

  constructor(
    private readonly options: OptimizerOptions,
    private readonly baseSigma = 0.15,
  ) {
    this.incumbent = options.seeds?.[0]
      ? Float32Array.from(options.seeds[0])
      : randomGenome(options.dim, options.rng);
  }

  ask(): Float32Array[] {
    const { dim, popSize, rng } = this.options;
    this.current = [this.incumbent];
    while (this.current.length < popSize) {
      const sigma = this.baseSigma * pow(2, rng.next() * 3 - 2);
      const child = new Float32Array(dim);
      for (let i = 0; i < dim; i++) child[i] = this.incumbent[i] + rng.normal() * sigma;
      this.current.push(child);
    }
    return this.current;
  }

  tell(fitness: ArrayLike<number>): void {
    // The incumbent races as car 0, so on a tie it keeps its place.
    this.incumbent = this.current[argmax(fitness)];
  }
}
