import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import { PilotRecords, type PilotRecord } from '../server/store';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import { BRAIN_VERSION } from '../src/core/version';

/** A data folder of its own for one test, removed when the test ends. */
function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'darwin-gp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** One result per circuit, completed on the first only. */
const results: CircuitResult[] = CHECK_TRACK_IDS.map((trackId, i) => ({
  trackId,
  completed: i === 0,
  lapTime: i === 0 ? 98.41666666672164 : null,
  distance: 1000 + i,
}));

/** A driver as the API hands it to `add`; ids are 12 characters, as the server makes them. */
function driver(id: string, changes: Partial<Omit<PilotRecord, 'seq'>> = {}): Omit<PilotRecord, 'seq'> {
  return {
    id,
    name: `Lince Sereno ${id[0]}`,
    brainVersion: BRAIN_VERSION,
    algorithm: 'es',
    trackId: 'spielberg',
    generation: 40,
    results,
    genome: 'AAAAAAAAgD8=',
    hash: id.repeat(6).slice(0, 64),
    submittedAt: '2026-12-10T12:00:00.000Z',
    tokenHash: 'f'.repeat(64),
    ...changes,
  };
}

const A = 'aaaaaaaaaaaa';
const B = 'bbbbbbbbbbbb';
const C = 'cccccccccccc';
const D = 'dddddddddddd';

/** The text of a data file holding `pilots`, as stored records. */
const fileText = (pilots: unknown[], nextSeq = pilots.length + 1, format: unknown = 1) =>
  JSON.stringify({ format, nextSeq, pilots });

const stored = (id: string, seq: number, changes: Partial<Omit<PilotRecord, 'seq'>> = {}): PilotRecord => ({
  ...driver(id, changes),
  seq,
});

describe('ranking data file', () => {
  it('survives a restart', (t) => {
    const dir = folder(t);
    const records = PilotRecords.load(dir);
    const first = records.add(driver(A));
    const second = records.add(driver(B, { ancestor: { id: A, name: first.name } }));
    assert.equal(first.seq, 1);
    assert.equal(second.seq, 2);
    assert.equal(records.rename(A, 'Coruja Atenta 4')?.name, 'Coruja Atenta 4');
    assert.equal(records.remove(A), true);
    assert.equal(records.remove(A), false);
    assert.deepEqual(records.list(), [{ ...second, ancestor: { id: A, name: 'Coruja Atenta 4' } }]);

    const again = PilotRecords.load(dir);
    assert.deepStrictEqual(again.list(), records.list());
    assert.deepStrictEqual(again.byId(B), records.byId(B));
    assert.deepStrictEqual(again.byHash(second.hash), records.byId(B));
    assert.equal(again.byId(A), undefined);
    // Arrival order counts every driver ever sent, the removed one too.
    assert.equal(again.add(driver(C)).seq, 3);
    assert.deepEqual(PilotRecords.load(dir).list().map((record) => record.seq), [2, 3]);
  });

  it("renames the ancestor's name in its descendants", (t) => {
    const dir = folder(t);
    const records = PilotRecords.load(dir);
    records.add(driver(A));
    records.add(driver(B, { ancestor: { id: A, name: 'Lince Sereno a' } }));
    records.add(driver(C, { ancestor: { id: B, name: 'Lince Sereno b' } }));
    records.add(driver(D, { ancestor: { id: 'zzzzzzzzzzzz', name: 'Lobo Veloz 2' } }));

    const renamed = records.rename(A, 'Coruja Atenta 4');
    assert.equal(renamed?.id, A);
    assert.equal(renamed?.name, 'Coruja Atenta 4');
    assert.equal(renamed?.seq, 1);
    assert.equal(records.rename('nowhere00000', 'Lobo Veloz 2'), undefined);

    for (const list of [records.list(), PilotRecords.load(dir).list()]) {
      assert.deepEqual(
        list.map((record) => [record.id, record.name, record.ancestor?.name]),
        [
          [A, 'Coruja Atenta 4', undefined],
          [B, 'Lince Sereno b', 'Coruja Atenta 4'],
          // Only its own ancestor's name: a grandchild names its parent.
          [C, 'Lince Sereno c', 'Lince Sereno b'],
          [D, 'Lince Sereno d', 'Lobo Veloz 2'],
        ],
      );
    }
  });

  it('leaves the old file whole when a write fails', (t) => {
    const dir = folder(t);
    const file = join(dir, 'ranking.json');
    const records = PilotRecords.load(dir);
    const first = records.add(driver(A));
    const before = readFileSync(file);
    const listed = records.list();

    // Nothing can be written where a folder stands.
    const tmp = join(dir, 'ranking.json.tmp');
    mkdirSync(tmp);
    const refused = (error: Error) => error.message.includes(file);
    assert.throws(() => records.add(driver(B)), refused);
    assert.throws(() => records.rename(A, 'Coruja Atenta 4'), refused);
    assert.throws(() => records.remove(A), refused);

    assert.deepEqual(readFileSync(file), before);
    // Nor did memory change: the failed driver is nowhere, the others are as they were.
    assert.deepStrictEqual(records.list(), listed);
    assert.equal(records.list().length, 1);
    assert.equal(records.byId(B), undefined);
    assert.equal(records.byHash(driver(B).hash), undefined);
    assert.deepStrictEqual(records.byId(A), first);

    // The failed add took no seq: the next one gets the seq it would have had.
    rmSync(tmp, { recursive: true });
    assert.equal(records.add(driver(B)).seq, 2);
    assert.deepStrictEqual(PilotRecords.load(dir).list(), records.list());
  });

  it('refuses to start on a file it cannot read', (t) => {
    const dir = folder(t);
    const file = join(dir, 'ranking.json');
    const { id: _id, ...withoutId } = stored(A, 1);
    const cases: Array<[string, string]> = [
      ['broken JSON', '{'],
      ['another format', fileText([], 1, 2)],
      ['a driver without id', fileText([withoutId])],
      ['not an object', '[]'],
      ['no pilots list', JSON.stringify({ format: 1, nextSeq: 1 })],
      ['a bad nextSeq', fileText([], 0)],
      ['a seq at or past nextSeq', fileText([stored(A, 1)], 1)],
      ['one id twice', fileText([stored(A, 1), stored(A, 2, { hash: 'e'.repeat(64) })])],
      ['an unknown algorithm', fileText([stored(A, 1, { algorithm: 'magic' as never })])],
      ['a generation of 0', fileText([stored(A, 1, { generation: 0 })])],
      ['a lap time in text', fileText([stored(A, 1, { results: [{ ...results[0], lapTime: '98' as never }] })])],
      ['a distance past any number', fileText([stored(A, 1)]).replace('"distance":1000', '"distance":1e999')],
      ['an ancestor without name', fileText([stored(A, 1, { ancestor: { id: B } as never })])],
      // Its time would be compared with a pole that does not exist.
      ['a current driver timed on an unknown circuit', fileText([stored(A, 1, { results: [{ ...results[0], trackId: 'seed-5' }] })])],
    ];
    for (const [label, text] of cases) {
      writeFileSync(file, text);
      assert.throws(
        () => PilotRecords.load(dir),
        (error: Error) => error.message.includes(file),
        label,
      );
      assert.equal(readFileSync(file, 'utf8'), text, label);
      assert.deepEqual(readdirSync(dir), ['ranking.json'], label);
    }
  });

  it('keeps a driver of another simulator as it was stored', (t) => {
    const dir = folder(t);
    // Raced in other physics, on circuits this one may not have: stored, never ranked.
    const old = stored(A, 1, { brainVersion: '1', results: [{ trackId: 'seed-5', completed: false, lapTime: null, distance: 3 }] });
    writeFileSync(join(dir, 'ranking.json'), fileText([old]));
    const records = PilotRecords.load(dir);
    assert.deepStrictEqual(records.list(), [old]);
    assert.equal(records.add(driver(B)).seq, 2);
    assert.deepStrictEqual(PilotRecords.load(dir).byId(A), old);
  });

  it('starts empty without a file', (t) => {
    const dir = folder(t);
    const records = PilotRecords.load(dir);
    assert.deepEqual(records.list(), []);
    assert.equal(records.byId(A), undefined);
    assert.equal(records.byHash(driver(A).hash), undefined);
    assert.equal(records.rename(A, 'Coruja Atenta 4'), undefined);
    assert.equal(records.remove(A), false);
    // Reading writes nothing.
    assert.deepEqual(readdirSync(dir), []);

    // Nor does a folder that is not there yet stop it: the first write makes it.
    const deeper = join(dir, 'data', 'ranking');
    const fresh = PilotRecords.load(deeper);
    assert.deepEqual(fresh.list(), []);
    assert.equal(fresh.add(driver(A)).seq, 1);
    assert.deepEqual(readdirSync(deeper), ['ranking.json']);
    assert.deepEqual(PilotRecords.load(deeper).list(), fresh.list());
  });
});
