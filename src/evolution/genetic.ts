import { initialPopulation, ranking, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Genetic algorithm: a whole population evolves at once. Parents are picked by tournament,
 * children mix genes from both (uniform crossover) and a few genes mutate. The best genomes
 * pass to the next generation untouched (elitism), so progress is never lost.
 */
export class GeneticAlgorithm implements Optimizer {
  private population: Float32Array[];

  constructor(
    private readonly options: OptimizerOptions,
    private readonly params = { eliteFraction: 0.05, tournament: 3, mutationRate: 0.08, mutationSigma: 0.25 },
  ) {
    this.population = initialPopulation(options);
  }

  ask(): Float32Array[] {
    return this.population;
  }

  tell(fitness: ArrayLike<number>): void {
    const { dim, popSize, rng } = this.options;
    const { eliteFraction, tournament, mutationRate, mutationSigma } = this.params;
    const order = ranking(fitness);
    const elites = Math.max(1, Math.round(popSize * eliteFraction));

    const pick = (): Float32Array => {
      let winner = rng.int(popSize);
      for (let k = 1; k < tournament; k++) {
        const rival = rng.int(popSize);
        if (fitness[rival] > fitness[winner]) winner = rival;
      }
      return this.population[winner];
    };

    const next: Float32Array[] = [];
    for (let e = 0; e < elites; e++) next.push(this.population[order[e]]);
    while (next.length < popSize) {
      const mother = pick();
      const father = pick();
      const child = new Float32Array(dim);
      for (let i = 0; i < dim; i++) {
        child[i] = rng.next() < 0.5 ? mother[i] : father[i];
        if (rng.next() < mutationRate) child[i] += rng.normal() * mutationSigma;
      }
      next.push(child);
    }
    this.population = next;
  }
}
