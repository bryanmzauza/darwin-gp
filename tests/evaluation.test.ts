import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import {
  CircuitCheck,
  compareOverall,
  evaluateCircuit,
  evaluatePilot,
  overallOf,
  type CircuitResult,
  type Overall,
} from '../src/core/evaluation';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { circuits, trackById } from '../src/core/tracks';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = genomeFromBase64(fixture.genome);
/** All 338 weights at zero: the car drives straight on and leaves the track at the first corner. */
const zeros = new Float32Array(genomeSize(netShape(cfg)));

const result = (trackId: string, lapTime: number | null, distance: number): CircuitResult => ({
  trackId,
  completed: lapTime !== null,
  lapTime,
  distance,
});

describe('checked times', () => {
  it("times the golden driver's flying lap exactly", () => {
    const checked = evaluateCircuit(golden, cfg, fixture.trackId);
    assert.equal(checked.trackId, fixture.trackId);
    assert.equal(checked.completed, true);
    // Lap 2, the flying one: lap 1 starts from a standstill.
    assert.ok(Object.is(checked.lapTime, fixture.laps[1]), `${checked.lapTime} against ${fixture.laps[1]}`);
    assert.equal(checked.distance, fixture.distance);
  });

  it('gives the same result in slices of any size', () => {
    // The fixture's race is the one on Spielberg, so its step count says how many calls each slice takes.
    assert.equal(fixture.trackId, 'spielberg');
    const whole = evaluateCircuit(golden, cfg, 'spielberg');
    for (const size of [1, 7, 500]) {
      const check = new CircuitCheck(golden, cfg, 'spielberg');
      assert.equal(check.trackId, 'spielberg');
      let calls = 1;
      let sliced = check.advance(size);
      // Every call before the end gives null.
      while (sliced === null) {
        calls++;
        sliced = check.advance(size);
      }
      assert.equal(calls, Math.ceil(fixture.steps / size), `slices of ${size}`);
      assert.deepEqual(sliced, whole, `slices of ${size}`);
      // Once the race is over, every later call gives the very same result.
      assert.equal(check.advance(size), sliced, `slices of ${size}`);
    }
  });

  it('marks a driver that leaves the track as not completed', () => {
    assert.equal(zeros.length, 338);
    const checked = evaluateCircuit(zeros, cfg, 'interlagos');
    assert.equal(checked.completed, false);
    assert.equal(checked.lapTime, null);
    assert.ok(checked.distance > 0 && checked.distance < trackById('interlagos').length, `distance ${checked.distance}`);
  });

  it('covers the twelve circuits in menu order, the same every time', () => {
    assert.deepEqual(
      evaluatePilot(zeros, cfg).map((r) => r.trackId),
      circuits.map((c) => c.id),
    );
    const ids = ['spielberg', 'monaco'];
    assert.deepEqual(evaluatePilot(golden, cfg, ids), evaluatePilot(golden, cfg, ids));
  });

  it('counts completed circuits and averages the gap to pole', () => {
    const poles = { interlagos: 70, spa: 100, monaco: 70 };
    const results = [result('interlagos', 77, 8618), result('spa', 105, 14004), result('monaco', null, 1234)];
    const overall = overallOf(results, poles);
    assert.equal(overall.completed, 2);
    assert.equal(overall.meanGap, (77 / 70 - 1 + (105 / 100 - 1)) / 2);
    assert.deepEqual(overallOf([result('monaco', null, 1234)], poles), { completed: 0, meanGap: null });
    assert.deepEqual(overallOf([], poles), { completed: 0, meanGap: null });
  });

  it('puts more circuits first, then the smaller gap, and drivers with none last', () => {
    const o = (completed: number, meanGap: number | null): Overall => ({ completed, meanGap });
    const sorted = [o(2, 0.1), o(3, 0.2), o(3, 0.05), o(0, null), o(2, 0.1)].sort(compareOverall);
    assert.deepEqual(sorted, [o(3, 0.05), o(3, 0.2), o(2, 0.1), o(2, 0.1), o(0, null)]);
    assert.equal(compareOverall(o(2, 0.1), o(2, 0.1)), 0);
  });
});
