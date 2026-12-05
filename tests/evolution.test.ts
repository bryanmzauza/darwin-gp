import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRng } from '../src/core/rng';
import { DifferentialEvolution } from '../src/evolution/differentialEvolution';
import { HillClimbing } from '../src/evolution/hillClimbing';

const sphere = (g: Float32Array) => -g.reduce((sum, x) => sum + x * x, 0);

describe('optimisers', () => {
  it('differential evolution keeps F in (0, 1] and CR in [0, 1] while it adapts them', () => {
    const de = new DifferentialEvolution({ dim: 20, popSize: 24, rng: createRng(3) });
    for (let gen = 0; gen < 30; gen++) {
      de.tell(de.ask().map(sphere));
      const { meanF, meanCR } = de.adaptation();
      assert.ok(meanF > 0 && meanF <= 1 && meanCR >= 0 && meanCR <= 1, `gen ${gen}: F ${meanF}, CR ${meanCR}`);
    }
  });

  it('hill climbing grows its step after successes and shrinks it after failures', () => {
    const grow = new HillClimbing({ dim: 20, popSize: 8, rng: createRng(4) });
    const start = grow.stepSize();
    for (let gen = 0; gen < 10; gen++) grow.tell(grow.ask().map((_, i) => (i === 1 ? 1 : 0))); // a child always wins
    assert.ok(grow.stepSize() > start);
    const shrink = new HillClimbing({ dim: 20, popSize: 8, rng: createRng(4) });
    for (let gen = 0; gen < 10; gen++) shrink.tell(shrink.ask().map((_, i) => (i === 0 ? 1 : 0))); // the incumbent always wins
    assert.ok(shrink.stepSize() < start);
  });
});
