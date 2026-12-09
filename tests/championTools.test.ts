import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeChampions, pickFastest, renderChampions, type Candidate } from '../scripts/championTools';
import { UNIVERSAL_ID, type ChampionEntry } from '../src/core/champions';

const HEADER = '// Written by `npm run champions` and `npm run universal`: run them again rather than change this file.';
const MARK = 'CHAMPIONS: ChampionEntry[] = ';

/** A champion that differs from the others only by its circuit and its genome. */
const entry = (trackId: string, genome = 'AAAAAA=='): ChampionEntry => ({
  trackId,
  genome,
  lapTime: trackId === UNIVERSAL_ID ? null : 80,
  brainVersion: '2',
  generations: 120,
  seed: 1,
});

/** A candidate that differs from the others only by its lap, its seed and its generation. */
const candidate = (lapTime: number | null, seed = 1, generation = 10): Candidate => ({
  genome: new Float32Array(4),
  seed,
  generation,
  result: { trackId: 'interlagos', completed: lapTime !== null, lapTime, distance: 4309 },
});

describe('champions file', () => {
  it('renders a file that reads back to the same entries, bit for bit', () => {
    const entries: ChampionEntry[] = [
      { trackId: 'interlagos', genome: 'AACAPwAAAMA=', lapTime: 84.91234567890123, brainVersion: '2', generations: 312, seed: 3 },
      { trackId: UNIVERSAL_ID, genome: 'AAAAAAAAgD8=', lapTime: null, brainVersion: '2', generations: 900, seed: 1, holdout: 'monaco' },
    ];
    const text = renderChampions(entries);
    assert.equal(text.split('\n')[0], HEADER);
    assert.ok(text.endsWith('\n'));
    const start = text.indexOf(MARK);
    assert.ok(start >= 0, 'no CHAMPIONS in the file');
    const json = text.slice(start + MARK.length, text.indexOf(';', start));
    const read: ChampionEntry[] = JSON.parse(json);
    assert.deepStrictEqual(read, entries);
    assert.ok(Object.is(read[0].lapTime, entries[0].lapTime), `${read[0].lapTime} against ${entries[0].lapTime}`);
  });

  it('orders circuits as the menus do, the universal driver last', () => {
    const merged = mergeChampions([], [entry(UNIVERSAL_ID), entry('monza'), entry('interlagos')]);
    assert.deepEqual(
      merged.map((e) => e.trackId),
      ['interlagos', 'monza', 'universal'],
    );
  });

  it('replaces the circuits given and keeps the rest, the universal driver included', () => {
    const interlagosA = entry('interlagos', 'AAAAAA==');
    const spaA = entry('spa', 'AAAAAA==');
    const universalA = entry(UNIVERSAL_ID, 'AAAAAA==');
    const spaB = entry('spa', 'AACAPw==');
    assert.deepStrictEqual(mergeChampions([interlagosA, spaA, universalA], [spaB]), [interlagosA, spaB, universalA]);
  });
});

describe('picking a champion', () => {
  it('picks the fastest completed lap', () => {
    // One that did not finish loses to any that did, slower or not.
    const incomplete = candidate(null);
    const completed = candidate(84.3);
    assert.equal(pickFastest([incomplete, completed]), completed);
    assert.equal(pickFastest([completed, incomplete]), completed);

    const quick = candidate(84.2);
    const slow = candidate(84.3);
    assert.equal(pickFastest([slow, quick]), quick);
    assert.equal(pickFastest([quick, slow]), quick);

    // Equal laps: the lower seed, then the earlier generation, in whatever order they come.
    const seed2 = candidate(84.2, 2);
    const seed3 = candidate(84.2, 3);
    assert.equal(pickFastest([seed3, seed2]), seed2);
    assert.equal(pickFastest([seed2, seed3]), seed2);
    const early = candidate(84.2, 2, 50);
    const late = candidate(84.2, 2, 80);
    assert.equal(pickFastest([late, early]), early);
    assert.equal(pickFastest([early, late]), early);

    assert.equal(pickFastest([null, incomplete]), null);
  });
});
