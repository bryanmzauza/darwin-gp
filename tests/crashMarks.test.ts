import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Car, CarStatus } from '../src/core/simulation';
import { CrashMarks } from '../src/ui/crashMarks';

/** The marks read only a car's position and status. */
const car = (x: number, y: number, status: CarStatus): Car => ({ x, y, status }) as unknown as Car;

/** Every mark shown while `current` runs, in drawing order. */
function shown(marks: CrashMarks, current: number): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  marks.forEach(current, (x, y, alpha) => out.push([x, y, alpha]));
  return out;
}

describe('crash marks', () => {
  it('keeps only cars that crashed, spun or stalled', () => {
    const marks = new CrashMarks();
    marks.add(1, [
      car(1, 1, 'crashed'),
      car(2, 2, 'running'),
      car(3, 3, 'spun'),
      car(4, 4, 'finished'),
      car(5, 5, 'stalled'),
      car(6, 6, 'timeout'),
    ]);
    assert.equal(marks.size, 3);
    assert.deepEqual(
      shown(marks, 2).map(([x, y]) => [x, y]),
      [
        [1, 1],
        [3, 3],
        [5, 5],
      ],
    );
  });

  it('fades marks by age and drops them after six generations', () => {
    const marks = new CrashMarks();
    marks.add(10, [car(7, 8, 'crashed')]);
    const alphaAt = (current: number) => shown(marks, current).map(([, , alpha]) => alpha);
    // A generation's marks appear once it has ended, not while it still races.
    assert.deepEqual(shown(marks, 10), []);
    assert.deepEqual(shown(marks, 11), [[7, 8, 1]]);
    assert.equal(alphaAt(16).length, 1);
    assert.ok(Math.abs(alphaAt(16)[0] - 1 / 6) < 1e-12, `alpha ${alphaAt(16)[0]} at age 5`);
    assert.deepEqual(shown(marks, 17), []);
  });

  it('holds at most 120 marks per generation and six generations', () => {
    const marks = new CrashMarks();
    const wrecks = Array.from({ length: 200 }, (_, i) => car(i, 1000 + i, 'crashed'));
    for (let generation = 1; generation <= 50; generation++) marks.add(generation, wrecks);
    assert.equal(CrashMarks.GENERATIONS, 6);
    assert.equal(CrashMarks.PER_GENERATION, 120);
    assert.equal(marks.size, 720);
    // The first 120 cars of each of the last six generations, oldest generation first.
    const latest = shown(marks, 51);
    assert.equal(latest.length, 720);
    assert.deepEqual(latest[0].slice(0, 2), [0, 1000]);
    assert.ok(Math.abs(latest[0][2] - 1 / 6) < 1e-12);
    assert.deepEqual(latest[719], [119, 1119, 1]);
  });

  it('forgets everything on clear', () => {
    const marks = new CrashMarks();
    marks.add(3, [car(1, 2, 'spun'), car(3, 4, 'stalled')]);
    marks.clear();
    assert.equal(marks.size, 0);
    assert.deepEqual(shown(marks, 4), []);
  });
});
