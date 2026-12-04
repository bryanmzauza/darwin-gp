import { symmetricEigen } from './eigen';
import { randomGenome, ranking, type Optimizer, type OptimizerOptions } from './optimizer';

/**
 * CMA-ES, the covariance matrix adaptation evolution strategy, in its standard form ("The CMA
 * Evolution Strategy: A Tutorial", 2016). Like the simpler strategies it keeps one search
 * distribution instead of a population, but a full one: a mean genome, a step size σ, and a
 * covariance matrix that learns which weights should change together.
 *
 * - The new mean is the weighted average of the best half of the samples.
 * - σ follows the evolution path: steps that keep pointing the same way mean σ is too small,
 *   steps that cancel out mean it is too large. Unlike a σ inherited from the winners, this
 *   grows the step on a slope where every winner is only slightly better.
 * - The covariance learns from that path (rank-one update) and from the winning steps of the
 *   generation (rank-μ update).
 * - Sampling needs the matrix's eigen-decomposition, which costs O(n³), so it is redone only
 *   when the matrix has changed enough (every couple of generations here).
 *
 * The mean races as car 0, like in the other strategies, so the trainer always sees the current
 * best guess. It is ranked with the samples as a step of zero: when it beats them, the mean barely
 * moves and the evolution path shortens, so σ shrinks, as it should when the steps are too long.
 */
export class CMAES implements Optimizer {
  private readonly n: number;
  private readonly lambda: number;
  private readonly weights: Float64Array;
  private readonly mueff: number;
  private readonly cc: number;
  private readonly cs: number;
  private readonly c1: number;
  private readonly cmu: number;
  private readonly damps: number;
  private readonly chiN: number;

  private readonly mean: Float64Array;
  private sigma: number;
  private readonly pc: Float64Array;
  private readonly ps: Float64Array;
  /** Covariance matrix, n × n, symmetric. */
  private readonly C: Float64Array;
  /** C = B · diag(D²) · Bᵀ; eigenvector c of B is stored at [c·n, c·n + n). */
  private readonly B: Float64Array;
  private readonly D: Float64Array;
  private evaluations = 0;
  private decomposedAt = 0;

  /** This generation's samples: the genome raced, and its step from the mean in σ units, y = B·D·z. */
  private current: Float32Array[] = [];
  private readonly ys: Float64Array[];
  private readonly zs: Float64Array[];
  private readonly scratch: Float64Array;

  constructor(
    private readonly options: OptimizerOptions,
    initialSigma = 0.25,
  ) {
    const n = options.dim;
    const lambda = options.popSize;
    this.n = n;
    this.lambda = lambda;

    // Weighted recombination of the best μ = λ/2, log-decreasing weights summing to 1.
    const mu = Math.max(1, Math.floor(lambda / 2));
    const raw = Float64Array.from({ length: mu }, (_, i) => Math.log((lambda + 1) / 2) - Math.log(i + 1));
    const total = raw.reduce((a, b) => a + b, 0);
    this.weights = raw.map((w) => w / total);
    this.mueff = 1 / this.weights.reduce((sum, w) => sum + w * w, 0);

    // Default learning rates of the tutorial.
    const mueff = this.mueff;
    this.cc = (4 + mueff / n) / (n + 4 + (2 * mueff) / n);
    this.cs = (mueff + 2) / (n + mueff + 5);
    this.c1 = 2 / ((n + 1.3) ** 2 + mueff);
    this.cmu = Math.min(1 - this.c1, (2 * (mueff - 2 + 1 / mueff)) / ((n + 2) ** 2 + mueff));
    this.damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + this.cs;
    this.chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

    const seed = options.seeds?.[0];
    this.mean = Float64Array.from(seed && seed.length === n ? seed : randomGenome(n, options.rng));
    this.sigma = initialSigma;
    this.pc = new Float64Array(n);
    this.ps = new Float64Array(n);
    this.C = new Float64Array(n * n);
    this.B = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      this.C[i * n + i] = 1;
      this.B[i * n + i] = 1;
    }
    this.D = new Float64Array(n).fill(1);
    this.ys = Array.from({ length: lambda }, () => new Float64Array(n));
    this.zs = Array.from({ length: lambda }, () => new Float64Array(n));
    this.scratch = new Float64Array(n);
  }

  ask(): Float32Array[] {
    const { n, lambda, mean, sigma, D, scratch } = this;
    const { rng } = this.options;
    this.current = [Float32Array.from(mean)];
    this.ys[0].fill(0);
    this.zs[0].fill(0);
    for (let k = 1; k < lambda; k++) {
      const z = this.zs[k];
      const y = this.ys[k];
      for (let i = 0; i < n; i++) {
        z[i] = rng.normal();
        scratch[i] = D[i] * z[i];
      }
      this.rotate(scratch, y);
      const genome = new Float32Array(n);
      for (let i = 0; i < n; i++) genome[i] = mean[i] + sigma * y[i];
      this.current.push(genome);
    }
    return this.current;
  }

  tell(fitness: ArrayLike<number>): void {
    const { n, lambda, weights, mueff, cc, cs, c1, cmu, C, mean, pc, ps } = this;
    const order = ranking(fitness);
    const mu = weights.length;

    // Weighted mean of the best steps, in the sampling space (yw) and in the isotropic one (zw).
    const yw = new Float64Array(n);
    const zw = new Float64Array(n);
    for (let r = 0; r < mu; r++) {
      const w = weights[r];
      const y = this.ys[order[r]];
      const z = this.zs[order[r]];
      for (let i = 0; i < n; i++) {
        yw[i] += w * y[i];
        zw[i] += w * z[i];
      }
    }
    for (let i = 0; i < n; i++) mean[i] += this.sigma * yw[i];
    this.evaluations += lambda;

    // Step-size path: C^(−½)·yw is simply B·zw.
    const bz = this.scratch;
    this.rotate(zw, bz);
    const csFactor = Math.sqrt(cs * (2 - cs) * mueff);
    let psNorm = 0;
    for (let i = 0; i < n; i++) {
      ps[i] = (1 - cs) * ps[i] + csFactor * bz[i];
      psNorm += ps[i] * ps[i];
    }
    psNorm = Math.sqrt(psNorm);
    // Stall the covariance path while σ is growing fast, so a long step does not stretch C too.
    const generations = this.evaluations / lambda;
    const hsig = psNorm / Math.sqrt(1 - (1 - cs) ** (2 * generations)) / this.chiN < 1.4 + 2 / (n + 1) ? 1 : 0;
    const ccFactor = hsig * Math.sqrt(cc * (2 - cc) * mueff);
    for (let i = 0; i < n; i++) pc[i] = (1 - cc) * pc[i] + ccFactor * yw[i];

    // Covariance: decay, rank-one update from the path, rank-μ update from this generation's best.
    // Only the upper triangle is computed, then mirrored.
    const keep = 1 - c1 - cmu + c1 * (1 - hsig) * cc * (2 - cc);
    for (let i = 0; i < n; i++) {
      const row = i * n;
      const p = c1 * pc[i];
      for (let j = i; j < n; j++) C[row + j] = keep * C[row + j] + p * pc[j];
    }
    for (let r = 0; r < mu; r++) {
      const y = this.ys[order[r]];
      const w = cmu * weights[r];
      for (let i = 0; i < n; i++) {
        const wy = w * y[i];
        if (wy === 0) continue;
        const row = i * n;
        for (let j = i; j < n; j++) C[row + j] += wy * y[j];
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) C[j * n + i] = C[i * n + j];
    }

    this.sigma *= Math.exp((cs / this.damps) * (psNorm / this.chiN - 1));

    if (this.evaluations - this.decomposedAt > lambda / (c1 + cmu) / n / 10) {
      this.decomposedAt = this.evaluations;
      symmetricEigen(n, C, this.B, this.D);
      // Rounding can leave a tiny negative eigenvalue; the spread along it is then just tiny.
      for (let i = 0; i < n; i++) this.D[i] = Math.sqrt(Math.max(this.D[i], 1e-20));
    }
  }

  /** out = B · v. */
  private rotate(v: Float64Array, out: Float64Array): void {
    const { n, B } = this;
    out.fill(0);
    for (let c = 0; c < n; c++) {
      const value = v[c];
      if (value === 0) continue;
      const column = c * n;
      for (let i = 0; i < n; i++) out[i] += B[column + i] * value;
    }
  }
}
