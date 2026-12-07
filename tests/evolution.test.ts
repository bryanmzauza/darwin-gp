import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRng } from '../src/core/rng';
import { DifferentialEvolution } from '../src/evolution/differentialEvolution';

const sphere = (g: Float32Array) => -g.reduce((sum, x) => sum + x * x, 0);

describe('optimisers', () => {
  it('differential evolution keeps F in (0, 1] and CR in [0, 1] while it adapts them', () => {
    const de = new DifferentialEvolution({ dim: 20, popSize: 24, rng: createRng(3) });
    for (let gen = 0; gen < 30; gen++) {
      de.tell(de.ask().map(sphere));
      const { meanF, meanCR } = de.adaptation();
      assert.ok(meanF > 0 && meanF <= 1 && meanCR >= 0 && meanCR <= 1, `gen ${gen}: F ${meanF}, CR ${meanCR}`);
    }
    const { meanF, meanCR } = de.adaptation();
    assert.notEqual(meanF, 0.5, `F ${meanF}: the mean never moved`);
    assert.notEqual(meanCR, 0.5, `CR ${meanCR}: the mean never moved`);
  });

  it('differential evolution repeats itself for the same seed', () => {
    const a = new DifferentialEvolution({ dim: 20, popSize: 24, rng: createRng(5) });
    const b = new DifferentialEvolution({ dim: 20, popSize: 24, rng: createRng(5) });
    for (let gen = 0; gen < 5; gen++) {
      const genomes = a.ask();
      assert.deepEqual(b.ask(), genomes, `gen ${gen}`);
      const fitness = genomes.map(sphere);
      a.tell(fitness);
      b.tell(fitness);
    }
  });

  it('differential evolution refuses a population smaller than 3', () => {
    assert.throws(() => new DifferentialEvolution({ dim: 20, popSize: 2, rng: createRng(1) }), /at least 3/);
  });
});
