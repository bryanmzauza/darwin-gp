import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { ghostPose, recordLap, type GhostLap, type GhostPose } from '../src/core/ghost';
import { genomeSize } from '../src/core/network';
import { createRng } from '../src/core/rng';
import { Episode, netShape } from '../src/core/simulation';
import { trackById } from '../src/core/tracks';
import { randomGenome } from '../src/evolution/optimizer';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const track = trackById(fixture.trackId);

/** The golden driver as car 0 of a full grid, so its laps are driven among others. */
function raceAmongOthers(): Episode {
  const rng = createRng(3);
  const others = Array.from({ length: 19 }, () => randomGenome(genomeSize(netShape(cfg)), rng, 0.5));
  const episode = new Episode(track, [genomeFromBase64(fixture.genome), ...others], cfg);
  episode.runToEnd();
  return episode;
}

const newPose = (): GhostPose => ({ x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, steer: 0, vx: 0 });
const CHANNELS = ['x', 'y', 'z', 'heading', 'pitch', 'roll', 'steer', 'vx'] as const;

/** The steps, counted from the start, after which the golden driver ended its first two laps. */
function firstLapEnds(): [number, number] {
  const episode = new Episode(track, [genomeFromBase64(fixture.genome)], cfg);
  const car = episode.cars[0];
  const ends: number[] = [];
  for (let step = 1; ends.length < 2 && !episode.done; step++) {
    episode.step();
    if (car.laps > ends.length) ends.push(step);
  }
  assert.equal(ends.length, 2);
  return [ends[0], ends[1]];
}

describe('ghost lap', () => {
  it('records the fastest lap of a car raced among others, to the bit', () => {
    const car0 = raceAmongOthers().cars[0];
    assert.equal(car0.bestLap, fixture.laps[1]);
    const ghost = recordLap(track, car0.genome, cfg, car0.bestLap, { carIdOffset: 0 });
    assert.ok(ghost);
    assert.ok(Object.is(ghost.lapTime, car0.bestLap));
    assert.equal(ghost.dt, cfg.dt);
    // Lap 2 holds the pose after every step from the end of lap 1 to its own end, both included.
    const [lap1End, lap2End] = firstLapEnds();
    assert.equal(ghost.x.length, lap2End - lap1End + 1);
    for (const key of CHANNELS) assert.equal(ghost[key].length, ghost.x.length, key);
    // It starts exactly where lap 1 ended: one lap's last sample is the next one's first.
    const lap1 = recordLap(track, car0.genome, cfg, fixture.laps[0], { carIdOffset: 0 });
    assert.ok(lap1);
    assert.equal(lap1.x.length, lap1End + 1);
    for (const key of CHANNELS) assert.equal(ghost[key][0], lap1[key][lap1[key].length - 1], key);
  });

  it('records the standing-start lap too, starting where the race starts', () => {
    const ghost = recordLap(track, genomeFromBase64(fixture.genome), cfg, fixture.laps[0]);
    assert.ok(ghost);
    const pose = newPose();
    assert.equal(ghostPose(ghost, 0, pose), true);
    assert.equal(pose.x, Math.fround(track.cx[0]));
    assert.equal(pose.y, Math.fround(track.cy[0]));
  });

  it('returns null for a lap the car never drives', () => {
    const car0 = raceAmongOthers().cars[0];
    assert.equal(recordLap(track, car0.genome, cfg, car0.bestLap + 1e-6, { carIdOffset: 0 }), null);
  });

  it('interpolates between samples and stops after the end', () => {
    const zeros = () => new Float32Array(3);
    const ghost: GhostLap = {
      lapTime: 1,
      dt: 0.5,
      x: Float32Array.of(0, 1, 3),
      y: zeros(),
      z: zeros(),
      heading: zeros(),
      pitch: zeros(),
      roll: zeros(),
      steer: zeros(),
      vx: zeros(),
    };
    const pose = newPose();
    for (const [t, x] of [[0.25, 0.5], [0.75, 2], [1, 3]]) {
      assert.equal(ghostPose(ghost, t, pose), true, `t ${t}`);
      assert.equal(pose.x, x, `t ${t}`);
    }
    // Outside the lap the pose is left as it was: the view keeps nothing half-written.
    const before = { ...pose };
    for (const t of [1.01, -0.01, NaN]) assert.equal(ghostPose(ghost, t, pose), false, `t ${t}`);
    assert.deepEqual(pose, before);
  });
});
