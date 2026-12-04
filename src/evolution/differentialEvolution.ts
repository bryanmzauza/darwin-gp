import { initialPopulation, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Differential evolution (DE/rand/1/bin): each genome gets a challenger built by adding the
 * scaled difference of two other genomes to a third. The challenger replaces its parent only
 * if it scores at least as well. The population's own spread sets the step size, so the search
 * narrows by itself as the cars converge.
 */
export class DifferentialEvolution implements Optimizer {
  private parents: Float32Array[];
  private parentFitness: Float64Array | null = null;
  private trials: Float32Array[] = [];

  constructor(
    private readonly options: OptimizerOptions,
    private readonly params = { scale: 0.6, crossover: 0.7 },
  ) {
    this.parents = initialPopulation(options);
  }

  ask(): Float32Array[] {
    // First generation: the parents themselves have to be raced once.
    if (!this.parentFitness) return this.parents;

    const { dim, popSize, rng } = this.options;
    const { scale, crossover } = this.params;
    this.trials = this.parents.map((parent, i) => {
      let a = rng.int(popSize);
      let b = rng.int(popSize);
      let c = rng.int(popSize);
      while (a === i) a = rng.int(popSize);
      while (b === i || b === a) b = rng.int(popSize);
      while (c === i || c === a || c === b) c = rng.int(popSize);
      const forced = rng.int(dim);
      const trial = new Float32Array(dim);
      for (let g = 0; g < dim; g++) {
        trial[g] =
          g === forced || rng.next() < crossover
            ? this.parents[a][g] + scale * (this.parents[b][g] - this.parents[c][g])
            : parent[g];
      }
      return trial;
    });
    return this.trials;
  }

  tell(fitness: ArrayLike<number>): void {
    if (!this.parentFitness) {
      this.parentFitness = Float64Array.from(fitness);
      return;
    }
    for (let i = 0; i < this.parents.length; i++) {
      if (fitness[i] >= this.parentFitness[i]) {
        this.parents[i] = this.trials[i];
        this.parentFitness[i] = fitness[i];
      }
    }
  }
}
