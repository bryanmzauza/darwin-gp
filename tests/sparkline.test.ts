import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GenerationRecord } from '../src/core/trainer';
import { sparkPoints } from '../src/ui/sparkline';

/** One record per value, the value as the record score: the only field the sparkline reads. */
const records = (champions: number[]): GenerationRecord[] =>
  champions.map((champion, i) => ({
    generation: i + 1,
    algorithm: 'es',
    best: champion,
    mean: champion / 2,
    champion,
    bestLaps: 0,
    bestLapTime: null,
    finished: false,
  }));

describe('record sparkline', () => {
  it('fits ten thousand generations in 132 points, ending on the latest record', () => {
    const points = sparkPoints(records(Array.from({ length: 10_000 }, (_, i) => i)), 132);
    assert.equal(points.length, 132);
    assert.equal(points[points.length - 1], 9_999);
  });

  it('keeps the best record of each stretch', () => {
    assert.deepEqual(sparkPoints(records([1, 5, 2, 8]), 2), [5, 8]);
  });

  it('gives one point per generation when there are fewer generations than points', () => {
    assert.deepEqual(sparkPoints(records([-40, -12, 3, 3, 57]), 132), [-40, -12, 3, 3, 57]);
  });

  it('draws nothing for an empty history', () => {
    assert.deepEqual(sparkPoints([], 132), []);
  });
});
