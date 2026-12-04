import { argmax, randomGenome, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Random search: throw away everything except the best genome seen so far and roll the dice
 * again. No memory, no direction. It is the baseline every other algorithm has to beat.
 */
export class RandomSearch implements Optimizer {
  private best: Float32Array;
  private current: Float32Array[] = [];

  constructor(private readonly options: OptimizerOptions) {
    this.best = options.seeds?.[0] ? Float32Array.from(options.seeds[0]) : randomGenome(options.dim, options.rng);
  }

  ask(): Float32Array[] {
    const { dim, popSize, rng } = this.options;
    this.current = [this.best];
    while (this.current.length < popSize) this.current.push(randomGenome(dim, rng));
    return this.current;
  }

  tell(fitness: ArrayLike<number>): void {
    this.best = this.current[argmax(fitness)];
  }
}
