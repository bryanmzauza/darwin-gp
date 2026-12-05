import { argmax, randomGenome, type Optimizer, type OptimizerOptions } from './optimizer';

/** One-fifth success rule: these two factors balance when one generation in five succeeds. */
const GROW = 1.5;
const SHRINK = 0.9;
const MAX_STEP = 1;
/** A step this small for this many generations in a row means the climber is stuck on a peak. */
const STUCK_STEP = 0.01;
const STUCK_GENERATIONS = 15;

/**
 * Hill climbing: keep one genome, try random variations of it, and move only when a variation
 * scores better. The step size adapts: it grows after a generation in which some
 * variation beat the incumbent and shrinks after one in which none did, so it settles where
 * about one generation in five finds something better. The children of a generation still spread
 * an octave either side of that step, mixing careful refinements with longer jumps.
 *
 * When the step has stayed tiny for a while the climber starts again from a fresh random genome.
 * Nothing is lost: the trainer keeps the best driver ever raced as its champion.
 */
export class HillClimbing implements Optimizer {
  private incumbent: Float32Array;
  private current: Float32Array[] = [];
  private step: number;
  private stuckFor = 0;

  constructor(
    private readonly options: OptimizerOptions,
    private readonly initialStep = 0.15,
  ) {
    this.incumbent = options.seeds?.[0]
      ? Float32Array.from(options.seeds[0])
      : randomGenome(options.dim, options.rng);
    this.step = initialStep;
  }

  /** The step the success rule adapts; each child's own step is drawn around it. */
  stepSize(): number {
    return this.step;
  }

  ask(): Float32Array[] {
    const { dim, popSize, rng } = this.options;
    this.current = [this.incumbent];
    while (this.current.length < popSize) {
      const sigma = this.step * 2 ** (rng.next() * 2 - 1);
      const child = new Float32Array(dim);
      for (let i = 0; i < dim; i++) child[i] = this.incumbent[i] + rng.normal() * sigma;
      this.current.push(child);
    }
    return this.current;
  }

  tell(fitness: ArrayLike<number>): void {
    // The incumbent races as car 0, so on a tie it keeps its place: only a child that scores
    // strictly better counts as a success.
    const winner = argmax(fitness);
    this.incumbent = this.current[winner];
    this.step = winner === 0 ? this.step * SHRINK : Math.min(MAX_STEP, this.step * GROW);

    this.stuckFor = this.step < STUCK_STEP ? this.stuckFor + 1 : 0;
    if (this.stuckFor >= STUCK_GENERATIONS) {
      this.incumbent = randomGenome(this.options.dim, this.options.rng);
      this.step = this.initialStep;
      this.stuckFor = 0;
    }
  }
}
