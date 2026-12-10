import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import { encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { createRng } from '../src/core/rng';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';
import type { AlgorithmId } from '../src/evolution';
import type { SaveState } from '../src/ui/pilotsPanel';
import { PilotsController, type PilotsView } from '../src/ui/pilotsController';
import { MAX_PILOTS, PILOTS_KEY, PilotStore, type SavedPilot, type SaveOutcome } from '../src/ui/pilotStore';
import { TimeChecks } from '../src/ui/timeChecks';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = genomeFromBase64(fixture.genome);
/** All weights at zero: it leaves each track within a few hundred steps, so its checks end quickly. */
const zeros = () => new Float32Array(genomeSize(netShape(cfg)));

/** A `Storage` over a `Map`. */
class MemoryStorage implements Storage {
  [name: string]: unknown;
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
    this.items.set(key, String(value));
  }
}

/** A valid driver with all weights at zero: never the champion's genome, and its checks end quickly. */
const pilot = (id: string, change: Partial<SavedPilot> = {}): SavedPilot => ({
  id,
  name: `Lontra Serena ${id}`,
  genome: encodeGenome(zeros()),
  brainVersion: BRAIN_VERSION,
  algorithm: 'genetic',
  trackId: 'monza',
  generation: 5,
  savedAt: '2026-12-08T12:00:00.000Z',
  ...change,
});

/** Times on the twelve circuits, in their order: completes the first, leaves the track on the rest. */
const times = (): CircuitResult[] =>
  CHECK_TRACK_IDS.map((trackId, i) =>
    i === 0 ? { trackId, completed: true, lapTime: 98.41666666672164, distance: 8637.5 } : { trackId, completed: false, lapTime: null, distance: 120 * i },
  );

type Call = ['render'] | ['notice', SaveOutcome, string] | ['saveState', SaveState];

/** The training, as a plain object the test changes between calls. */
interface FakeTraining {
  champion: { genome: Float32Array; generation: number } | null;
  history: { generation: number; algorithm: AlgorithmId }[];
  algorithm: AlgorithmId;
  track: { id: string };
}

const SAVED_AT = '2026-12-10T12:00:00.000Z';

/** A controller over `storage`, with a real queue of checks and a section that notes what it is told. */
function setup(storage = new MemoryStorage()) {
  const store = new PilotStore(storage);
  const finished: string[] = [];
  const checks = new TimeChecks(cfg, {
    progress: () => {},
    finished: (id) => finished.push(id),
  });
  const calls: Call[] = [];
  const view: PilotsView = {
    render: () => calls.push(['render']),
    notice: (outcome, name) => calls.push(['notice', outcome, name]),
    setSaveState: (state) => calls.push(['saveState', state]),
  };
  const training: FakeTraining = { champion: null, history: [], algorithm: 'genetic', track: { id: 'interlagos' } };
  let ids = 0;
  const controller = new PilotsController({
    store,
    checks,
    view,
    training,
    cfg,
    nameRng: createRng(1),
    now: () => new Date(SAVED_AT),
    newId: () => `saved-${++ids}`,
  });
  /** The last state the Save button was given. */
  const saveState = () => calls.filter((call) => call[0] === 'saveState').at(-1)?.[1];
  /** Runs the queue of checks until it is empty, and gives the drivers it finished, in order. */
  const drain = (): string[] => {
    for (let i = 0; checks.pending > 0 && i < 10_000; i++) checks.run(1000, () => 0);
    assert.equal(checks.pending, 0, 'the queue never emptied');
    return finished.splice(0);
  };
  return { store, checks, calls, training, controller, saveState, drain };
}

/** Writes `pilots` under the drivers' key as JSON, as the page or another tab would. */
const stored = (pilots: SavedPilot[]): MemoryStorage => {
  const storage = new MemoryStorage();
  storage.setItem(PILOTS_KEY, JSON.stringify(pilots));
  return storage;
};

describe('pilots controller', () => {
  it('saves the champion with its name, algorithm, circuit and generation', () => {
    const { store, checks, calls, training, controller } = setup();
    training.history = [
      { generation: 1, algorithm: 'genetic' },
      { generation: 2, algorithm: 'es' },
      { generation: 3, algorithm: 'de' },
    ];
    training.algorithm = 'de';
    training.champion = { genome: golden, generation: 2 };
    controller.save();

    const pilots = store.list();
    assert.equal(pilots.length, 1);
    const [saved] = pilots;
    assert.equal(saved.id, 'saved-1');
    assert.ok(saved.name.length > 0);
    assert.equal(saved.genome, encodeGenome(golden));
    assert.equal(saved.brainVersion, BRAIN_VERSION);
    // The champion was trained in generation 2, before the switch to differential evolution.
    assert.equal(saved.algorithm, 'es');
    assert.equal(saved.trackId, 'interlagos');
    assert.equal(saved.generation, 2);
    assert.equal(saved.savedAt, SAVED_AT);
    assert.equal('ancestor' in saved, false);
    assert.deepEqual(calls, [['notice', 'saved', saved.name], ['render'], ['saveState', 'done']]);
    // Its times are checked next.
    assert.equal(checks.pending, 1);

    // Without a champion there is nothing to save.
    const empty = setup();
    empty.controller.save();
    assert.deepEqual(empty.store.list(), []);
    assert.deepEqual(empty.calls, []);
  });

  it('keeps the save button in step with the champion and the list', () => {
    const { store, training, controller, saveState } = setup();
    controller.refreshSaveState();
    assert.equal(saveState(), 'wait');
    training.champion = { genome: golden, generation: 1 };
    training.history = [{ generation: 1, algorithm: 'genetic' }];
    controller.refreshSaveState();
    assert.equal(saveState(), 'ready');
    controller.save();
    assert.equal(saveState(), 'done');
    // The section deleted the saved champion: it can be saved again.
    store.remove(store.list()[0].id);
    controller.listChanged();
    assert.equal(saveState(), 'ready');

    const others = Array.from({ length: MAX_PILOTS }, (_, i) => pilot(`p${i}`));
    const full = setup(stored(others));
    full.training.champion = { genome: golden, generation: 1 };
    full.controller.refreshSaveState();
    assert.equal(full.saveState(), 'full');
    full.controller.save();
    assert.equal(full.calls.find((call) => call[0] === 'notice')?.[1], 'full');
    assert.equal(full.store.list().length, MAX_PILOTS);
    assert.equal(full.checks.pending, 0);

    // Already in a full list: saved says more than full.
    const listed = setup(stored([pilot('champion', { genome: encodeGenome(golden) }), ...others.slice(1)]));
    listed.training.champion = { genome: golden, generation: 1 };
    listed.controller.refreshSaveState();
    assert.equal(listed.saveState(), 'done');
  });

  it('writes the ancestor into drivers saved after a start from a driver', () => {
    const { store, training, controller } = setup();
    training.champion = { genome: golden, generation: 4 };
    training.history = [{ generation: 4, algorithm: 'genetic' }];
    assert.equal(controller.lineage, null);
    controller.startedFrom({ id: 'a', name: 'Lince Sereno 9' });
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Lince Sereno 9' });
    controller.save();
    assert.deepEqual(store.list()[0].ancestor, { id: 'a', name: 'Lince Sereno 9' });

    controller.startedFresh();
    assert.equal(controller.lineage, null);
    controller.save();
    const [latest] = store.list();
    assert.equal(latest.id, 'saved-2');
    assert.equal('ancestor' in latest, false);
  });

  it("follows the ancestor's renames while it is listed, and keeps the last name once deleted", () => {
    const storage = stored([pilot('a', { name: 'Lince Sereno 9' })]);
    const { store, calls, training, controller } = setup(storage);
    training.champion = { genome: golden, generation: 3 };
    training.history = [{ generation: 3, algorithm: 'hill' }];
    controller.startedFrom({ id: 'a', name: 'Lince Sereno 9' });

    // Renamed in the section.
    store.update('a', { name: 'Lobo Veloz 2' });
    controller.listChanged();
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Lobo Veloz 2' });

    // Renamed in another tab: the storage event says so.
    new PilotStore(storage).update('a', { name: 'Coruja Atenta 4' });
    controller.storageChanged('darwin-gp:intro-vista');
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Lobo Veloz 2' });
    calls.length = 0;
    controller.storageChanged(PILOTS_KEY);
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Coruja Atenta 4' });
    assert.deepEqual(calls, [['render'], ['saveState', 'ready']]);

    // Deleted: the training's ancestor keeps the name it had last.
    store.remove('a');
    controller.listChanged();
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Coruja Atenta 4' });
    controller.save();
    assert.deepEqual(store.list()[0].ancestor, { id: 'a', name: 'Coruja Atenta 4' });
  });

  it('queues every driver of this simulator without times, once', () => {
    const storage = stored([
      pilot('a'),
      pilot('timed', { results: times() }),
      pilot('older', { brainVersion: '1' }),
      pilot('unreadable', { genome: encodeGenome(new Float32Array(10)) }),
      pilot('e'),
    ]);
    const { store, checks, controller, drain } = setup(storage);
    controller.queueUnchecked();
    controller.queueUnchecked();
    assert.equal(checks.pending, 2);
    assert.deepEqual(drain(), ['a', 'e']);
    // The page stores the times a check finds.
    for (const id of ['a', 'e']) store.update(id, { results: times() });

    // Another tab saved a driver, or cleared the storage: whatever has no times yet is queued.
    new PilotStore(storage).add(pilot('f'));
    controller.storageChanged('darwin-gp:intro-vista');
    assert.equal(checks.pending, 0);
    controller.storageChanged(null);
    controller.storageChanged(PILOTS_KEY);
    assert.equal(checks.pending, 1);
    assert.deepEqual(drain(), ['f']);
  });
});
