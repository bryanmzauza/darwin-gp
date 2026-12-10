import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { GoldenFixture } from '../scripts/goldenRun';
import { LINEAGE_THRESHOLD, nearestAncestor, weightDistance } from '../server/lineage';
import { CHAMPIONS } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { decodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const n = genomeSize(netShape(defaultConfig));
const golden = decodeGenome(fixture.genome, n)!;

/** Every weight at `value`. */
const filled = (value: number) => new Float32Array(n).fill(value);

describe('lineage', () => {
  it('marks a driver with one weight changed as a descendant', () => {
    const child = golden.slice();
    child[0] += 0.5;
    const distance = weightDistance(child, golden);
    assert.ok(Math.abs(distance - 0.5 / n) < 1e-7, `distance ${distance}`);
    assert.equal(weightDistance(golden, child), distance);
    assert.equal(weightDistance(golden, golden), 0);
    assert.equal(nearestAncestor(child, [{ id: 'ouro', genome: golden }]), 'ouro');
  });

  it('does not mark independent trainings', () => {
    assert.equal(CHAMPIONS.length, 13);
    const drivers = CHAMPIONS.map((entry) => ({ id: entry.trackId, genome: decodeGenome(entry.genome, n)! }));
    for (const driver of drivers) {
      const others = drivers.filter((other) => other !== driver);
      assert.equal(others.length, 12);
      assert.equal(nearestAncestor(driver.genome, others), null, driver.id);
    }
  });

  it('picks the nearest below the threshold, and nothing above it', () => {
    // Powers of two, so that every distance below is exact and one sits right on the threshold.
    const genome = filled(0);
    const far = { id: 'longe', genome: filled(0.5) };
    const near = { id: 'perto', genome: filled(-0.25) };
    const nearest = { id: 'mais-perto', genome: filled(0.125) };
    const twin = { id: 'empatado', genome: filled(-0.125) };
    assert.equal(weightDistance(genome, far.genome), 0.5);
    assert.equal(weightDistance(genome, twin.genome), 0.125);

    assert.equal(nearestAncestor(genome, [far, near, nearest, twin], 0.5), 'mais-perto');
    // A tie goes to the first listed.
    assert.equal(nearestAncestor(genome, [far, twin, near, nearest], 0.5), 'empatado');
    assert.equal(nearestAncestor(genome, [far, near], 0.5), 'perto');
    // Right on the threshold is not below it.
    assert.equal(nearestAncestor(genome, [far], 0.5), null);
    assert.equal(nearestAncestor(genome, [], 0.5), null);
    // A brain of another shape is no relation, however close its weights.
    assert.equal(weightDistance(genome, new Float32Array(n - 1)), Infinity);
    assert.equal(nearestAncestor(genome, [{ id: 'outra-forma', genome: new Float32Array(n - 1) }], 0.5), null);

    // The threshold sits above one weight moved by 0.5, and below the two closest independent
    // trainings measured when it was set, 0.3496 apart.
    assert.ok(LINEAGE_THRESHOLD > 0.5 / n);
    assert.ok(LINEAGE_THRESHOLD < 0.3496);
  });
});
