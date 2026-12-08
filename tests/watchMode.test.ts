import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { trackById } from '../src/core/tracks';
import { WATCH_MAX_STEPS, WATCH_RESTART_MS, WatchRun } from '../src/ui/watchMode';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = genomeFromBase64(fixture.genome);
/** All weights at zero: the car drives straight on and leaves the track within a few hundred steps. */
const zeros = () => new Float32Array(genomeSize(netShape(cfg)));
/** More steps than any race takes: every race ends, at worst when its time runs out. */
const WHOLE_RACE = 100_000;

describe('watching a saved driver', () => {
  it('drives the pilot alone on the given circuit', () => {
    assert.equal(WATCH_RESTART_MS, 3000);
    assert.equal(WATCH_MAX_STEPS, 16);
    const genome = golden;
    const run = new WatchRun(genome, 'Falcão Ligeiro 17', trackById('spielberg'), cfg);
    assert.equal(run.label, 'Falcão Ligeiro 17');
    assert.equal(run.episode.track.id, 'spielberg');
    assert.equal(run.episode.cars.length, 1);
    assert.equal(run.episode.cars[0].genome, genome);
  });

  it('stops at the end of the run and starts again 3 s later', () => {
    const run = new WatchRun(zeros(), 'x', trackById('interlagos'), cfg);
    assert.ok(run.advance(WHOLE_RACE, 0) > 0);
    const ended = run.episode;
    assert.ok(ended.done);
    assert.equal(run.advance(10, 2999), 0);
    assert.equal(run.episode, ended);
    assert.ok(run.advance(10, 3000) > 0);
    assert.notEqual(run.episode, ended);
    assert.equal(run.episode.cars[0].genome, ended.cars[0].genome);
  });

  it('never steps more than asked', () => {
    const run = new WatchRun(zeros(), 'x', trackById('interlagos'), cfg);
    assert.equal(run.advance(5, 0), 5);
    assert.ok(!run.episode.done);
  });

  it('starts over at once on a new circuit', () => {
    const run = new WatchRun(zeros(), 'x', trackById('interlagos'), cfg);
    run.advance(WHOLE_RACE, 0);
    assert.ok(run.episode.done);
    run.setTrack(trackById('monaco'));
    assert.equal(run.episode.track.id, 'monaco');
    assert.equal(run.episode.time, 0);
    assert.equal(run.episode.done, false);
    // No wait for the end of the old race: the new one is already on.
    assert.equal(run.advance(3, 1), 3);
  });

  it('drives the same lap every run', () => {
    const run = new WatchRun(golden, 'x', trackById('spielberg'), cfg);
    run.advance(WHOLE_RACE, 0);
    const first = run.episode;
    assert.ok(first.done);
    assert.ok(Object.is(first.cars[0].lastLap, fixture.laps[1]), `first run: ${first.cars[0].lastLap}`);
    run.advance(WHOLE_RACE, WATCH_RESTART_MS);
    const second = run.episode;
    assert.notEqual(second, first);
    assert.ok(second.done);
    assert.ok(Object.is(second.cars[0].lastLap, fixture.laps[1]), `second run: ${second.cars[0].lastLap}`);
  });
});
