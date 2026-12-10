import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { GoldenFixture } from '../scripts/goldenRun';
import { CHAMPIONS, UNIVERSAL_ID, type ChampionEntry } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS } from '../src/core/evaluation';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { generateTrack, trackById } from '../src/core/tracks';
import { BRAIN_VERSION } from '../src/core/version';
import { pickChampion } from '../src/ui/championChoice';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;

/** An entry as the generated file writes one, around the golden driver's genome. */
function entry(trackId: string, changes: Partial<ChampionEntry> = {}): ChampionEntry {
  return { trackId, genome: fixture.genome, lapTime: null, brainVersion: BRAIN_VERSION, generations: 300, seed: 1, ...changes };
}

const interlagos = entry('interlagos', { lapTime: 80.8 });
const universal = entry(UNIVERSAL_ID, { holdout: 'interlagos' });

describe('the champion to watch', () => {
  it('gives a real circuit its own champion', () => {
    const pick = pickChampion(trackById('interlagos'), [interlagos, universal], cfg);
    assert.ok(pick);
    assert.equal(pick.universal, false);
    assert.equal(pick.lapTime, 80.8);
    assert.equal(pick.genome.length, genomeSize(netShape(defaultConfig)));
  });

  it('gives a drawn track the universal driver', () => {
    const pick = pickChampion(generateTrack(5), [interlagos, universal], cfg);
    assert.ok(pick);
    assert.equal(pick.universal, true);
    assert.equal(pick.lapTime, null);
  });

  it('gives nothing when there is no champion', () => {
    // A real circuit never falls back on the universal driver.
    assert.equal(pickChampion(trackById('monza'), [interlagos, universal], cfg), null);
    assert.equal(pickChampion(generateTrack(5), [interlagos], cfg), null);
  });

  it('refuses another brain version or a genome that does not read', () => {
    assert.equal(pickChampion(trackById('interlagos'), [entry('interlagos', { lapTime: 80.8, brainVersion: '1' })], cfg), null);
    assert.equal(pickChampion(trackById('interlagos'), [entry('interlagos', { lapTime: 80.8, genome: 'abc' })], cfg), null);
  });

  it('has a champion for every real circuit on the page', () => {
    for (const id of CHECK_TRACK_IDS) assert.ok(pickChampion(trackById(id), CHAMPIONS, defaultConfig), `${id} has no champion`);
  });

  it('has the universal driver for the drawn tracks on the page', () => {
    assert.ok(pickChampion(generateTrack(5), CHAMPIONS, defaultConfig), 'no universal driver ships');
  });
});
