import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { GOLDEN_TRACKS, genomeFromBase64, goldenRun, measureFixture, nextFixture, trackHash, type GoldenFixture } from '../scripts/goldenRun';
import { trackById } from '../src/core/tracks';
import { BRAIN_VERSION } from '../src/core/version';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));

describe('golden race', () => {
  it('drives the stored driver through the very same race, bit for bit', () => {
    const run = goldenRun(genomeFromBase64(fixture.genome), fixture.trackId);
    assert.equal(run.status, 'finished');
    assert.equal(run.laps.length, 2);
    assert.equal(run.steps, fixture.steps);
    assert.equal(run.distance, fixture.distance);
    assert.deepEqual(run.laps, fixture.laps);
    assert.equal(run.hash, fixture.hash);
  });

  it('was recorded under the current BRAIN_VERSION', () => {
    assert.equal(fixture.brainVersion, BRAIN_VERSION);
  });

  it('builds every circuit exactly as recorded', () => {
    assert.deepEqual(Object.keys(fixture.tracks), GOLDEN_TRACKS);
    for (const id of GOLDEN_TRACKS) assert.equal(trackHash(trackById(id)), fixture.tracks[id], id);
  });

  it('notices a single weight changed by a single bit', () => {
    const genome = genomeFromBase64(fixture.genome);
    const before = genome[100];
    genome[100] = Math.fround(before * (1 + 2 ** -23));
    assert.notEqual(genome[100], before);
    assert.notEqual(goldenRun(genome, fixture.trackId).hash, fixture.hash);
  });

  it('refuses to record a changed race or circuit under the same BRAIN_VERSION', () => {
    const changedRace = { ...fixture, hash: '00000000' };
    const changedCircuit = { ...fixture, tracks: { ...fixture.tracks, spa: '00000000' } };
    assert.throws(() => nextFixture(fixture, changedRace), /BRAIN_VERSION/);
    assert.throws(() => nextFixture(fixture, changedCircuit), /BRAIN_VERSION/);
    assert.deepEqual(nextFixture(fixture, { ...changedRace, brainVersion: 'next' }), { ...changedRace, brainVersion: 'next' });
    assert.deepEqual(nextFixture(null, fixture), fixture);
    // Recording today's race again changes nothing.
    assert.deepEqual(nextFixture(fixture, measureFixture(fixture.genome, fixture.trackId, 'another description')), fixture);
  });
});
