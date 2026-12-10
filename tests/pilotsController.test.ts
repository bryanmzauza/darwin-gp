import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import { encodeGenome } from '../src/core/genomeCodec';
import { generateName } from '../src/core/names';
import { genomeSize } from '../src/core/network';
import type { PublicPilot, SubmitResult } from '../src/core/rankingProtocol';
import { createRng } from '../src/core/rng';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';
import type { AlgorithmId } from '../src/evolution';
import type { SaveState } from '../src/ui/pilotsPanel';
import { PilotsController, type PilotsView, type RankingNote } from '../src/ui/pilotsController';
import { MAX_PILOTS, PILOTS_KEY, PilotStore, type SavedPilot, type SaveOutcome } from '../src/ui/pilotStore';
import { RankingClient } from '../src/ui/rankingApi';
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

type Call = ['render'] | ['notice', SaveOutcome, string] | ['saveState', SaveState] | ['rankingNote', RankingNote];

/** The training, as a plain object the test changes between calls. */
interface FakeTraining {
  champion: { genome: Float32Array; generation: number } | null;
  history: { generation: number; algorithm: AlgorithmId }[];
  algorithm: AlgorithmId;
  track: { id: string };
}

const SAVED_AT = '2026-12-10T12:00:00.000Z';

/** What the fake ranking server was asked: the body read back from its JSON. */
interface Sent {
  method: string;
  url: string;
  headers: Headers;
  body: unknown;
}

/** An answer with a JSON body, as the server writes them. */
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/** Timers that never fire: every answer in these tests comes, or is held back, by hand. */
const stillClock = {
  setTimeout: (() => 0) as unknown as typeof setTimeout,
  clearTimeout: (() => {}) as unknown as typeof clearTimeout,
};

/**
 * A ranking server behind a real client: each request takes the next of `replies` (none left: the
 * connection is refused), and is kept in `sent`.
 */
function rankingServer() {
  const sent: Sent[] = [];
  const replies: Array<(request: Sent) => Response | Promise<Response>> = [];
  const fetchImpl = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const request: Sent = {
      method: init.method ?? 'GET',
      url: String(input),
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    sent.push(request);
    const reply = replies.shift();
    return reply ? Promise.resolve(reply(request)) : Promise.reject(new TypeError('Failed to fetch'));
  }) as typeof fetch;
  return { client: new RankingClient('http://localhost:8787', fetchImpl, stillClock), sent, replies };
}

/** A driver as the ranking shows it. */
const ranked = (id: string, name: string): PublicPilot => ({
  id,
  name,
  brainVersion: BRAIN_VERSION,
  algorithm: 'genetic',
  trackId: 'monza',
  generation: 5,
  submittedAt: SAVED_AT,
  results: times(),
  completed: 1,
  meanGap: 0.05,
});

/** The server's answer to a send: a new driver, with its token, or a copy of one ranked already, without. */
const accepted = (id: string, name: string, position: number | null, token: string) =>
  json(201, { pilot: ranked(id, name), position, duplicate: false, editToken: token } satisfies SubmitResult);
const copyOf = (id: string, name: string, position: number | null) =>
  json(200, { pilot: ranked(id, name), position, duplicate: true, editToken: null } satisfies SubmitResult);

/** Lets every callback already due run: promise reactions and the body reads of a Response. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A controller over `storage`, with a real queue of checks and a section that notes what it is told. */
function setup(storage = new MemoryStorage(), ranking: RankingClient | null = null) {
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
    rankingNote: (note) => calls.push(['rankingNote', note]),
  };
  const training: FakeTraining = { champion: null, history: [], algorithm: 'genetic', track: { id: 'interlagos' } };
  let ids = 0;
  const controller = new PilotsController({
    store,
    checks,
    view,
    training,
    cfg,
    ranking,
    nameRng: createRng(1),
    now: () => new Date(SAVED_AT),
    newId: () => `saved-${++ids}`,
  });
  /** The last state the Save button was given. */
  const saveState = () => calls.filter((call) => call[0] === 'saveState').at(-1)?.[1];
  /** The ranking notes the section was given, in order. */
  const notes = () => calls.flatMap((call) => (call[0] === 'rankingNote' ? [call[1]] : []));
  /** The driver as stored now. */
  const listed = (id: string) => store.list().find((candidate) => candidate.id === id);
  /** Runs the queue of checks until it is empty, and gives the drivers it finished, in order. */
  const drain = (): string[] => {
    for (let i = 0; checks.pending > 0 && i < 10_000; i++) checks.run(1000, () => 0);
    assert.equal(checks.pending, 0, 'the queue never emptied');
    return finished.splice(0);
  };
  return { store, checks, calls, training, controller, saveState, notes, listed, drain };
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
    // Its name is drawn from nameRng alone: the same seed draws the same name.
    const names = createRng(1);
    assert.equal(saved.name, generateName(names, new Set()));
    // The next driver's name is the generator's next one, never a name the list holds already.
    training.champion = { genome: zeros(), generation: 3 };
    controller.save();
    const [next] = store.list();
    assert.notEqual(next.name, saved.name);
    assert.equal(next.name, generateName(names, new Set([saved.name])));

    // A list that holds the name the seed would draw first: the champion is named again.
    const first = generateName(createRng(1), new Set());
    const taken = setup(stored([pilot('a', { name: first })]));
    taken.training.champion = { genome: golden, generation: 1 };
    taken.controller.save();
    const [drawnAgain] = taken.store.list();
    assert.notEqual(drawnAgain.name, first);
    assert.equal(drawnAgain.name, generateName(createRng(1), new Set([first])));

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
    assert.equal(checks.pending, 1);
    controller.storageChanged(PILOTS_KEY);
    assert.equal(checks.pending, 1);
    assert.deepEqual(drain(), ['f']);
  });

  it('sends a driver once, even when clicked twice', async () => {
    const server = rankingServer();
    const { calls, controller, notes, listed } = setup(stored([pilot('a')]), server.client);
    let answer!: (response: Response) => void;
    server.replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    const first = controller.send('a');
    const second = controller.send('a');
    await second;
    await settle();
    assert.equal(server.sent.length, 1);
    assert.deepEqual(notes(), []);

    answer(accepted('AbCdEfGhIjKl', 'Lontra Serena a', 4, 'fake-edit-token-0000'));
    await first;
    assert.equal(server.sent.length, 1);
    assert.deepEqual(listed('a')?.ranking, { id: 'AbCdEfGhIjKl', name: 'Lontra Serena a', token: 'fake-edit-token-0000' });
    // The note, then the list drawn again with the driver in the ranking.
    assert.deepEqual(calls.slice(-2), [['rankingNote', { kind: 'sent', name: 'Lontra Serena a', position: 4 }], ['render']]);
    // Sent, it is not sent again.
    assert.equal(controller.canSend(listed('a')!), false);
    await controller.send('a');
    assert.equal(server.sent.length, 1);

    // A send that failed may be tried again.
    const retry = rankingServer();
    const again = setup(stored([pilot('b')]), retry.client);
    await again.controller.send('b');
    assert.deepEqual(again.notes(), [{ kind: 'failed', failure: 'unavailable' }]);
    assert.equal(again.listed('b')?.ranking, undefined);
    assert.equal(again.controller.canSend(again.listed('b')!), true);
    retry.replies.push(() => accepted('MnOpQrStUvWx', 'Lontra Serena b', 1, 'fake-edit-token-1111'));
    await again.controller.send('b');
    assert.equal(retry.sent.length, 2);
    assert.equal(again.listed('b')?.ranking?.id, 'MnOpQrStUvWx');
  });

  it('records what the ranking gave back, a copy without a token', async () => {
    const server = rankingServer();
    const storage = stored([pilot('a', { results: times() }), pilot('b'), pilot('c'), pilot('d')]);
    const { controller, notes, listed } = setup(storage, server.client);

    // The server may keep another name than the one sent: the ranking's is the one recorded.
    server.replies.push(() => accepted('AbCdEfGhIjKl', 'Lince Sereno 9', 2, 'fake-edit-token-0000'));
    await controller.send('a');
    // The driver's own fields, and nothing of what the page checked: the server races it itself.
    assert.deepEqual(server.sent[0].body, {
      genome: encodeGenome(zeros()),
      brainVersion: BRAIN_VERSION,
      algorithm: 'genetic',
      trackId: 'monza',
      generation: 5,
      name: 'Lontra Serena a',
    });
    assert.equal(server.sent[0].method, 'POST');
    assert.equal(server.sent[0].url, 'http://localhost:8787/api/pilotos');
    assert.deepEqual(listed('a'), pilot('a', { results: times(), ranking: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' } }));

    // The same brain sent before by someone else: that driver, and no token to rename it with.
    server.replies.push(() => copyOf('MnOpQrStUvWx', 'Coruja Atenta 4', null));
    await controller.send('b');
    assert.deepEqual(listed('b')?.ranking, { id: 'MnOpQrStUvWx', name: 'Coruja Atenta 4', token: null });

    // Sent from two tabs at once: the one that got the token keeps it, whichever answer comes last.
    let answer!: (response: Response) => void;
    server.replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    const sending = controller.send('c');
    await settle();
    new PilotStore(storage).update('c', { ranking: { id: 'QrStUvWxYzAb', name: 'Lontra Serena c', token: 'fake-edit-token-2222' } });
    answer(copyOf('QrStUvWxYzAb', 'Lontra Serena c', 7));
    await sending;
    assert.deepEqual(listed('c')?.ranking, { id: 'QrStUvWxYzAb', name: 'Lontra Serena c', token: 'fake-edit-token-2222' });

    // Refused: nothing recorded, and the note says why.
    server.replies.push(() => json(503, { error: 'busy' }));
    await controller.send('d');
    assert.equal(listed('d')?.ranking, undefined);

    assert.deepEqual(notes(), [
      { kind: 'sent', name: 'Lince Sereno 9', position: 2 },
      { kind: 'duplicate', name: 'Coruja Atenta 4' },
      { kind: 'duplicate', name: 'Lontra Serena c' },
      { kind: 'failed', failure: 'busy' },
    ]);
  });

  it('does not send a driver of another simulator, or without a server', async () => {
    const older = pilot('older', { brainVersion: '1' });
    const unreadable = pilot('unreadable', { genome: encodeGenome(new Float32Array(10)) });
    const sent = pilot('sent', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lontra Serena sent', token: null } });
    const fresh = pilot('fresh');
    const server = rankingServer();
    const { controller, calls } = setup(stored([older, unreadable, sent, fresh]), server.client);
    assert.equal(controller.canSend(older), false);
    assert.equal(controller.canSend(unreadable), false);
    assert.equal(controller.canSend(sent), false);
    assert.equal(controller.canSend(fresh), true);
    for (const id of ['older', 'unreadable', 'sent', 'nowhere']) await controller.send(id);
    assert.equal(server.sent.length, 0);
    assert.deepEqual(calls, []);

    // No address configured: no button, and nothing asked of the network.
    const offline = setup(stored([fresh]), null);
    assert.equal(offline.controller.canSend(fresh), false);
    await offline.controller.send('fresh');
    assert.deepEqual(offline.calls, []);
    assert.equal(offline.listed('fresh')?.ranking, undefined);
  });

  it('renames in the ranking too, and says so when it could not', async () => {
    const server = rankingServer();
    const storage = stored([
      pilot('a', { ranking: { id: 'AbCdEfGhIjKl', name: 'Lontra Serena a', token: 'fake-edit-token-0000' } }),
      pilot('b', { ranking: { id: 'MnOpQrStUvWx', name: 'Coruja Atenta 4', token: null } }),
      pilot('c'),
    ]);
    const { store, calls, controller, notes, listed } = setup(storage, server.client);

    // The section renamed the driver here; the ranking takes the new name.
    store.update('a', { name: 'Lince Sereno 9' });
    server.replies.push(() => json(200, { pilot: ranked('AbCdEfGhIjKl', 'Lince Sereno 9') }));
    await controller.renamed('a', 'Lince Sereno 9');
    assert.equal(server.sent.length, 1);
    const [patch] = server.sent;
    assert.equal(patch.method, 'PATCH');
    assert.equal(patch.url, 'http://localhost:8787/api/pilotos/AbCdEfGhIjKl');
    assert.equal(patch.headers.get('Authorization'), 'Bearer fake-edit-token-0000');
    assert.deepEqual(patch.body, { name: 'Lince Sereno 9' });
    assert.deepEqual(listed('a')?.ranking, { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' });
    assert.deepEqual(notes(), []);
    assert.deepEqual(calls.at(-1), ['render']);

    // The server down, or refusing: the name changed only here, and the note gives the ranking's.
    store.update('a', { name: 'Lobo Veloz 2' });
    server.replies.push(() => json(500, { error: 'internal' }));
    await controller.renamed('a', 'Lobo Veloz 2');
    store.update('a', { name: 'Lobo Veloz 3' });
    server.replies.push(() => json(403, { error: 'forbidden' }));
    await controller.renamed('a', 'Lobo Veloz 3');
    assert.equal(server.sent.length, 3);
    assert.deepEqual(listed('a')?.ranking, { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' });

    // A copy has no token: the ranking's name stays its first sender's.
    store.update('b', { name: 'Lince Sereno 7' });
    await controller.renamed('b', 'Lince Sereno 7');
    assert.equal(server.sent.length, 3);
    assert.deepEqual(notes(), [
      { kind: 'renamedHereOnly', name: 'Lince Sereno 9' },
      { kind: 'renamedHereOnly', name: 'Lince Sereno 9' },
      { kind: 'renamedHereOnly', name: 'Coruja Atenta 4' },
    ]);

    // A driver not in the ranking: the rename here is all there is.
    calls.length = 0;
    store.update('c', { name: 'Lince Sereno 8' });
    await controller.renamed('c', 'Lince Sereno 8');
    // Renamed to the name it has in the ranking already: nothing to ask, nothing to say.
    store.update('b', { name: 'Coruja Atenta 4' });
    await controller.renamed('b', 'Coruja Atenta 4');
    assert.equal(server.sent.length, 3);
    assert.deepEqual(calls, []);

    // No server configured: a driver sent before keeps its ranking name, and the note says so.
    const offline = setup(storage, null);
    await offline.controller.renamed('a', 'Lobo Veloz 3');
    assert.deepEqual(offline.notes(), [{ kind: 'renamedHereOnly', name: 'Lince Sereno 9' }]);
  });

  it('sends the ranking id of the driver a training started from', async () => {
    const server = rankingServer();
    const { store, training, controller, listed } = setup(stored([pilot('a')]), server.client);
    training.history = [{ generation: 4, algorithm: 'de' }];

    // From a driver of the ranking, which is not in the list: its ranking id is the lineage.
    controller.startedFrom({ id: 'ranking:MnOpQrStUvWx', name: 'Coruja Atenta 4', rankingId: 'MnOpQrStUvWx' });
    assert.deepEqual(controller.lineage, { id: 'ranking:MnOpQrStUvWx', name: 'Coruja Atenta 4', rankingId: 'MnOpQrStUvWx' });
    training.champion = { genome: golden, generation: 4 };
    controller.save();
    const [fromRanking] = store.list();
    assert.deepEqual(fromRanking.ancestor, { id: 'ranking:MnOpQrStUvWx', name: 'Coruja Atenta 4', rankingId: 'MnOpQrStUvWx' });
    server.replies.push(() => accepted('QrStUvWxYzAb', fromRanking.name, 1, 'fake-edit-token-0000'));
    await controller.send(fromRanking.id);
    assert.equal((server.sent.at(-1)?.body as Record<string, unknown>).ancestorId, 'MnOpQrStUvWx');

    // From a saved driver not sent yet: no ranking id to declare, so none is sent.
    controller.startedFrom({ id: 'a', name: 'Lontra Serena a' });
    training.champion = { genome: zeros(), generation: 4 };
    controller.save();
    const [fromSaved] = store.list();
    assert.deepEqual(fromSaved.ancestor, { id: 'a', name: 'Lontra Serena a' });
    // Once that driver is sent, its ranking id reaches the training's lineage and the drivers saved from it.
    server.replies.push(() => accepted('AbCdEfGhIjKl', 'Lontra Serena a', 2, 'fake-edit-token-1111'));
    await controller.send('a');
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Lontra Serena a', rankingId: 'AbCdEfGhIjKl' });
    assert.deepEqual(listed(fromSaved.id)?.ancestor, { id: 'a', name: 'Lontra Serena a', rankingId: 'AbCdEfGhIjKl' });
    server.replies.push(() => accepted('YzAbCdEfGhIj', fromSaved.name, 3, 'fake-edit-token-2222'));
    await controller.send(fromSaved.id);
    assert.equal((server.sent.at(-1)?.body as Record<string, unknown>).ancestorId, 'AbCdEfGhIjKl');

    // From a saved driver sent already: the page passes its ranking id along.
    controller.startedFrom({ id: 'a', name: 'Lontra Serena a', rankingId: 'AbCdEfGhIjKl' });
    const third = new Float32Array(genomeSize(netShape(cfg))).fill(0.25);
    training.champion = { genome: third, generation: 4 };
    controller.save();
    const [fromSent] = store.list();
    assert.deepEqual(fromSent.ancestor, { id: 'a', name: 'Lontra Serena a', rankingId: 'AbCdEfGhIjKl' });

    // From zero: no ancestor, and no ancestorId in the body, not even an empty one.
    controller.startedFresh();
    training.champion = { genome: new Float32Array(genomeSize(netShape(cfg))).fill(-0.25), generation: 4 };
    controller.save();
    const [fresh] = store.list();
    server.replies.push(() => accepted('CdEfGhIjKlMn', fresh.name, 4, 'fake-edit-token-3333'));
    await controller.send(fresh.id);
    assert.equal('ancestorId' in (server.sent.at(-1)?.body as Record<string, unknown>), false);
  });

  it('declares a sent driver as the ancestor of a training started from it, without being handed its ranking id', async () => {
    const server = rankingServer();
    const { store, training, controller, listed } = setup(stored([pilot('a')]), server.client);
    training.history = [{ generation: 4, algorithm: 'genetic' }];
    // The click comes from the row drawn before the send: no ranking entry, and the name it had then.
    const clicked = listed('a')!;
    server.replies.push(() => accepted('AbCdEfGhIjKl', 'Lontra Serena a', 1, 'fake-edit-token-0000'));
    await controller.send('a');
    store.update('a', { name: 'Lince Sereno 9' });

    controller.startedFrom({ id: clicked.id, name: clicked.name });
    // The list as it stands now has the last word on both.
    assert.deepEqual(controller.lineage, { id: 'a', name: 'Lince Sereno 9', rankingId: 'AbCdEfGhIjKl' });
    training.champion = { genome: golden, generation: 4 };
    controller.save();
    const [child] = store.list();
    assert.deepEqual(child.ancestor, { id: 'a', name: 'Lince Sereno 9', rankingId: 'AbCdEfGhIjKl' });
    server.replies.push(() => accepted('MnOpQrStUvWx', child.name, 2, 'fake-edit-token-1111'));
    await controller.send(child.id);
    assert.equal((server.sent.at(-1)?.body as Record<string, unknown>).ancestorId, 'AbCdEfGhIjKl');

    // A ranked driver is not in the list: the ranking id the page hands in stays.
    controller.startedFrom({ id: 'ranking:QrStUvWxYzAb', name: 'Coruja Atenta 4', rankingId: 'QrStUvWxYzAb' });
    assert.deepEqual(controller.lineage, { id: 'ranking:QrStUvWxYzAb', name: 'Coruja Atenta 4', rankingId: 'QrStUvWxYzAb' });
    // A saved driver not sent: no ranking id, and no empty key for one.
    controller.startedFrom({ id: child.id, name: child.name, rankingId: undefined });
    assert.deepEqual(controller.lineage, { id: child.id, name: child.name, rankingId: 'MnOpQrStUvWx' });
    controller.startedFrom({ id: 'gone', name: 'Lobo Veloz 2', rankingId: undefined });
    assert.deepEqual(controller.lineage, { id: 'gone', name: 'Lobo Veloz 2' });
  });

  it('says which drivers are being sent, and draws the section as a send starts and ends', async () => {
    const server = rankingServer();
    const { calls, controller, listed } = setup(stored([pilot('a'), pilot('b')]), server.client);
    assert.equal(controller.isSending('a'), false);

    // Refused: the section is drawn with the driver sending, then again with it back to be sent.
    let answer!: (response: Response) => void;
    server.replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    const refused = controller.send('a');
    assert.equal(controller.isSending('a'), true);
    assert.equal(controller.isSending('b'), false);
    assert.deepEqual(calls, [['render']]);
    // What the section reads as it is drawn: by then the driver is no longer sending.
    const sendingWhenDrawn: boolean[] = [];
    const push = calls.push.bind(calls);
    Object.defineProperty(calls, 'push', {
      configurable: true,
      value: (...items: Call[]) => {
        for (const item of items) if (item[0] === 'render') sendingWhenDrawn.push(controller.isSending('a'));
        return push(...items);
      },
    });
    calls.length = 0;
    answer(json(503, { error: 'busy' }));
    await refused;
    Reflect.deleteProperty(calls, 'push');
    assert.equal(controller.isSending('a'), false);
    assert.deepEqual(sendingWhenDrawn, [false]);
    assert.deepEqual(calls, [['rankingNote', { kind: 'failed', failure: 'busy' }], ['render']]);

    // Accepted: drawn at the start, then with the driver in the ranking.
    calls.length = 0;
    server.replies.push(() => accepted('AbCdEfGhIjKl', 'Lontra Serena a', 1, 'fake-edit-token-0000'));
    const sent = controller.send('a');
    assert.equal(controller.isSending('a'), true);
    await sent;
    assert.equal(controller.isSending('a'), false);
    assert.deepEqual(calls, [['render'], ['rankingNote', { kind: 'sent', name: 'Lontra Serena a', position: 1 }], ['render']]);
    assert.equal(listed('a')?.ranking?.id, 'AbCdEfGhIjKl');
  });

  it('follows a rename made while the driver was being sent', async () => {
    const server = rankingServer();
    const { store, controller, notes, listed } = setup(stored([pilot('a'), pilot('b'), pilot('c')]), server.client);

    // Renamed in the section while the send is under way: the ranking has no entry to rename yet.
    let answer!: (response: Response) => void;
    server.replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    const sending = controller.send('a');
    await settle();
    store.update('a', { name: 'Lince Sereno 9' });
    await controller.renamed('a', 'Lince Sereno 9');
    assert.equal(server.sent.length, 1);
    // The ranking took the name that was sent; once the token is in hand, the new name follows.
    server.replies.push(() => json(200, { pilot: ranked('AbCdEfGhIjKl', 'Lince Sereno 9') }));
    answer(accepted('AbCdEfGhIjKl', 'Lontra Serena a', 3, 'fake-edit-token-0000'));
    await sending;
    assert.equal(server.sent.length, 2);
    const [, patch] = server.sent;
    assert.equal(patch.method, 'PATCH');
    assert.equal(patch.url, 'http://localhost:8787/api/pilotos/AbCdEfGhIjKl');
    assert.equal(patch.headers.get('Authorization'), 'Bearer fake-edit-token-0000');
    assert.deepEqual(patch.body, { name: 'Lince Sereno 9' });
    assert.deepEqual(listed('a')?.ranking, { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9', token: 'fake-edit-token-0000' });

    // The same, with the rename refused: the note says the ranking keeps the name it was sent with.
    server.replies.push(() => new Promise<Response>((resolve) => (answer = resolve)));
    const refused = controller.send('b');
    await settle();
    store.update('b', { name: 'Lobo Veloz 2' });
    server.replies.push(() => json(503, { error: 'busy' }));
    answer(accepted('MnOpQrStUvWx', 'Lontra Serena b', 4, 'fake-edit-token-1111'));
    await refused;
    assert.deepEqual(listed('b')?.ranking, { id: 'MnOpQrStUvWx', name: 'Lontra Serena b', token: 'fake-edit-token-1111' });

    // No rename here: a name the server chose itself is the ranking's, and nothing is asked of it.
    server.replies.push(() => accepted('QrStUvWxYzAb', 'Coruja Atenta 4', 5, 'fake-edit-token-2222'));
    await controller.send('c');
    assert.equal(server.sent.length, 5);
    assert.deepEqual(listed('c')?.ranking, { id: 'QrStUvWxYzAb', name: 'Coruja Atenta 4', token: 'fake-edit-token-2222' });

    assert.deepEqual(notes(), [
      { kind: 'sent', name: 'Lontra Serena a', position: 3 },
      { kind: 'sent', name: 'Lontra Serena b', position: 4 },
      { kind: 'renamedHereOnly', name: 'Lontra Serena b' },
      { kind: 'sent', name: 'Coruja Atenta 4', position: 5 },
    ]);
  });
});
