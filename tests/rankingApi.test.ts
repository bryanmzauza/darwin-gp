import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import type { CircuitRow, OverallRow, PublicPilot, SubmissionBody, SubmitResult } from '../src/core/rankingProtocol';
import { BRAIN_VERSION } from '../src/core/version';
import { RankingClient, rankingApiBase, type RankingOutcome } from '../src/ui/rankingApi';

const BASE = 'https://api.exemplo.com.br';

/** A clock whose time moves only when the test says so; it keeps no timer of the process's own. */
class FakeClock {
  private now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; run: () => void }>();

  readonly setTimeout = ((run: () => void, ms: number) => {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, run });
    return id;
  }) as unknown as typeof setTimeout;

  readonly clearTimeout = ((id: number) => {
    this.timers.delete(id);
  }) as unknown as typeof clearTimeout;

  /** Timers set and not yet run or cleared. */
  get pending(): number {
    return this.timers.size;
  }

  /** Moves the time on by `ms`, running every timer that falls due. */
  advance(ms: number): void {
    this.now += ms;
    for (const [id, timer] of [...this.timers]) {
      if (timer.at > this.now) continue;
      this.timers.delete(id);
      timer.run();
    }
  }
}

/** What the fake fetch was asked. */
interface Sent {
  url: string;
  method: string;
  headers: Headers;
  /** The body as sent, a string or nothing. */
  body: unknown;
  signal: AbortSignal | null | undefined;
}

/** A fetch that records every request and answers it with `answer`. */
function fakeFetch(answer: (request: Sent) => Response | Promise<Response>) {
  const requests: Sent[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const request: Sent = { url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body, signal: init.signal };
    requests.push(request);
    return answer(request);
  }) as typeof fetch;
  return { fetchImpl, requests };
}

/** An answer with a JSON body, as the server writes them. */
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/** A client whose every request is answered with `answer`, on a fake clock. */
function client(answer: (request: Sent) => Response | Promise<Response>) {
  const clock = new FakeClock();
  const { fetchImpl, requests } = fakeFetch(answer);
  return { client: new RankingClient(BASE, fetchImpl, clock), requests, clock };
}

/** Lets every callback already due run: promise reactions and the body reads of a Response. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Times on the twelve circuits, in their order: completes the first, leaves the track on the rest. */
const times = (): CircuitResult[] =>
  CHECK_TRACK_IDS.map((trackId, i) =>
    i === 0 ? { trackId, completed: true, lapTime: 98.41666666672164, distance: 8637.5 } : { trackId, completed: false, lapTime: null, distance: 120 * i },
  );

const ranked = (change: Partial<PublicPilot> = {}): PublicPilot => ({
  id: 'AbCdEfGhIjKl',
  name: 'Lince Sereno 9',
  brainVersion: BRAIN_VERSION,
  algorithm: 'es',
  trackId: 'spielberg',
  generation: 26,
  submittedAt: '2026-12-10T12:00:00.000Z',
  results: times(),
  completed: 1,
  meanGap: 0.0123,
  ancestor: { id: 'MnOpQrStUvWx', name: 'Coruja Atenta 4' },
  ...change,
});

const overallRow = (change: Partial<OverallRow> = {}): OverallRow => ({
  position: 1,
  id: 'AbCdEfGhIjKl',
  name: 'Lince Sereno 9',
  completed: 12,
  meanGap: 0.0123,
  algorithm: 'es',
  trackId: 'spielberg',
  generation: 26,
  ...change,
});

const circuitRow = (change: Partial<CircuitRow> = {}): CircuitRow => ({
  position: 1,
  id: 'AbCdEfGhIjKl',
  name: 'Lince Sereno 9',
  lapTime: 68.25,
  algorithm: 'de',
  trackId: 'interlagos',
  generation: 40,
  ancestor: { id: 'MnOpQrStUvWx', name: 'Coruja Atenta 4' },
  ...change,
});

/** What a page sends: the fields of the contract. */
const submission = (change: Partial<SubmissionBody> = {}): SubmissionBody => ({
  genome: 'AAAAAA==',
  brainVersion: BRAIN_VERSION,
  algorithm: 'genetic',
  trackId: 'interlagos',
  generation: 12,
  name: 'Lontra Serena 3',
  ...change,
});

/** Every method of the client, each called once with plain arguments. */
const everyCall = (ranking: RankingClient): Record<string, () => Promise<RankingOutcome<unknown>>> => ({
  health: () => ranking.health(),
  overall: () => ranking.overall(20),
  circuit: () => ranking.circuit('interlagos', 20),
  pilot: () => ranking.pilot('AbCdEfGhIjKl'),
  submit: () => ranking.submit(submission()),
  rename: () => ranking.rename('AbCdEfGhIjKl', 'Lobo Veloz 2', 'fake-edit-token-0000'),
});

const UNAVAILABLE = { ok: false, failure: 'unavailable' };

describe('ranking client', () => {
  it("finds the server's address", () => {
    assert.equal(rankingApiBase({ DEV: true }), 'http://localhost:8787');
    assert.equal(rankingApiBase({ DEV: true, VITE_RANKING_API: '' }), 'http://localhost:8787');
    assert.equal(rankingApiBase({ VITE_RANKING_API: 'https://api.exemplo.com.br/' }), 'https://api.exemplo.com.br');
    assert.equal(rankingApiBase({ VITE_RANKING_API: 'http://203.0.113.7:8787' }), 'http://203.0.113.7:8787');
    // Under a path, the API's own paths go after it.
    assert.equal(rankingApiBase({ DEV: false, VITE_RANKING_API: 'https://exemplo.com.br/ranking/' }), 'https://exemplo.com.br/ranking');
    // A set address wins over the dev default.
    assert.equal(rankingApiBase({ DEV: true, VITE_RANKING_API: 'https://api.exemplo.com.br' }), 'https://api.exemplo.com.br');
    for (const env of [{}, { VITE_RANKING_API: '' }, { VITE_RANKING_API: 'ftp://x' }, { VITE_RANKING_API: 'api.exemplo.com.br' }, { DEV: false }, undefined]) {
      assert.equal(rankingApiBase(env), null, JSON.stringify(env));
    }
    // An address that is set but wrong is not quietly swapped for this machine's.
    assert.equal(rankingApiBase({ DEV: true, VITE_RANKING_API: 'ftp://x' }), null);
  });

  it('never rejects: refused, 500, not JSON, wrong shape, timeout', async () => {
    const answers: Record<string, (request: Sent) => Response | Promise<Response>> = {
      refused: () => Promise.reject(new TypeError('Failed to fetch')),
      thrown: () => {
        throw new TypeError('Failed to fetch');
      },
      'server error': () => json(500, { error: 'internal' }),
      'proxy page': () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
      'not JSON': () => new Response('<!doctype html><title>Ranking</title>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
      empty: () => new Response('', { status: 200 }),
      'wrong shape': () => json(200, { rows: 'x' }),
      'an array': () => json(200, []),
      'a body that breaks': () => new Response(new ReadableStream({ pull: (controller) => controller.error(new TypeError('network')) }), { status: 200 }),
    };
    for (const [label, answer] of Object.entries(answers)) {
      const { client: ranking } = client(answer);
      for (const [method, call] of Object.entries(everyCall(ranking))) {
        assert.deepEqual(await call(), UNAVAILABLE, `${label}: ${method}`);
      }
    }

    // Answers of the right status whose fields are off, one field at a time.
    const shapes: Array<[string, (ranking: RankingClient) => Promise<RankingOutcome<unknown>>, unknown]> = [
      ['health not ok', (r) => r.health(), { ok: false, brainVersion: BRAIN_VERSION }],
      ['health with no version', (r) => r.health(), { ok: true }],
      ['row with a text position', (r) => r.overall(20), { brainVersion: BRAIN_VERSION, rows: [overallRow({ position: '1' as unknown as number })] }],
      ['row with no name', (r) => r.overall(20), { brainVersion: BRAIN_VERSION, rows: [{ ...overallRow(), name: undefined }] }],
      ['row of an unknown algorithm', (r) => r.overall(20), { brainVersion: BRAIN_VERSION, rows: [overallRow({ algorithm: 'neat' as never })] }],
      ['row with a broken ancestor', (r) => r.overall(20), { brainVersion: BRAIN_VERSION, rows: [overallRow(), { ...overallRow({ position: 2 }), ancestor: { id: 'x' } }] }],
      ['rows with no version', (r) => r.overall(20), { rows: [overallRow()] }],
      ['circuit row with no lap', (r) => r.circuit('interlagos', 20), { brainVersion: BRAIN_VERSION, trackId: 'interlagos', rows: [circuitRow({ lapTime: null as unknown as number })] }],
      ['another circuit', (r) => r.circuit('interlagos', 20), { brainVersion: BRAIN_VERSION, trackId: 'monza', rows: [circuitRow()] }],
      ['driver with no genome', (r) => r.pilot('AbCdEfGhIjKl'), { pilot: ranked() }],
      ['driver with a broken time', (r) => r.pilot('AbCdEfGhIjKl'), { pilot: { ...ranked({ results: [{ ...times()[0], lapTime: null }] }), genome: 'AAAA' } }],
      ['driver not wrapped', (r) => r.pilot('AbCdEfGhIjKl'), { ...ranked(), genome: 'AAAA' }],
      ['send with a text duplicate', (r) => r.submit(submission()), { pilot: ranked(), position: 1, duplicate: 'no', editToken: 'fake-edit-token-0000' }],
      ['send with no token', (r) => r.submit(submission()), { pilot: ranked(), position: 1, duplicate: false, editToken: null }],
      ['copy with a token', (r) => r.submit(submission()), { pilot: ranked(), position: 1, duplicate: true, editToken: 'fake-edit-token-0000' }],
      ['send at place 0', (r) => r.submit(submission()), { pilot: ranked(), position: 0, duplicate: false, editToken: 'fake-edit-token-0000' }],
      ['rename not wrapped', (r) => r.rename('AbCdEfGhIjKl', 'Lobo Veloz 2', 'fake-edit-token-0000'), ranked()],
    ];
    for (const [label, call, body] of shapes) {
      const { client: ranking } = client(() => json(200, body));
      assert.deepEqual(await call(ranking), UNAVAILABLE, label);
    }

    // A server that never answers: reads and renames give up at 8 s, a send waits 30 s for the races.
    const limits: Array<[string, (ranking: RankingClient) => Promise<RankingOutcome<unknown>>, number]> = [
      ['overall', (r) => r.overall(20), 8000],
      ['health', (r) => r.health(), 8000],
      ['rename', (r) => r.rename('AbCdEfGhIjKl', 'Lobo Veloz 2', 'fake-edit-token-0000'), 8000],
      ['submit', (r) => r.submit(submission()), 30000],
    ];
    for (const [label, call, limit] of limits) {
      const { client: ranking, requests, clock } = client(() => new Promise<Response>(() => {}));
      let outcome: RankingOutcome<unknown> | undefined;
      const done = call(ranking).then((value) => (outcome = value));
      await settle();
      clock.advance(limit - 1);
      await settle();
      assert.equal(outcome, undefined, `${label}: still waiting at ${limit - 1} ms`);
      clock.advance(1);
      await settle();
      assert.deepEqual(outcome, UNAVAILABLE, `${label}: given up at ${limit} ms`);
      await done;
      // The request itself is called off, not only left behind.
      assert.equal(requests[0].signal?.aborted, true, label);
      assert.equal(clock.pending, 0, label);
    }

    // An answer in time leaves no timer behind.
    const { client: quick, clock } = client(() => json(200, { brainVersion: BRAIN_VERSION, rows: [] }));
    assert.deepEqual(await quick.overall(20), { ok: true, value: [] });
    assert.equal(clock.pending, 0);
  });

  it("maps the server's answers to failures", async () => {
    const table: Array<[number, unknown, string]> = [
      [409, { error: 'old-version' }, 'old-version'],
      [429, { error: 'rate-limited' }, 'rate-limited'],
      [503, { error: 'busy' }, 'busy'],
      [404, { error: 'not-found' }, 'not-found'],
      [403, { error: 'forbidden' }, 'forbidden'],
      [422, { error: 'bad-genome' }, 'refused'],
      [422, { error: 'bad-field' }, 'refused'],
      [422, { error: 'bad-name' }, 'refused'],
      [413, { error: 'too-large' }, 'refused'],
      // The rest says nothing the visitor could act on.
      [400, { error: 'bad-json' }, 'unavailable'],
      [405, { error: 'bad-method' }, 'unavailable'],
      [500, { error: 'internal' }, 'unavailable'],
      // A proxy answers 503 while the server is down: that is no queue to wait for.
      [503, '<html>Service Unavailable</html>', 'unavailable'],
    ];
    for (const [status, body, failure] of table) {
      const answer = () =>
        typeof body === 'string' ? new Response(body, { status, headers: { 'Content-Type': 'text/html' } }) : json(status, body);
      const { client: ranking } = client(answer);
      for (const [method, call] of Object.entries(everyCall(ranking))) {
        assert.deepEqual(await call(), { ok: false, failure }, `${status} ${JSON.stringify(body)}: ${method}`);
      }
    }

    // A server of another simulator: its rankings are not this page's, whatever their rows.
    const other = '1';
    const versions: Array<[string, (ranking: RankingClient) => Promise<RankingOutcome<unknown>>, unknown]> = [
      ['health', (r) => r.health(), { ok: true, brainVersion: other }],
      ['overall', (r) => r.overall(20), { brainVersion: other, rows: [overallRow()] }],
      ['overall of another shape', (r) => r.overall(20), { brainVersion: other, rows: 'x' }],
      ['circuit', (r) => r.circuit('interlagos', 20), { brainVersion: other, trackId: 'interlagos', rows: [circuitRow()] }],
    ];
    for (const [label, call, body] of versions) {
      const { client: ranking } = client(() => json(200, body));
      assert.deepEqual(await call(ranking), { ok: false, failure: 'old-version' }, label);
    }
  });

  it("reads each of the server's answers, field by field", async () => {
    const answers = (body: unknown, status = 200) => client(() => json(status, body)).client;

    assert.deepEqual(await answers({ ok: true, brainVersion: BRAIN_VERSION }).health(), { ok: true, value: { ok: true, brainVersion: BRAIN_VERSION } });

    // Fields the contract does not name are left out.
    const rows = [overallRow(), { ...overallRow({ position: 2, id: 'MnOpQrStUvWx', completed: 0, meanGap: null, ancestor: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9' } }), genome: 'AAAA' }];
    assert.deepEqual(await answers({ brainVersion: BRAIN_VERSION, rows }).overall(20), {
      ok: true,
      value: [overallRow(), overallRow({ position: 2, id: 'MnOpQrStUvWx', completed: 0, meanGap: null, ancestor: { id: 'AbCdEfGhIjKl', name: 'Lince Sereno 9' } })],
    });
    assert.deepEqual(await answers({ brainVersion: BRAIN_VERSION, trackId: 'interlagos', rows: [circuitRow()] }).circuit('interlagos', 20), {
      ok: true,
      value: [circuitRow()],
    });

    const driver = { ...ranked(), genome: 'AAAA', tokenHash: 'not for the page', hash: 'nor this' };
    assert.deepEqual(await answers({ pilot: driver }).pilot('AbCdEfGhIjKl'), { ok: true, value: { ...ranked(), genome: 'AAAA' } });
    // A driver of another simulator still reads: the page decides it cannot race it.
    const older = { ...ranked({ brainVersion: '1', meanGap: null }), genome: 'AAAA' };
    assert.deepEqual(await answers({ pilot: older }).pilot('AbCdEfGhIjKl'), { ok: true, value: older });

    const accepted: SubmitResult = { pilot: ranked(), position: 3, duplicate: false, editToken: 'fake-edit-token-0000' };
    assert.deepEqual(await answers(accepted, 201).submit(submission()), { ok: true, value: accepted });
    // A copy of a brain ranked already: its first sender's driver, with no token and maybe no place.
    const first = ranked();
    delete first.ancestor;
    const copy: SubmitResult = { pilot: first, position: null, duplicate: true, editToken: null };
    assert.deepEqual(await answers(copy, 200).submit(submission()), { ok: true, value: copy });

    assert.deepEqual(await answers({ pilot: ranked({ name: 'Lobo Veloz 2' }) }).rename('AbCdEfGhIjKl', 'Lobo Veloz 2', 'fake-edit-token-0000'), {
      ok: true,
      value: ranked({ name: 'Lobo Veloz 2' }),
    });
  });

  it('sends what the server needs and nothing it would not trust', async () => {
    const accepted: SubmitResult = { pilot: ranked(), position: 3, duplicate: false, editToken: 'fake-edit-token-0000' };
    const { client: ranking, requests } = client((request) => {
      if (request.method === 'POST') return json(201, accepted);
      if (request.method === 'PATCH') return json(200, { pilot: ranked({ name: 'Lobo Veloz 2' }) });
      if (request.url.includes('/api/ranking/geral')) return json(200, { brainVersion: BRAIN_VERSION, rows: [] });
      if (request.url.includes('/api/ranking/')) return json(200, { brainVersion: BRAIN_VERSION, trackId: 'interlagos', rows: [] });
      if (request.url.endsWith('/api/saude')) return json(200, { ok: true, brainVersion: BRAIN_VERSION });
      return json(200, { pilot: { ...ranked(), genome: 'AAAA' } });
    });

    // A saved driver carries its checked times, its ranking entry and more: none of that goes out.
    const saved = {
      ...submission({ ancestorId: 'MnOpQrStUvWx' }),
      id: 'local-1',
      savedAt: '2026-12-10T12:00:00.000Z',
      results: times(),
      ranking: { id: 'x', name: 'y', token: 'fake-edit-token-0000' },
    } as SubmissionBody;
    assert.equal((await ranking.submit(saved)).ok, true);
    // No name and no ancestor: the fields are left out, never sent as null, which the server refuses.
    assert.equal((await ranking.submit(submission({ name: undefined, ancestorId: undefined }))).ok, true);
    assert.equal((await ranking.submit({ ...submission(), name: null, ancestorId: null } as unknown as SubmissionBody)).ok, true);
    const [full, bare, nulls] = requests;
    for (const request of [full, bare, nulls]) {
      assert.equal(request.url, `${BASE}/api/pilotos`);
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.get('Content-Type'), 'application/json');
      assert.equal(request.headers.get('Authorization'), null);
      assert.equal(typeof request.body, 'string');
    }
    assert.deepEqual(JSON.parse(full.body as string), {
      genome: 'AAAAAA==',
      brainVersion: BRAIN_VERSION,
      algorithm: 'genetic',
      trackId: 'interlagos',
      generation: 12,
      name: 'Lontra Serena 3',
      ancestorId: 'MnOpQrStUvWx',
    });
    const plain = { genome: 'AAAAAA==', brainVersion: BRAIN_VERSION, algorithm: 'genetic', trackId: 'interlagos', generation: 12 };
    assert.deepEqual(JSON.parse(bare.body as string), plain);
    assert.deepEqual(JSON.parse(nulls.body as string), plain);

    // The edit token goes in its header, the new name alone in the body.
    requests.length = 0;
    await ranking.rename('AbCdEfGhIjKl', 'Lobo Veloz 2', 'fake-edit-token-0000');
    const [rename] = requests;
    assert.equal(rename.url, `${BASE}/api/pilotos/AbCdEfGhIjKl`);
    assert.equal(rename.method, 'PATCH');
    assert.equal(rename.headers.get('Authorization'), 'Bearer fake-edit-token-0000');
    assert.equal(rename.headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(rename.body as string), { name: 'Lobo Veloz 2' });

    // Reads carry no body and no header of their own: a plain GET, which needs no preflight.
    requests.length = 0;
    await ranking.health();
    await ranking.overall(20);
    await ranking.circuit('interlagos', 20);
    await ranking.pilot('AbCdEfGhIjKl');
    assert.deepEqual(
      requests.map((request) => request.url),
      [`${BASE}/api/saude`, `${BASE}/api/ranking/geral?limite=20`, `${BASE}/api/ranking/interlagos?limite=20`, `${BASE}/api/pilotos/AbCdEfGhIjKl`],
    );
    for (const request of requests) {
      assert.equal(request.method, 'GET');
      assert.equal(request.body, undefined);
      assert.deepEqual([...request.headers.keys()], []);
    }
  });
});
