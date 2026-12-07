import { tan } from '../core/fmath';
import { initialPopulation, ranking, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * Differential evolution with self-adapting parameters (current-to-pbest/1/bin). Each genome gets
 * a challenger: the genome itself, pulled towards one of the best few in the population and
 * pushed by the scaled difference of two others, then crossed gene by gene with its parent. The
 * challenger replaces its parent if it scores at least as well. The population's own spread sets
 * the step size, so the search narrows by itself as the cars converge.
 *
 * Every challenger draws its own scale F and crossover rate CR around two running means, and the
 * values behind challengers that strictly beat their parents pull those means towards them.
 */
export class DifferentialEvolution implements Optimizer {
  private parents: Float32Array[];
  private parentFitness: Float64Array | null = null;
  private trials: Float32Array[] = [];
  private scales: number[] = [];
  private crossovers: number[] = [];
  private meanF = 0.5;
  private meanCR = 0.5;

  constructor(
    private readonly options: OptimizerOptions,
    /**
     * topShare: the "best few" are this share of the population (at least one genome).
     * learningRate: how far one generation's successes move the means.
     * spread: width of the distributions F and CR are drawn from.
     */
    private readonly params = { topShare: 0.1, learningRate: 0.1, spread: 0.1 },
  ) {
    // Each challenger needs two other genomes besides its parent.
    if (options.popSize < 3) throw new Error(`Differential evolution needs at least 3 genomes, got ${options.popSize}`);
    this.parents = initialPopulation(options);
  }

  /** The running means the per-challenger F and CR are drawn around. */
  adaptation(): { meanF: number; meanCR: number } {
    return { meanF: this.meanF, meanCR: this.meanCR };
  }

  ask(): Float32Array[] {
    // First generation: the parents themselves have to be raced once.
    if (!this.parentFitness) return this.parents;

    const { dim, popSize, rng } = this.options;
    const { topShare, spread } = this.params;
    const order = ranking(this.parentFitness);
    const top = Math.max(1, Math.ceil(topShare * popSize));
    this.scales = [];
    this.crossovers = [];
    this.trials = this.parents.map((parent, i) => {
      // F ~ Cauchy(meanF, spread): drawn again while not positive, capped at 1.
      let scale = 0;
      while (scale <= 0) scale = this.meanF + spread * tan(Math.PI * (rng.next() - 0.5));
      scale = Math.min(1, scale);
      // CR ~ Normal(meanCR, spread), clipped to [0, 1].
      const crossover = Math.min(1, Math.max(0, this.meanCR + spread * rng.normal()));
      this.scales.push(scale);
      this.crossovers.push(crossover);

      const best = this.parents[order[rng.int(top)]];
      let a = rng.int(popSize);
      let b = rng.int(popSize);
      while (a === i) a = rng.int(popSize);
      while (b === i || b === a) b = rng.int(popSize);
      const forced = rng.int(dim);
      const trial = new Float32Array(dim);
      for (let g = 0; g < dim; g++) {
        trial[g] =
          g === forced || rng.next() < crossover
            ? parent[g] + scale * (best[g] - parent[g]) + scale * (this.parents[a][g] - this.parents[b][g])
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
    let count = 0;
    let crossoverSum = 0;
    let scaleSum = 0;
    let scaleSquares = 0;
    for (let i = 0; i < this.parents.length; i++) {
      if (fitness[i] > this.parentFitness[i]) {
        count++;
        crossoverSum += this.crossovers[i];
        scaleSum += this.scales[i];
        scaleSquares += this.scales[i] * this.scales[i];
      }
      if (fitness[i] >= this.parentFitness[i]) {
        this.parents[i] = this.trials[i];
        this.parentFitness[i] = fitness[i];
      }
    }
    if (count === 0) return;
    // The scale's mean is weighted towards larger values (sum of squares over sum), which keeps
    // it from collapsing just because small steps succeed more often.
    const rate = this.params.learningRate;
    this.meanCR = (1 - rate) * this.meanCR + (rate * crossoverSum) / count;
    this.meanF = (1 - rate) * this.meanF + (rate * scaleSquares) / scaleSum;
  }
}
