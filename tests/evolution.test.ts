import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRng } from '../src/core/rng';
import { CMAES } from '../src/evolution/cmaes';
import { symmetricEigen } from '../src/evolution/eigen';

const sphere = (x: Float32Array) => x.reduce((sum, v) => sum + v * v, 0);

/** Runs CMA-ES on the sphere and returns the value at the mean (car 0) of every generation. */
function minimiseSphere(dim: number, popSize: number, seed: number, generations: number): number[] {
  const cma = new CMAES({ dim, popSize, rng: createRng(seed) });
  const trace: number[] = [];
  for (let g = 0; g < generations; g++) {
    const values = cma.ask().map(sphere);
    trace.push(values[0]);
    cma.tell(values.map((v) => -v)); // the optimisers maximise
  }
  return trace;
}

describe('eigen-decomposition', () => {
  it('finds orthonormal eigenvectors of a symmetric matrix', () => {
    const n = 30;
    const rng = createRng(1);
    const a = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) a[i * n + j] = a[j * n + i] = rng.normal();
    }
    const vectors = new Float64Array(n * n);
    const values = new Float64Array(n);
    symmetricEigen(n, a, vectors, values);
    for (let c = 0; c < n; c++) {
      for (let r = 0; r < n; r++) {
        let product = 0;
        for (let k = 0; k < n; k++) product += a[r * n + k] * vectors[c * n + k];
        assert.ok(Math.abs(product - values[c] * vectors[c * n + r]) < 1e-10, `A·v = λ·v for vector ${c}`);
      }
      for (let other = 0; other < n; other++) {
        let dot = 0;
        for (let k = 0; k < n; k++) dot += vectors[c * n + k] * vectors[other * n + k];
        assert.ok(Math.abs(dot - (c === other ? 1 : 0)) < 1e-10, `vectors ${c} and ${other}`);
      }
    }
  });
});

describe('CMA-ES', () => {
  it('converges on the sphere in 20 dimensions', () => {
    const trace = minimiseSphere(20, 20, 3, 150);
    assert.ok(trace[0] > 1, `starts far away: ${trace[0]}`);
    assert.ok(trace.at(-1)! < 1e-8, `ends at ${trace.at(-1)}`);
  });

  it('learns the shape of an ill-conditioned valley', () => {
    // Axis scales spanning 1 : 100: a single step size crawls here, a learned covariance does not.
    const dim = 10;
    const valley = (x: Float32Array) => x.reduce((sum, v, i) => sum + 1e4 ** (i / (dim - 1)) * v * v, 0);
    const cma = new CMAES({ dim, popSize: 10, rng: createRng(5) });
    let value = Infinity;
    for (let g = 0; g < 500; g++) {
      const values = cma.ask().map(valley);
      value = values[0];
      cma.tell(values.map((v) => -v));
    }
    assert.ok(value < 1e-10, `ends at ${value}`);
  });

  it('is deterministic for a seed', () => {
    assert.deepEqual(minimiseSphere(20, 12, 7, 40), minimiseSphere(20, 12, 7, 40));
    assert.notDeepEqual(minimiseSphere(20, 12, 7, 40), minimiseSphere(20, 12, 8, 40));
  });

  it('starts from an inherited genome and races the mean as car 0', () => {
    const seed = Float32Array.from({ length: 16 }, (_, i) => i / 10);
    const cma = new CMAES({ dim: 16, popSize: 8, rng: createRng(2), seeds: [seed] });
    const first = cma.ask();
    assert.equal(first.length, 8);
    assert.deepEqual(Array.from(first[0]), Array.from(seed));
    assert.ok(first.slice(1).every((genome) => genome.some((v, i) => v !== seed[i])));
  });
});
