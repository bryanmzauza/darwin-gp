import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import { encodeGenome } from '../src/core/genomeCodec';
import { BRAIN_VERSION } from '../src/core/version';
import { MAX_PILOTS, PILOTS_KEY, PilotStore, pilotGenome, type SavedPilot } from '../src/ui/pilotStore';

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
    assert.equal(PILOTS_KEY, 'darwin-gp:pilotos:v1');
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

  it('gives no genome for another version or one that does not read', () => {
    assert.equal(pilotGenome(pilot('a', { brainVersion: '1' }), cfg), null);
    assert.equal(pilotGenome(pilot('a', { genome: encodeGenome(new Float32Array(10)) }), cfg), null);
    const genome = pilotGenome(pilot('a'), cfg);
    assert.ok(genome);
    assert.equal(genome.length, 338);
    assert.deepEqual(genome, golden);
  });
});
