import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHECK_TRACK_IDS, poleTimes, type CircuitResult } from '../src/core/evaluation';
import { circuitRanking, overallPosition, overallRanking, type RankedEntry } from '../src/core/ranking';
import { BRAIN_VERSION } from '../src/core/version';

const poles = poleTimes();

/** Results on the twelve circuits: `gap` off pole on each of the first `completed`, out on the rest. */
function results(completed: number, gap: number): CircuitResult[] {
  return CHECK_TRACK_IDS.map((trackId, i) =>
    i < completed
      ? { trackId, completed: true, lapTime: poles[trackId] * (1 + gap), distance: 9000 }
      : { trackId, completed: false, lapTime: null, distance: 400 },
  );
}

/** The same results with another lap, or none, on one circuit. */
function withLap(base: CircuitResult[], trackId: string, lapTime: number | null): CircuitResult[] {
  return base.map((result) => (result.trackId === trackId ? { ...result, completed: lapTime !== null, lapTime } : result));
}

function entry(id: string, seq: number, entryResults: CircuitResult[], extra: Partial<RankedEntry> = {}): RankedEntry {
  return {
    id,
    name: `Lince Sereno ${seq}`,
    seq,
    brainVersion: BRAIN_VERSION,
    algorithm: 'es',
    trackId: 'interlagos',
    generation: 10 * seq,
    results: entryResults,
    ...extra,
  };
}

describe('ranking order', () => {
  it('orders the overall ranking by circuits completed, then gap to pole, then arrival', () => {
    const eleven = entry('onze', 1, results(11, 0.01));
    const slow = entry('lento', 2, results(12, 0.1));
    const quick = entry('rapido', 3, results(12, 0.05), { ancestor: { id: 'lento', name: 'Lince Sereno 2' } });
    const none = entry('nenhum', 4, results(0, 0));
    // The very same results as `quick`, sent later: arrival breaks the tie.
    const twin = entry('gemeo', 5, results(12, 0.05));
    const noneEarlier = entry('nenhum-antes', 0, results(0, 0));
    // Shuffled, so that the order comes from the rules and not from the list.
    const entries = [none, twin, eleven, slow, noneEarlier, quick];

    const rows = overallRanking(entries, 50);
    assert.deepEqual(
      rows.map((row) => row.id),
      ['rapido', 'gemeo', 'lento', 'onze', 'nenhum-antes', 'nenhum'],
    );
    assert.deepEqual(
      rows.map((row) => row.position),
      [1, 2, 3, 4, 5, 6],
    );
    assert.deepEqual(rows[0], {
      position: 1,
      id: 'rapido',
      name: 'Lince Sereno 3',
      completed: 12,
      meanGap: rows[1].meanGap,
      algorithm: 'es',
      trackId: 'interlagos',
      generation: 30,
      ancestor: { id: 'lento', name: 'Lince Sereno 2' },
    });
    assert.ok(Math.abs(rows[0].meanGap! - 0.05) < 1e-12, `meanGap ${rows[0].meanGap}`);
    assert.equal(rows[3].completed, 11);
    assert.equal(rows[5].completed, 0);
    assert.equal(rows[5].meanGap, null);
    assert.equal('ancestor' in rows[1], false);
    for (const row of rows) assert.equal(overallPosition(entries, row.id), row.position);
  });

  it("orders a circuit's ranking by lap time among those who completed it", () => {
    const track = 'monza';
    const pole = poles[track];
    const third = entry('terceiro', 1, withLap(results(12, 0), track, pole + 2));
    const first = entry('primeiro', 2, withLap(results(3, 0), track, pole + 1));
    const out = entry('fora', 3, withLap(results(12, 0), track, null));
    // The same lap as `first`, sent later.
    const second = entry('segundo', 4, withLap(results(12, 0), track, pole + 1), { algorithm: 'de', trackId: 'seed-77' });
    // Stored results read back could claim a completed lap without a time: it has nothing to rank.
    const claimed = results(12, 0).map((result) => (result.trackId === track ? { ...result, lapTime: null } : result));
    const noTime = entry('sem-tempo', 5, claimed);

    const rows = circuitRanking([out, second, third, noTime, first], track, 50);
    assert.deepEqual(
      rows.map((row) => row.id),
      ['primeiro', 'segundo', 'terceiro'],
    );
    assert.deepEqual(rows[1], {
      position: 2,
      id: 'segundo',
      name: 'Lince Sereno 4',
      lapTime: pole + 1,
      algorithm: 'de',
      trackId: 'seed-77',
      generation: 40,
    });
    assert.deepEqual(circuitRanking([out], track, 50), []);
    assert.deepEqual(circuitRanking([first], 'pista-que-nao-existe', 50), []);
  });

  it('ranks only drivers of this simulator', () => {
    const old = entry('antigo', 1, results(12, 0), { brainVersion: '1' });
    const current = entry('atual', 2, results(1, 0.5));
    const entries = [old, current];
    assert.deepEqual(
      overallRanking(entries, 50).map((row) => [row.id, row.position]),
      [['atual', 1]],
    );
    for (const trackId of CHECK_TRACK_IDS) {
      assert.equal(
        circuitRanking(entries, trackId, 50).some((row) => row.id === 'antigo'),
        false,
        trackId,
      );
    }
    assert.equal(overallPosition(entries, 'antigo'), null);
    assert.equal(overallPosition(entries, 'atual'), 1);
    assert.equal(overallPosition(entries, 'ninguem'), null);
  });

  it('cuts at the limit and numbers from 1', () => {
    const entries = [1, 2, 3, 4, 5].map((seq) => entry(`p${seq}`, seq, results(12, seq / 100)));
    const rows = overallRanking(entries, 3);
    assert.deepEqual(
      rows.map((row) => [row.position, row.id]),
      [
        [1, 'p1'],
        [2, 'p2'],
        [3, 'p3'],
      ],
    );
    assert.deepEqual(
      circuitRanking(entries, 'spa', 2).map((row) => [row.position, row.id]),
      [
        [1, 'p1'],
        [2, 'p2'],
      ],
    );
    assert.deepEqual(overallRanking(entries, 0), []);
    assert.equal(overallRanking(entries, 100).length, 5);
    // The position is in the whole ranking, whatever was cut from a page of it.
    assert.equal(overallPosition(entries, 'p5'), 5);
  });

  it('shows only the public fields of what it ranks', () => {
    // The server ranks its stored records, which carry the genome, its hash and the edit token's hash.
    const record = { ...entry('guardado', 1, results(12, 0.02)), genome: 'AAAA', hash: 'f'.repeat(64), tokenHash: 'e'.repeat(64) };
    const [overall] = overallRanking([record], 50);
    const [circuit] = circuitRanking([record], 'spa', 50);
    for (const row of [overall, circuit]) {
      for (const key of ['genome', 'hash', 'tokenHash', 'seq', 'results', 'brainVersion']) assert.equal(key in row, false, key);
    }
  });
});
