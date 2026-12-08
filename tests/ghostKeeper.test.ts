import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import type { GhostLap } from '../src/core/ghost';
import type { EpisodeOptions } from '../src/core/simulation';
import type { Track } from '../src/core/track';
import { GhostKeeper, type Recorder } from '../src/ui/ghostKeeper';

/** The keeper reads only a track's id. */
const track = (id: string): Track => ({ id }) as unknown as Track;
const interlagos = track('interlagos');

/** A lap with one sample, enough to tell one recording from another by its time. */
function lap(lapTime: number): GhostLap {
  const one = () => new Float32Array(1);
  return { lapTime, dt: 0.05, x: one(), y: one(), z: one(), heading: one(), pitch: one(), roll: one(), steer: one(), vx: one() };
}

interface Call {
  trackId: string;
  genome: number[];
  lapTime: number;
  options: EpisodeOptions;
}

/** A recorder that notes every call and records each lap it is asked for, unless told to fail. */
function fakeRecorder(fails: (lapTime: number) => boolean = () => false): { record: Recorder; calls: Call[] } {
  const calls: Call[] = [];
  const record: Recorder = (track, genome, _cfg, lapTime, options) => {
    calls.push({ trackId: track.id, genome: [...genome], lapTime, options });
    return fails(lapTime) ? null : lap(lapTime);
  };
  return { record, calls };
}

const genome = (...values: number[]) => Float32Array.from(values);
const cfg = defaultConfig;

describe('ghost keeper', () => {
  it('keeps the ghost to the track it was recorded on', () => {
    const { record } = fakeRecorder();
    const keeper = new GhostKeeper(record);
    keeper.offer(interlagos, genome(1, 2), 71.5, { carIdOffset: 7 });
    assert.equal(keeper.update(0, cfg), true);
    const ghost = keeper.current('interlagos');
    assert.ok(ghost);
    assert.equal(ghost.lap.lapTime, 71.5);
    // The car that set the lap keeps its number, and with it its livery.
    assert.equal(ghost.carId, 7);
    assert.equal(keeper.current('monza'), null);
  });

  it('records at most once every two seconds, keeping only the latest offer', () => {
    const { record, calls } = fakeRecorder();
    const keeper = new GhostKeeper(record);
    assert.equal(GhostKeeper.INTERVAL_MS, 2000);
    keeper.offer(interlagos, genome(1), 80, { carIdOffset: 1 });
    assert.equal(keeper.update(0, cfg), true);
    keeper.offer(interlagos, genome(2), 79, { carIdOffset: 2 });
    keeper.offer(interlagos, genome(3), 78, { carIdOffset: 3 });
    assert.equal(keeper.update(1000, cfg), false);
    assert.equal(keeper.update(2000, cfg), true);
    assert.deepEqual(
      calls.map((call) => [call.genome, call.lapTime, call.options.carIdOffset]),
      [
        [[1], 80, 1],
        [[3], 78, 3],
      ],
    );
    assert.equal(keeper.current('interlagos')?.lap.lapTime, 78);
    // Nothing left to record: later frames cost nothing.
    assert.equal(keeper.update(10000, cfg), false);
    assert.equal(calls.length, 2);
  });

  it('copies the genome, so a later change to the array does not change the ghost', () => {
    const { record, calls } = fakeRecorder();
    const keeper = new GhostKeeper(record);
    const weights = genome(0.5, -0.25, 1);
    keeper.offer(interlagos, weights, 75, {});
    // The optimiser may reuse the vector for the next generation before the ghost is recorded.
    weights.fill(9);
    keeper.update(0, cfg);
    assert.deepEqual(calls[0].genome, [0.5, -0.25, 1]);
  });

  it('keeps the previous ghost when the recorder returns null', () => {
    const { record, calls } = fakeRecorder((lapTime) => lapTime === 70);
    const keeper = new GhostKeeper(record);
    keeper.offer(interlagos, genome(1), 75, { carIdOffset: 4 });
    assert.equal(keeper.update(0, cfg), true);
    keeper.offer(interlagos, genome(2), 70, { carIdOffset: 5 });
    assert.equal(keeper.update(2000, cfg), false);
    assert.equal(calls.length, 2);
    const ghost = keeper.current('interlagos');
    assert.equal(ghost?.lap.lapTime, 75);
    assert.equal(ghost?.carId, 4);
  });

  it('forgets the ghost and the pending offer on clear', () => {
    const { record, calls } = fakeRecorder();
    const keeper = new GhostKeeper(record);
    keeper.offer(interlagos, genome(1), 75, {});
    keeper.update(0, cfg);
    keeper.offer(interlagos, genome(2), 74, {});
    keeper.clear();
    assert.equal(keeper.current('interlagos'), null);
    assert.equal(keeper.update(5000, cfg), false);
    assert.equal(keeper.current('interlagos'), null);
    assert.equal(calls.length, 1);
  });

  it('keeps the pace of recordings across a clear', () => {
    const keeper = new GhostKeeper(fakeRecorder().record);
    keeper.offer(interlagos, genome(1), 75, {});
    assert.equal(keeper.update(0, cfg), true);
    keeper.clear();
    keeper.offer(interlagos, genome(2), 74, {});
    assert.equal(keeper.update(1000, cfg), false);
    assert.equal(keeper.update(2000, cfg), true);
  });

  it('offers the lap of a race only when it beats the record, under the car that drove it', () => {
    const { record, calls } = fakeRecorder();
    const keeper = new GhostKeeper(record);
    const race = {
      track: interlagos,
      options: { carIdOffset: 20 },
      cars: [
        { id: 20, genome: genome(1), bestLap: Infinity },
        // A hair slower than the record lap: the car is found by its lap time bit for bit.
        { id: 21, genome: genome(2), bestLap: 72 + 1e-12 },
        { id: 22, genome: genome(3), bestLap: 72 },
      ],
    };
    // No car completed a lap.
    keeper.offerRecord(race, null, 80);
    assert.equal(keeper.update(0, cfg), false);
    // A lap no faster than the record.
    keeper.offerRecord(race, 72, 72);
    assert.equal(keeper.update(0, cfg), false);
    assert.equal(calls.length, 0);
    // A new record, then the first lap of a training: offered under the id the car raced with.
    keeper.offerRecord(race, 72, 72.5);
    assert.equal(keeper.update(0, cfg), true);
    keeper.offerRecord(race, 72, null);
    assert.equal(keeper.update(2000, cfg), true);
    assert.deepEqual(
      calls.map((call) => [call.genome, call.lapTime, call.options.carIdOffset]),
      [
        [[3], 72, 22],
        [[3], 72, 22],
      ],
    );
    assert.equal(keeper.current('interlagos')?.carId, 22);
  });
});
