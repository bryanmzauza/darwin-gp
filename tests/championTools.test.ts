import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  compareUniversal,
  mergeChampions,
  passesUniversal,
  pickFastest,
  pickUniversal,
  renderChampions,
  sumScores,
  writesUniversal,
  type Candidate,
  type UniversalCandidate,
  type UniversalReport,
} from '../scripts/championTools';
import { UNIVERSAL_ID, type ChampionEntry } from '../src/core/champions';
import { CHECK_TRACK_IDS, poleTimes, type CircuitResult } from '../src/core/evaluation';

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

const poles = poleTimes();

/**
 * One result per real circuit, in menu order: those listed in `completed` finish `gap` off pole
 * (0.1 is 10% slower), the others stop short.
 */
const resultsOn = (completed: readonly string[], gap = 0.1): CircuitResult[] =>
  CHECK_TRACK_IDS.map((trackId) =>
    completed.includes(trackId)
      ? { trackId, completed: true, lapTime: poles[trackId] * (1 + gap), distance: 9000 }
      : { trackId, completed: false, lapTime: null, distance: 1200 },
  );

/** A universal candidate that differs from the others only by its results and its generation. */
const universal = (results: CircuitResult[], generation: number): UniversalCandidate => ({
  genome: new Float32Array(4),
  generation,
  results,
});

/** The eleven circuits a universal driver trains on when monaco is the one left out. */
const trainedWithoutMonaco = CHECK_TRACK_IDS.filter((id) => id !== 'monaco');

/** A universal driver checked as the script checks one: on the real circuits, and on the drawn tracks. */
const report = (results: CircuitResult[], drawnCompleted: number): UniversalReport => ({ results, drawnCompleted });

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

describe('the universal driver', () => {
  it("adds each car's scores circuit by circuit, in the order given", () => {
    assert.deepStrictEqual(sumScores([[1e16, 1], [1, 2], [-1e16, 3]]), [0, 6]);
    // The same scores in another order give car 0 a 1: next to 1e16 the 1 is lost, here it is not.
    // Workers answer in any order, so the order of the circuits is fixed rather than theirs.
    assert.deepStrictEqual(sumScores([[1e16, 1], [-1e16, 3], [1, 2]]), [1, 6]);
  });

  it('chooses the universal driver without looking at the circuit it never saw', () => {
    // A misses a training circuit and completes monaco, B completes every training circuit but not
    // monaco. Counted with monaco, A would complete as many as B, closer to pole, and win.
    const a = universal(resultsOn([...trainedWithoutMonaco.slice(1), 'monaco'], 0.05), 20);
    const b = universal(resultsOn(trainedWithoutMonaco, 0.1), 10);
    assert.equal(pickUniversal([a, b], 'monaco'), b);
    assert.equal(pickUniversal([b, a], 'monaco'), b);

    // Not even a pole lap on monaco brings A back.
    const poleOnMonaco = universal(
      a.results.map((result) => (result.trackId === 'monaco' ? { ...result, lapTime: poles.monaco } : result)),
      20,
    );
    assert.equal(pickUniversal([poleOnMonaco, b], 'monaco'), b);
    assert.equal(pickUniversal([b, poleOnMonaco], 'monaco'), b);
  });

  it('prefers the later generation when two candidates tie', () => {
    const early = universal(resultsOn(trainedWithoutMonaco), 40);
    const late = universal(resultsOn(trainedWithoutMonaco), 90);
    assert.equal(pickUniversal([early, late], 'monaco'), late);
    assert.equal(pickUniversal([late, early], 'monaco'), late);
  });

  it('lets in a universal driver only with 8 of 12 and its unseen circuit', () => {
    assert.equal(passesUniversal(resultsOn(['monaco', ...trainedWithoutMonaco.slice(0, 7)]), 'monaco'), true);
    assert.equal(passesUniversal(resultsOn(trainedWithoutMonaco), 'monaco'), false);
    assert.equal(passesUniversal(resultsOn(['monaco', ...trainedWithoutMonaco.slice(0, 6)]), 'monaco'), false);
  });

  it('prefers the universal driver that finishes more drawn tracks, then the closer to pole', () => {
    const moreDrawn = report(resultsOn(CHECK_TRACK_IDS, 0.3), 15);
    const fewerDrawn = report(resultsOn(CHECK_TRACK_IDS, 0.1), 12);
    assert.ok(compareUniversal(moreDrawn, fewerDrawn) < 0);
    assert.ok(compareUniversal(fewerDrawn, moreDrawn) > 0);

    // As many drawn tracks: compareOverall over the 12, so more of them completed first, then the
    // closer to pole.
    const close = report(resultsOn(CHECK_TRACK_IDS, 0.1), 12);
    const far = report(resultsOn(CHECK_TRACK_IDS, 0.3), 12);
    const oneShort = report(resultsOn(CHECK_TRACK_IDS.slice(1), 0.05), 12);
    assert.deepStrictEqual([oneShort, far, close].sort(compareUniversal), [close, far, oneShort]);
    assert.equal(compareUniversal(close, report(resultsOn(CHECK_TRACK_IDS, 0.1), 12)), 0);
  });
});

/** Stands for the script checking the file's universal driver again: gives `held`, and counts its calls. */
function checker(held: UniversalReport | null) {
  const counted = {
    calls: 0,
    check: (): UniversalReport | null => {
      counted.calls++;
      return held;
    },
  };
  return counted;
}

describe('writing the universal driver', () => {
  const passing = report(resultsOn(CHECK_TRACK_IDS), 12);
  // Completes the eleven it trained on and every drawn track, but not monaco, the one it never saw.
  const failing = report(resultsOn(trainedWithoutMonaco), 20);
  const held = entry(UNIVERSAL_ID);
  const stale: ChampionEntry = { ...held, brainVersion: '1' };

  it('writes one that passes when the file holds none', () => {
    assert.equal(writesUniversal(passing, 'monaco', undefined, '2', checker(null).check), true);
  });

  it('writes over the one of this simulator only if it does better', () => {
    const worse = checker(report(resultsOn(CHECK_TRACK_IDS), 10));
    assert.equal(writesUniversal(passing, 'monaco', held, '2', worse.check), true);
    assert.equal(worse.calls, 1);
    assert.equal(writesUniversal(passing, 'monaco', held, '2', checker(report(resultsOn(CHECK_TRACK_IDS), 15)).check), false);
    // A tie keeps the one already there.
    assert.equal(writesUniversal(passing, 'monaco', held, '2', checker(passing).check), false);
    // One whose genome no longer reads back leaves nothing to beat.
    assert.equal(writesUniversal(passing, 'monaco', held, '2', checker(null).check), true);
  });

  it('never writes one that fails, whatever the file holds', () => {
    for (const current of [undefined, held, stale]) {
      assert.equal(writesUniversal(failing, 'monaco', current, '2', checker(report(resultsOn([]), 0)).check), false);
    }
  });

  it('treats one of another brainVersion as absent, without racing it', () => {
    // However well it once did: it no longer drives the way it did when it was trained.
    const strong = checker(report(resultsOn(CHECK_TRACK_IDS, 0.05), 20));
    assert.equal(writesUniversal(passing, 'monaco', stale, '2', strong.check), true);
    assert.equal(strong.calls, 0);
    assert.equal(writesUniversal(failing, 'monaco', stale, '2', strong.check), false);
  });
});
