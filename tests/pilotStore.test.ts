import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import { encodeGenome } from '../src/core/genomeCodec';
import type { PublicPilot } from '../src/core/rankingProtocol';
import { BRAIN_VERSION } from '../src/core/version';
import { LEGACY_PILOTS_KEY, MAX_PILOTS, PILOTS_KEY, PilotStore, pilotGenome, type SavedPilot } from '../src/ui/pilotStore';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = genomeFromBase64(fixture.genome);

/** A `Storage` over a `Map`, that refuses every write while `refuse` is set, as a full quota does. */
class MemoryStorage implements Storage {
  [name: string]: unknown;
  refuse = false;
  private readonly items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    if (this.refuse) throw new Error('QuotaExceededError');
    this.items.set(key, String(value));
  }
}

/** A valid driver with the golden genome. */
const pilot = (id: string, change: Partial<SavedPilot> = {}): SavedPilot => ({
  id,
  name: `Lontra Serena ${id}`,
  genome: encodeGenome(golden),
  brainVersion: BRAIN_VERSION,
  algorithm: 'es',
  trackId: 'interlagos',
  generation: 12,
  savedAt: '2026-12-08T12:00:00.000Z',
  ...change,
});

/** Times on the twelve circuits, in their order: completes the first, leaves the track on the rest. */
const times = (): CircuitResult[] =>
  CHECK_TRACK_IDS.map((trackId, i) =>
    i === 0 ? { trackId, completed: true, lapTime: 98.41666666672164, distance: 8637.5 } : { trackId, completed: false, lapTime: null, distance: 120 * i },
  );

const ids = (pilots: SavedPilot[]) => pilots.map((p) => p.id);

/** Writes `entries` under the drivers' key as JSON, as another page (or a hand edit) could. */
const stored = (entries: unknown): MemoryStorage => {
  const storage = new MemoryStorage();
  storage.setItem(PILOTS_KEY, JSON.stringify(entries));
  return storage;
};

describe('pilot store', () => {
  it('saves, lists newest first and reads back in a new store', () => {
    assert.equal(PILOTS_KEY, 'darwin-gp:pilotos:v2');
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    assert.deepEqual(store.list(), []);
    const first = pilot('a', { ancestor: { id: 'z', name: 'Coruja Atenta 4' }, results: times() });
    const second = pilot('b', { algorithm: 'de', generation: 3 });
    assert.equal(store.add(first), 'saved');
    assert.equal(store.add(second), 'saved');
    assert.equal(store.persistent, true);
    assert.deepEqual(store.list(), [second, first]);
    assert.deepEqual(new PilotStore(storage).list(), [second, first]);
  });

  it('renames and deletes, and says when the pilot is not there', () => {
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    store.add(pilot('a'));
    store.add(pilot('b'));
    assert.equal(store.update('a', { name: 'Lince Sereno 9' }), true);
    assert.equal(store.update('a', { results: times() }), true);
    assert.deepEqual(store.list(), [pilot('b'), pilot('a', { name: 'Lince Sereno 9', results: times() })]);
    assert.equal(store.update('nowhere', { name: 'Lobo Veloz 2' }), false);
    assert.equal(store.remove('a'), true);
    assert.deepEqual(ids(store.list()), ['b']);
    assert.equal(store.remove('a'), false);
    assert.equal(store.update('a', { name: 'Lince Sereno 9' }), false);
    assert.deepEqual(new PilotStore(storage).list(), [pilot('b')]);
  });

  it("gives a renamed pilot's new name to its descendants, which keep it once it is deleted", () => {
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    store.add(pilot('a'));
    store.add(pilot('b', { ancestor: { id: 'a', name: 'Lontra Serena a' } }));
    store.add(pilot('c', { ancestor: { id: 'z', name: 'Coruja Atenta 4' } }));
    store.update('a', { name: 'Lince Sereno 9' });
    store.remove('a');
    assert.deepEqual(new PilotStore(storage).list(), [
      pilot('c', { ancestor: { id: 'z', name: 'Coruja Atenta 4' } }),
      pilot('b', { ancestor: { id: 'a', name: 'Lince Sereno 9' } }),
    ]);
  });

  it('refuses the 51st pilot and keeps the 50', () => {
    assert.equal(MAX_PILOTS, 50);
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    for (let i = 0; i < MAX_PILOTS; i++) assert.equal(store.add(pilot(`p${i}`)), 'saved', `pilot ${i + 1}`);
    assert.equal(store.add(pilot('one-too-many')), 'full');
    assert.equal(store.list().length, MAX_PILOTS);
    assert.equal(new PilotStore(storage).list().length, MAX_PILOTS);
    assert.ok(!ids(store.list()).includes('one-too-many'));
  });

  it('keeps the pilots of this visit in memory when storage refuses to write', () => {
    const refusing = new MemoryStorage();
    refusing.refuse = true;
    const store = new PilotStore(refusing);
    assert.equal(store.add(pilot('a')), 'kept');
    assert.deepEqual(store.list(), [pilot('a')]);
    assert.equal(store.persistent, false);
    assert.deepEqual(new PilotStore(refusing).list(), []);

    // Storage that fills up mid-visit: what it held so far stays, along with what it refused.
    const filling = new MemoryStorage();
    const visit = new PilotStore(filling);
    assert.equal(visit.add(pilot('a')), 'saved');
    filling.refuse = true;
    assert.equal(visit.add(pilot('b')), 'kept');
    assert.equal(visit.persistent, false);
    // From then on the visit's list lives in memory, even once storage would take writes again.
    filling.refuse = false;
    assert.equal(visit.add(pilot('c')), 'kept');
    assert.equal(visit.update('a', { name: 'Lince Sereno 9' }), true);
    assert.equal(visit.remove('b'), true);
    assert.deepEqual(visit.list(), [pilot('c'), pilot('a', { name: 'Lince Sereno 9' })]);
    assert.deepEqual(new PilotStore(filling).list(), [pilot('a')]);
  });

  it('works with no storage at all', () => {
    const store = new PilotStore(null);
    assert.deepEqual(store.list(), []);
    assert.equal(store.add(pilot('a')), 'kept');
    assert.deepEqual(store.list(), [pilot('a')]);
    assert.equal(store.persistent, false);
  });

  it('drops broken entries and keeps pilots of another version', () => {
    const broken = new MemoryStorage();
    broken.setItem(PILOTS_KEY, '{');
    assert.deepEqual(new PilotStore(broken).list(), []);
    assert.deepEqual(new PilotStore(stored({ a: pilot('a') })).list(), []);

    const valid = pilot('a');
    const older = pilot('b', { brainVersion: '1' });
    const storage = stored([
      valid,
      { id: 1 },
      older,
      'x',
      pilot('a', { name: 'Lobo Veloz 2' }),
      null,
      pilot('c', { generation: 0 }),
      pilot('d', { generation: 2.5 }),
      { ...pilot('e'), algorithm: 'neat' },
      { ...pilot('f'), savedAt: 20261208 },
      { ...pilot('g'), ancestor: { id: 'z' } },
    ]);
    assert.deepEqual(new PilotStore(storage).list(), [valid, older]);
  });

  it('forgets stored times that do not match the twelve circuits, so they are checked again', () => {
    const swapped = times();
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    const strayCircuit = times();
    strayCircuit[5] = { ...strayCircuit[5], trackId: 'nowhere' };
    const timeless = times();
    timeless[0] = { ...timeless[0], lapTime: null };
    const timedCrash = times();
    timedCrash[3] = { ...timedCrash[3], lapTime: 75 };
    const wrongType = times();
    (wrongType as unknown[])[2] = { ...wrongType[2], distance: '240' };
    const kinds: Record<string, unknown> = {
      fewer: times().slice(0, 11),
      more: [...times(), times()[0]],
      swapped,
      strayCircuit,
      timeless,
      timedCrash,
      wrongType,
      notAnArray: {},
    };
    const storage = stored([pilot('kept', { results: times() }), ...Object.entries(kinds).map(([id, results]) => ({ ...pilot(id), results }))]);
    const read = new PilotStore(storage).list();
    assert.deepEqual(read, [pilot('kept', { results: times() }), ...Object.keys(kinds).map((id) => pilot(id))]);
    for (const p of read.slice(1)) assert.equal('results' in p, false, p.id);
  });

  it('reads what another tab wrote', () => {
    const storage = new MemoryStorage();
    const here = new PilotStore(storage);
    const there = new PilotStore(storage);
    here.add(pilot('a'));
    assert.deepEqual(ids(there.list()), ['a']);
    there.add(pilot('b'));
    // Each change reads storage first, so the other tab's pilot is never written over.
    assert.equal(here.update('a', { name: 'Lince Sereno 9' }), true);
    assert.deepEqual(there.list(), [pilot('b'), pilot('a', { name: 'Lince Sereno 9' })]);
    there.remove('a');
    assert.deepEqual(ids(here.list()), ['b']);
  });

  it('copies the drivers of the old key once and leaves it', () => {
    assert.equal(LEGACY_PILOTS_KEY, 'darwin-gp:pilotos:v1');
    // Nothing stored: reading writes nothing.
    const empty = new MemoryStorage();
    assert.deepEqual(new PilotStore(empty).list(), []);
    assert.equal(empty.length, 0);

    const storage = new MemoryStorage();
    const old = JSON.stringify([pilot('a', { results: times() }), { id: 1 }, pilot('b', { ancestor: { id: 'a', name: 'Lontra Serena a' } })]);
    storage.setItem(LEGACY_PILOTS_KEY, old);
    const store = new PilotStore(storage);
    const copied = [pilot('a', { results: times() }), pilot('b', { ancestor: { id: 'a', name: 'Lontra Serena a' } })];
    assert.deepEqual(store.list(), copied);
    // The new key holds the list as read; the old one stays as it was, for a tab of the older page.
    assert.deepEqual(JSON.parse(storage.getItem(PILOTS_KEY)!), copied);
    assert.equal(storage.getItem(LEGACY_PILOTS_KEY), old);

    // From then on the new key is the list: emptied, it is not filled from the old one again.
    store.remove('a');
    assert.deepEqual(ids(new PilotStore(storage).list()), ['b']);
    store.remove('b');
    assert.deepEqual(new PilotStore(storage).list(), []);
    assert.equal(storage.getItem(PILOTS_KEY), '[]');
    // An older page that still writes the old key changes nothing here.
    storage.setItem(LEGACY_PILOTS_KEY, JSON.stringify([pilot('c')]));
    assert.deepEqual(new PilotStore(storage).list(), []);

    // Storage that refuses the copy: the old drivers are listed all the same, and nothing is lost
    // yet, since the old key still holds them.
    const refusing = new MemoryStorage();
    refusing.setItem(LEGACY_PILOTS_KEY, old);
    refusing.refuse = true;
    const visit = new PilotStore(refusing);
    assert.deepEqual(visit.list(), copied);
    assert.equal(visit.persistent, true);
    assert.equal(refusing.getItem(PILOTS_KEY), null);
    // Once storage takes writes again, the next reading copies them.
    refusing.refuse = false;
    assert.deepEqual(visit.list(), copied);
    assert.deepEqual(JSON.parse(refusing.getItem(PILOTS_KEY)!), copied);
  });

  it("keeps the ranking id, its name and its token, and the ancestor's ranking id", () => {
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    const sent = pilot('a', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' } });
    // A copy of a brain someone else sent first: its ranking entry has no token.
    const copy = pilot('b', {
      ranking: { id: 'MnOpQrStUvWx', name: 'Coruja Atenta 4', token: null },
      ancestor: { id: 'ranking:AbCdEfGhIjKl', name: 'Lince Sereno 9', rankingId: 'AbCdEfGhIjKl' },
    });
    store.add(sent);
    store.add(copy);
    assert.deepEqual(new PilotStore(storage).list(), [copy, sent]);

    store.add(pilot('c'));
    const entry = { id: 'QrStUvWxYzAb', name: 'Lobo Veloz 2', token: 'fake-edit-token-1111' };
    assert.equal(store.update('c', { ranking: entry }), true);
    assert.deepEqual(new PilotStore(storage).list()[0], pilot('c', { ranking: entry }));
    // A rename here leaves the name in the ranking alone: that one changes only when the ranking takes it.
    store.update('c', { name: 'Lontra Serena 3' });
    assert.deepEqual(new PilotStore(storage).list()[0], pilot('c', { name: 'Lontra Serena 3', ranking: entry }));
    assert.equal(store.update('nowhere', { ranking: entry }), false);
  });

  it("gives a sent driver's ranking id to its descendants, which keep it once it is deleted", () => {
    const storage = new MemoryStorage();
    const store = new PilotStore(storage);
    store.add(pilot('a'));
    store.add(pilot('b', { ancestor: { id: 'a', name: 'Lontra Serena a' } }));
    store.add(pilot('c', { ancestor: { id: 'z', name: 'Coruja Atenta 4' } }));
    store.update('a', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lontra Serena a', token: 'fake-edit-token-0000' } });
    store.remove('a');
    assert.deepEqual(new PilotStore(storage).list(), [
      pilot('c', { ancestor: { id: 'z', name: 'Coruja Atenta 4' } }),
      pilot('b', { ancestor: { id: 'a', name: 'Lontra Serena a', rankingId: 'AbCdEfGhIjKl' } }),
    ]);
  });

  it('drops a ranking field of the wrong shape, not the driver', () => {
    const kinds: Record<string, unknown> = {
      text: 'AbCdEfGhIjKl',
      nothing: null,
      list: [],
      numberId: { id: 1, name: 'Lince Sereno 9', token: null },
      noName: { id: 'AbCdEfGhIjKl', token: null },
      noToken: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9' },
      numberToken: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 7 },
    };
    const kept = pilot('kept', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: null } });
    const storage = stored([
      kept,
      ...Object.entries(kinds).map(([id, ranking]) => ({ ...pilot(id), ranking })),
      // An ancestor's ranking id of the wrong type is forgotten; the ancestor stays.
      { ...pilot('ancestor'), ancestor: { id: 'z', name: 'Coruja Atenta 4', rankingId: 7 } },
      // Only the fields of a ranking entry are read: anything else in it stays behind.
      { ...pilot('extra'), ranking: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000', tokenHash: 'abc' } },
    ]);
    const read = new PilotStore(storage).list();
    assert.deepEqual(read, [
      kept,
      ...Object.keys(kinds).map((id) => pilot(id)),
      pilot('ancestor', { ancestor: { id: 'z', name: 'Coruja Atenta 4' } }),
      pilot('extra', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' } }),
    ]);
    for (const p of read.slice(1, 1 + Object.keys(kinds).length)) assert.equal('ranking' in p, false, p.id);
    assert.equal('rankingId' in read.find((p) => p.id === 'ancestor')!.ancestor!, false);
  });

  it("reads a ranking driver's brain only when it is of this simulator", () => {
    const ranked: PublicPilot & { genome: string } = {
      id: 'AbCdEfGhIjKl',
      name: 'Lince Sereno 9',
      brainVersion: '1',
      algorithm: 'es',
      trackId: 'interlagos',
      generation: 12,
      submittedAt: '2026-12-10T12:00:00.000Z',
      results: times(),
      completed: 1,
      meanGap: null,
      genome: encodeGenome(golden),
    };
    assert.equal(pilotGenome(ranked, cfg), null);
    assert.deepEqual(pilotGenome({ ...ranked, brainVersion: BRAIN_VERSION }, cfg), golden);
    assert.equal(pilotGenome({ ...ranked, brainVersion: BRAIN_VERSION, genome: 'AAAA' }, cfg), null);
  });

  it('gives no genome for another version or one that does not read', () => {
    assert.equal(pilotGenome(pilot('a', { brainVersion: '1' }), cfg), null);
    assert.equal(pilotGenome(pilot('a', { genome: encodeGenome(new Float32Array(10)) }), cfg), null);
    const genome = pilotGenome(pilot('a'), cfg);
    assert.ok(genome);
    assert.equal(genome.length, 338);
    assert.deepEqual(genome, golden);
  });
});
