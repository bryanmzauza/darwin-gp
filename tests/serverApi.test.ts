import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import type { GoldenFixture } from '../scripts/goldenRun';
import { createApi, type ApiRequest, type ApiResponse } from '../server/api';
import { CheckQueue, inProcessRun, type CheckRun } from '../server/checker';
import type { ServerConfig } from '../server/config';
import { clientIp, createHttpServer } from '../server/main';
import { limitKey, RateLimiter } from '../server/rateLimit';
import { PilotRecords } from '../server/store';
import { parseSubmission } from '../server/submission';
import { championFor } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluatePilot, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { validateName } from '../src/core/names';
import { genomeSize } from '../src/core/network';
import { MAX_BODY_BYTES, type CircuitRow, type OverallRow, type PublicPilot, type SubmitResult } from '../src/core/rankingProtocol';
import { createRng } from '../src/core/rng';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';

const cfg = defaultConfig;
const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const golden = decodeGenome(fixture.genome, genomeSize(netShape(cfg)))!;
/** What the server must answer for the golden driver: its own race, in this thread. */
const goldenResults = evaluatePilot(golden, cfg);

/** The golden genome with one weight moved by `change`. */
function goldenMoved(index: number, change: number): string {
  const genome = golden.slice();
  genome[index] += change;
  return encodeGenome(genome);
}

/** The golden genome with one weight set to `value`, which may be one no genome may hold. */
function goldenSet(index: number, value: number): string {
  const genome = golden.slice();
  genome[index] = value;
  return encodeGenome(genome);
}

/** An obviously fake administrator token. */
const ADMIN = 'fake-admin-token-for-tests-only';
const SITE = 'https://exemplo.com.br';
const START = Date.parse('2026-12-10T12:00:00.000Z');

/** A submission's body, as the page sends it. */
const sendBody = (genome = fixture.genome, changes: Record<string, unknown> = {}) => ({
  genome,
  brainVersion: BRAIN_VERSION,
  algorithm: 'es',
  trackId: 'spielberg',
  generation: 26,
  ...changes,
});

/** Results for a run that does not race: every circuit, none completed. */
const noLaps = (): CircuitResult[] => CHECK_TRACK_IDS.map((trackId) => ({ trackId, completed: false, lapTime: null, distance: 0 }));
const quickRun: CheckRun = async () => noLaps();

/** Resolves once every promise callback already queued has run: all a request does before it waits on a race. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

interface Ask {
  /** Sent as it is when text, as JSON otherwise. */
  body?: unknown;
  headers?: Record<string, string>;
  ip?: string;
  /** Whether the sender has gone, as server/main.ts tells it; left out, it never has. */
  gone?: () => boolean;
}

/**
 * An API over a data folder of its own, removed when the test ends, with a clock the test moves.
 * By default it races in this thread, as the brief sets it up; a test that must hold or count the
 * races gives its own run or queue.
 */
function server(t: TestContext, options: { config?: Partial<ServerConfig>; run?: CheckRun; queue?: CheckQueue; random?: (bytes: number) => Buffer } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'darwin-gp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const records = PilotRecords.load(dir);
  const config: ServerConfig = {
    port: 0,
    dataDir: dir,
    allowedOrigins: [SITE],
    adminToken: ADMIN,
    trustProxy: false,
    workers: 2,
    queueLimit: 16,
    host: null,
    ...options.config,
  };
  const queue = options.queue ?? new CheckQueue(options.run ?? inProcessRun(cfg), 2, 16);
  const clock = { ms: START };
  const api = createApi({ records, queue, config, now: () => new Date(clock.ms), random: options.random ?? randomBytes, nameRng: createRng(1) });
  const ask = (method: string, target: string, { body, headers = {}, ip = '203.0.113.1', gone }: Ask = {}): Promise<ApiResponse> => {
    const url = new URL(target, 'http://localhost');
    return api({
      method,
      path: url.pathname,
      query: url.searchParams,
      headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])),
      body: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body),
      ip,
      gone,
    });
  };
  /** Sends a driver and wants it taken. */
  const submit = async (body: unknown, ip?: string): Promise<SubmitResult> => {
    const response = await ask('POST', '/api/pilotos', { body, ip });
    assert.equal(response.status, 201, response.body);
    return JSON.parse(response.body);
  };
  return { records, config, clock, api, ask, submit };
}

const read = <T>(response: ApiResponse): T => JSON.parse(response.body);
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** What anyone may see of a driver: nothing the server keeps to itself. */
const PUBLIC_KEYS = ['algorithm', 'brainVersion', 'completed', 'generation', 'id', 'meanGap', 'name', 'results', 'submittedAt', 'trackId'];

describe('ranking API', () => {
  it('takes a driver, times it itself and ranks it', async (t) => {
    const { ask, records } = server(t);
    const response = await ask('POST', '/api/pilotos', { body: sendBody() });
    assert.equal(response.status, 201);
    assert.equal(response.headers['Content-Type'], 'application/json; charset=utf-8');
    assert.equal(response.headers['Cache-Control'], 'no-store');
    const sent = read<SubmitResult>(response);
    assert.match(sent.editToken!, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(sent.duplicate, false);
    assert.equal(sent.position, 1);
    // Its own race, bit for bit.
    assert.deepStrictEqual(sent.pilot.results, goldenResults);
    sent.pilot.results.forEach((result, i) => assert.ok(Object.is(result.lapTime, goldenResults[i].lapTime), result.trackId));
    assert.deepEqual(
      goldenResults.filter((result) => result.completed).map((result) => result.trackId),
      ['spielberg'],
    );
    assert.equal(sent.pilot.completed, 1);
    assert.match(sent.pilot.id, /^[A-Za-z0-9_-]{12}$/);
    assert.equal(validateName(sent.pilot.name), sent.pilot.name);
    assert.equal(sent.pilot.submittedAt, '2026-12-10T12:00:00.000Z');
    assert.deepEqual(Object.keys(sent.pilot).sort(), PUBLIC_KEYS);

    // Kept with the hash of its token, never the token.
    const stored = records.byId(sent.pilot.id)!;
    assert.equal(stored.tokenHash, sha256(sent.editToken!));
    assert.equal(stored.genome, fixture.genome);
    assert.equal(records.list().length, 1);

    const overall = read<{ brainVersion: string; rows: OverallRow[] }>(await ask('GET', '/api/ranking/geral'));
    assert.equal(overall.brainVersion, BRAIN_VERSION);
    assert.deepEqual(
      overall.rows.map((row) => [row.position, row.id, row.completed]),
      [[1, sent.pilot.id, 1]],
    );
    const spielberg = read<{ brainVersion: string; trackId: string; rows: CircuitRow[] }>(await ask('GET', '/api/ranking/spielberg?limite=20'));
    assert.equal(spielberg.trackId, 'spielberg');
    assert.equal(spielberg.brainVersion, BRAIN_VERSION);
    assert.deepEqual(
      spielberg.rows.map((row) => [row.position, row.id, row.lapTime]),
      [[1, sent.pilot.id, goldenResults.find((result) => result.trackId === 'spielberg')!.lapTime]],
    );
    const monza = read<{ rows: CircuitRow[] }>(await ask('GET', '/api/ranking/monza'));
    assert.deepEqual(monza.rows, []);

    // The driver itself, with its genome, to watch it.
    const { pilot } = read<{ pilot: PublicPilot & { genome: string } }>(await ask('GET', `/api/pilotos/${sent.pilot.id}`));
    const { genome, ...rest } = pilot;
    assert.equal(genome, fixture.genome);
    assert.deepEqual(rest, sent.pilot);

    assert.deepEqual(read(await ask('GET', '/api/saude')), { ok: true, brainVersion: BRAIN_VERSION });
  });

  it('never takes the time a browser sends', async (t) => {
    const { submit } = server(t);
    const invented = CHECK_TRACK_IDS.map((trackId) => ({ trackId, completed: true, lapTime: 1, distance: 99999 }));
    const sent = await submit(sendBody(fixture.genome, { results: invented, completed: 12, meanGap: -0.99, lapTime: 1 }));
    assert.deepStrictEqual(sent.pilot.results, goldenResults);
    assert.equal(sent.pilot.completed, 1);
  });

  it('answers a second copy sent while the first is checked with the first', async (t) => {
    const raced: string[] = [];
    const inThread = inProcessRun(cfg);
    const { ask, records } = server(t, {
      run: (genome) => {
        raced.push(genome);
        return inThread(genome);
      },
    });
    const answers = await Promise.all([
      ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.1' }),
      ask('POST', '/api/pilotos', { body: sendBody(fixture.genome, { name: 'Outro Nome' }), ip: '203.0.113.2' }),
    ]);
    assert.deepEqual(
      answers.map((answer) => answer.status),
      [201, 200],
    );
    const [first, second] = answers.map((answer) => read<SubmitResult>(answer));
    assert.equal(first.duplicate, false);
    assert.match(first.editToken!, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(second.duplicate, true);
    assert.equal(second.editToken, null);
    assert.deepEqual(second.pilot, first.pilot);
    assert.equal(second.position, 1);
    // Raced once: the second waited for the first rather than racing again.
    assert.equal(raced.length, 1);
    assert.equal(records.list().length, 1);

    // Sent again later, it is the stored one.
    const again = await ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.3' });
    assert.equal(again.status, 200);
    assert.deepEqual(read(again), { ...first, duplicate: true, editToken: null });
    assert.equal(raced.length, 1);
    assert.equal(records.list().length, 1);
  });

  it('marks the declared ancestor, or the nearest copy', async (t) => {
    const { submit } = server(t);
    const first = await submit(sendBody());
    const ancestor = { id: first.pilot.id, name: first.pilot.name };

    // Declared, it wins, however unlike the two brains are.
    const declared = await submit(sendBody(championFor('interlagos')!.genome, { ancestorId: first.pilot.id }));
    assert.deepEqual(declared.pilot.ancestor, ancestor);

    const near = await submit(sendBody(goldenMoved(0, 0.5)));
    assert.deepEqual(near.pilot.ancestor, ancestor);

    // A declared ancestor that is not stored falls back to the nearest copy.
    const unknown = await submit(sendBody(goldenMoved(1, 0.5), { ancestorId: 'zzzzzzzzzzzz' }));
    assert.deepEqual(unknown.pilot.ancestor, ancestor);

    const monza = await submit(sendBody(championFor('monza')!.genome));
    assert.equal('ancestor' in monza.pilot, false);
  });

  it('renames with the edit token or the admin token only', async (t) => {
    const { ask, submit } = server(t);
    const sent = await submit(sendBody());
    const path = `/api/pilotos/${sent.pilot.id}`;
    const rename = (name: unknown, headers: Record<string, string> = {}) => ask('PATCH', path, { body: { name }, headers });

    const renamed = await rename('Lince Sereno 9', bearer(sent.editToken!));
    assert.equal(renamed.status, 200);
    assert.equal(read<{ pilot: PublicPilot }>(renamed).pilot.name, 'Lince Sereno 9');
    assert.deepEqual(Object.keys(read<{ pilot: PublicPilot }>(renamed).pilot).sort(), PUBLIC_KEYS);
    assert.equal(read<{ rows: OverallRow[] }>(await ask('GET', '/api/ranking/geral')).rows[0].name, 'Lince Sereno 9');

    const wrong = await rename('Garça Veloz 2', bearer('x'.repeat(22)));
    assert.equal(wrong.status, 403);
    assert.deepEqual(read(wrong), { error: 'forbidden' });
    assert.equal((await rename('Garça Veloz 2')).status, 403);
    assert.equal(read<{ pilot: PublicPilot }>(await ask('GET', path)).pilot.name, 'Lince Sereno 9');

    const byAdmin = await rename('Garça Veloz 2', bearer(ADMIN));
    assert.equal(byAdmin.status, 200);
    assert.equal(read<{ pilot: PublicPilot }>(byAdmin).pilot.name, 'Garça Veloz 2');

    for (const name of ['<b>x</b>', 'porra']) {
      const refused = await rename(name, bearer(sent.editToken!));
      assert.equal(refused.status, 422, name);
      assert.deepEqual(read(refused), { error: 'bad-name' }, name);
    }
    // The name is kept as the rules tidy it.
    assert.equal(read<{ pilot: PublicPilot }>(await rename('  Onça   Veloz  ', bearer(sent.editToken!))).pilot.name, 'Onça Veloz');
  });

  it('deletes for the admin only', async (t) => {
    const { ask, submit, records } = server(t);
    const sent = await submit(sendBody());
    const path = `/api/pilotos/${sent.pilot.id}`;
    assert.equal((await ask('DELETE', path)).status, 403);
    assert.equal((await ask('DELETE', path, { headers: bearer(sent.editToken!) })).status, 403);
    assert.equal(records.list().length, 1);

    const removed = await ask('DELETE', path, { headers: bearer(ADMIN) });
    assert.equal(removed.status, 204);
    assert.equal(removed.body, '');
    assert.equal(records.list().length, 0);
    assert.equal((await ask('GET', path)).status, 404);
    assert.deepEqual(read<{ rows: OverallRow[] }>(await ask('GET', '/api/ranking/geral')).rows, []);
    assert.equal((await ask('DELETE', path, { headers: bearer(ADMIN) })).status, 404);

    // With no ADMIN_TOKEN set, nobody is the administrator.
    const unguarded = server(t, { config: { adminToken: null }, run: quickRun });
    const other = await unguarded.submit(sendBody());
    for (const token of ['null', '', ADMIN]) {
      const response = await unguarded.ask('DELETE', `/api/pilotos/${other.pilot.id}`, { headers: bearer(token) });
      assert.equal(response.status, 403, token);
    }
    assert.equal(unguarded.records.list().length, 1);
  });

  it('refuses a driver of another simulator', async (t) => {
    const raced: string[] = [];
    const inThread = inProcessRun(cfg);
    const { ask, records } = server(t, {
      run: (genome) => {
        raced.push(genome);
        return inThread(genome);
      },
    });
    const old = await ask('POST', '/api/pilotos', { body: sendBody(fixture.genome, { brainVersion: '1' }) });
    assert.equal(old.status, 409);
    assert.deepEqual(read(old), { error: 'old-version' });
    assert.equal(records.list().length, 0);
    assert.equal(raced.length, 0);

    // A stored driver of another simulator is kept, never ranked, and never answers for a brain sent now.
    const parsed = parseSubmission(JSON.stringify(sendBody()), cfg);
    assert.ok(!('error' in parsed));
    const kept = records.add({
      id: 'oldversion01',
      name: 'Lobo Veloz 3',
      brainVersion: '1',
      algorithm: 'es',
      trackId: 'spielberg',
      generation: 26,
      results: [{ trackId: 'spielberg', completed: true, lapTime: 50, distance: 9000 }],
      genome: fixture.genome,
      hash: parsed.hash,
      submittedAt: '2026-01-01T00:00:00.000Z',
      tokenHash: 'f'.repeat(64),
    });
    assert.deepEqual(read<{ rows: OverallRow[] }>(await ask('GET', '/api/ranking/geral')).rows, []);
    assert.deepEqual(read<{ rows: CircuitRow[] }>(await ask('GET', '/api/ranking/spielberg')).rows, []);
    // Still there for whoever holds its id: the page checks the version itself.
    assert.equal(read<{ pilot: PublicPilot }>(await ask('GET', `/api/pilotos/${kept.id}`)).pilot.brainVersion, '1');

    const now = await ask('POST', '/api/pilotos', { body: sendBody() });
    assert.equal(now.status, 201);
    const sent = read<SubmitResult>(now);
    assert.equal(sent.duplicate, false);
    assert.notEqual(sent.pilot.id, kept.id);
    assert.equal(sent.position, 1);
    assert.equal(raced.length, 1);
  });

  it('limits sends per hour and reads per minute, per address', async (t) => {
    const { ask, clock } = server(t, { run: quickRun });
    const A = '203.0.113.10';
    // Every send counts, taken or refused.
    for (let i = 0; i < 10; i++) assert.equal((await ask('POST', '/api/pilotos', { body: '{', ip: A })).status, 400, `send ${i + 1}`);
    const limited = await ask('POST', '/api/pilotos', { body: sendBody(), ip: A });
    assert.equal(limited.status, 429);
    assert.deepEqual(read(limited), { error: 'rate-limited' });
    assert.equal(limited.headers['Retry-After'], '3600');
    // Reads are counted apart.
    assert.equal((await ask('GET', '/api/saude', { ip: A })).status, 200);
    // Another address sends.
    assert.equal((await ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.11' })).status, 201);

    clock.ms += 30 * 60_000;
    assert.equal((await ask('POST', '/api/pilotos', { body: '{', ip: A })).headers['Retry-After'], '1800');
    clock.ms += 30 * 60_000;
    assert.equal((await ask('POST', '/api/pilotos', { body: '{', ip: A })).status, 400);

    const B = '203.0.113.12';
    for (let i = 0; i < 120; i++) assert.equal((await ask('GET', '/api/ranking/geral', { ip: B })).status, 200, `read ${i + 1}`);
    const tooMany = await ask('GET', '/api/saude', { ip: B });
    assert.equal(tooMany.status, 429);
    assert.equal(tooMany.headers['Retry-After'], '60');
    // A preflight never counts, and is never refused for the count.
    assert.equal((await ask('OPTIONS', '/api/pilotos', { ip: B, headers: { Origin: SITE } })).status, 204);
    clock.ms += 60_000;
    assert.equal((await ask('GET', '/api/saude', { ip: B })).status, 200);
  });

  it('counts an IPv6 address by its /64 in the limits', async (t) => {
    const { ask } = server(t, { run: quickRun });
    // One connection holds a /64 and may take a new address from it for every request.
    for (let i = 1; i <= 10; i++) {
      const response = await ask('POST', '/api/pilotos', { body: {}, ip: `2001:db8:1:2::${i.toString(16)}` });
      assert.equal(response.status, 422, `send ${i}`);
    }
    const limited = await ask('POST', '/api/pilotos', { body: {}, ip: '2001:db8:1:2::b' });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['Retry-After'], '3600');
    // The next /64 is another connection.
    assert.equal((await ask('POST', '/api/pilotos', { body: {}, ip: '2001:db8:1:3::1' })).status, 422);
  });

  it('gives renames and deletes a budget of their own, 30 an hour per address', async (t) => {
    const { ask, submit, clock } = server(t, { run: quickRun });
    const sent = await submit(sendBody(), '203.0.113.30');
    const path = `/api/pilotos/${sent.pilot.id}`;
    const owner = bearer(sent.editToken!);
    const names = ['Lince Sereno', 'Garça Veloz'];
    const A = '203.0.113.31';
    // Every one counts, taken or refused.
    for (let i = 0; i < 28; i++) assert.equal((await ask('PATCH', path, { body: { name: names[i % 2] }, headers: owner, ip: A })).status, 200, `rename ${i + 1}`);
    for (let i = 0; i < 2; i++) assert.equal((await ask('DELETE', path, { headers: owner, ip: A })).status, 403, `delete ${i + 1}`);
    const limited = await ask('PATCH', path, { body: { name: 'Onça Veloz' }, headers: owner, ip: A });
    assert.equal(limited.status, 429);
    assert.deepEqual(read(limited), { error: 'rate-limited' });
    assert.equal(limited.headers['Retry-After'], '3600');
    assert.equal((await ask('DELETE', path, { headers: owner, ip: A })).status, 429);
    // Reads are counted apart, and the renames took none of them.
    for (let i = 0; i < 120; i++) assert.equal((await ask('GET', '/api/ranking/geral', { ip: A })).status, 200, `read ${i + 1}`);
    // Another address renames.
    assert.equal((await ask('PATCH', path, { body: { name: 'Onça Veloz' }, headers: owner, ip: '203.0.113.32' })).status, 200);

    clock.ms += 60 * 60_000;
    assert.equal((await ask('PATCH', path, { body: { name: 'Lince Sereno' }, headers: owner, ip: A })).status, 200);
  });

  it('never holds the administrator to that budget', async (t) => {
    const { ask, submit, records } = server(t, { run: quickRun });
    const sent = await submit(sendBody(), '203.0.113.33');
    const path = `/api/pilotos/${sent.pilot.id}`;
    const owner = bearer(sent.editToken!);
    const names = ['Lince Sereno', 'Garça Veloz'];
    // The administrator's renames take nothing from the address's budget.
    const D = '203.0.113.34';
    for (let i = 0; i < 35; i++) assert.equal((await ask('PATCH', path, { body: { name: names[i % 2] }, headers: bearer(ADMIN), ip: D })).status, 200, `admin rename ${i + 1}`);
    assert.equal((await ask('PATCH', path, { body: { name: 'Onça Veloz' }, headers: owner, ip: D })).status, 200);

    // Moderation during a flood: an address past its 30 still renames and deletes with the admin token.
    const C = '203.0.113.35';
    for (let i = 0; i < 30; i++) assert.equal((await ask('PATCH', path, { body: { name: names[i % 2] }, headers: owner, ip: C })).status, 200, `rename ${i + 1}`);
    assert.equal((await ask('PATCH', path, { body: { name: 'Onça Veloz' }, headers: owner, ip: C })).status, 429);
    assert.equal((await ask('PATCH', path, { body: { name: 'Onça Veloz' }, headers: bearer(ADMIN), ip: C })).status, 200);
    assert.equal((await ask('DELETE', path, { headers: bearer(ADMIN), ip: C })).status, 204);
    assert.equal(records.list().length, 0);
  });

  it('writes nothing for a rename to the name the driver has', async (t) => {
    const { ask, submit, records, config } = server(t, { run: quickRun });
    const sent = await submit(sendBody(fixture.genome, { name: 'Lince Sereno' }));
    assert.equal(sent.pilot.name, 'Lince Sereno');
    const path = `/api/pilotos/${sent.pilot.id}`;
    const file = join(config.dataDir, 'ranking.json');
    const bytes = readFileSync(file);
    const written = statSync(file).mtimeMs;
    const renames = t.mock.method(records, 'rename');
    // The name as the rules tidy it is the one it has.
    for (const name of ['Lince Sereno', '  Lince   Sereno ']) {
      const response = await ask('PATCH', path, { body: { name }, headers: bearer(sent.editToken!) });
      assert.equal(response.status, 200, name);
      assert.deepEqual(read<{ pilot: PublicPilot }>(response).pilot, sent.pilot, name);
    }
    assert.equal(renames.mock.callCount(), 0);
    assert.deepEqual(readFileSync(file), bytes);
    assert.equal(statSync(file).mtimeMs, written);

    // Another name is written.
    const renamed = await ask('PATCH', path, { body: { name: 'Garça Veloz' }, headers: bearer(sent.editToken!) });
    assert.equal(read<{ pilot: PublicPilot }>(renamed).pilot.name, 'Garça Veloz');
    assert.equal(renames.mock.callCount(), 1);
    assert.notDeepEqual(readFileSync(file), bytes);
  });

  it('answers its allowed origins only', async (t) => {
    const raced: string[] = [];
    const { ask, records } = server(t, {
      run: async (genome) => {
        raced.push(genome);
        return noLaps();
      },
    });
    const allowed = await ask('GET', '/api/saude', { headers: { Origin: SITE } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers['Access-Control-Allow-Origin'], SITE);
    assert.equal(allowed.headers.Vary, 'Origin');

    const OTHER = 'https://outro.exemplo.com.br';
    const fromOther = await ask('GET', '/api/saude', { headers: { Origin: OTHER } });
    assert.equal(fromOther.status, 200);
    assert.equal(fromOther.headers['Access-Control-Allow-Origin'], undefined);

    // No work at all for another site's page: nothing raced, nothing stored.
    const foreign = await ask('POST', '/api/pilotos', { body: sendBody(), headers: { Origin: OTHER } });
    assert.equal(foreign.status, 403);
    assert.deepEqual(read(foreign), { error: 'forbidden' });
    assert.equal(foreign.headers['Access-Control-Allow-Origin'], undefined);
    for (const method of ['PATCH', 'DELETE', 'OPTIONS']) {
      assert.equal((await ask(method, '/api/pilotos/aaaaaaaaaaaa', { headers: { Origin: OTHER, ...bearer(ADMIN) } })).status, 403, method);
    }
    assert.equal(raced.length, 0);
    assert.equal(records.list().length, 0);
    // Refused before it is counted: another site's page cannot use up a visitor's sends.
    for (let i = 0; i < 12; i++) await ask('POST', '/api/pilotos', { body: sendBody(), headers: { Origin: OTHER } });

    // The page's own site sends; so do curl and the administrator, with no Origin.
    const fromSite = await ask('POST', '/api/pilotos', { body: sendBody(), headers: { Origin: SITE } });
    assert.equal(fromSite.status, 201);
    assert.equal(fromSite.headers['Access-Control-Allow-Origin'], SITE);
    assert.equal((await ask('POST', '/api/pilotos', { body: sendBody(goldenMoved(0, 0.5)) })).status, 201);
    assert.equal(raced.length, 2);

    const preflight = await ask('OPTIONS', '/api/pilotos', { headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.body, '');
    assert.equal(preflight.headers['Access-Control-Allow-Origin'], SITE);
    assert.equal(preflight.headers['Access-Control-Allow-Methods'], 'GET, POST, PATCH, DELETE');
    assert.equal(preflight.headers['Access-Control-Allow-Headers'], 'Content-Type, Authorization');
    assert.equal(preflight.headers['Access-Control-Max-Age'], '600');

    // In dev, any page served from this machine.
    const dev = server(t, { config: { allowedOrigins: 'localhost' }, run: quickRun });
    for (const origin of ['http://localhost:5181', 'http://127.0.0.1:5181', 'http://localhost:4173']) {
      assert.equal((await dev.ask('GET', '/api/saude', { headers: { Origin: origin } })).headers['Access-Control-Allow-Origin'], origin);
    }
    for (const origin of ['http://localhost.exemplo.com.br', 'https://exemplo.com.br', 'http://localhost:5181/x', 'null']) {
      assert.equal((await dev.ask('GET', '/api/saude', { headers: { Origin: origin } })).headers['Access-Control-Allow-Origin'], undefined, origin);
      assert.equal((await dev.ask('POST', '/api/pilotos', { body: sendBody(), headers: { Origin: origin } })).status, 403, origin);
    }
    assert.equal((await dev.ask('OPTIONS', '/api/pilotos', { headers: { Origin: 'http://localhost:5181' } })).status, 204);
  });

  it('answers hostile requests with 4xx and keeps serving', async (t) => {
    const { ask, submit, records } = server(t);
    // The valid ones: a name the rules refuse is replaced, not refused.
    const hostileName = 'porra\n<b>x</b>';
    const sent = await submit(sendBody(fixture.genome, { name: hostileName }), '203.0.113.2');
    assert.notEqual(sent.pilot.name, hostileName);
    assert.equal(validateName(sent.pilot.name), sent.pilot.name);
    // A "__proto__" key is one more field nobody asked for: the driver is taken, and nothing else of it kept.
    const withProto = `{"__proto__":{"isAdmin":true,"tokenHash":"0"},${JSON.stringify(sendBody(goldenMoved(0, 0.5))).slice(1)}`;
    const other = await submit(withProto, '203.0.113.3');
    const stored = records.byId(other.pilot.id)!;
    assert.deepEqual(Object.keys(stored).sort(), [
      'algorithm',
      'ancestor',
      'brainVersion',
      'generation',
      'genome',
      'hash',
      'id',
      'name',
      'results',
      'seq',
      'submittedAt',
      'tokenHash',
      'trackId',
    ]);
    assert.equal(Object.getPrototypeOf(stored), Object.prototype);
    assert.equal('isAdmin' in stored, false);
    assert.equal(stored.tokenHash, sha256(other.editToken!));
    const before = records.list();

    const pilot = `/api/pilotos/${sent.pilot.id}`;
    const owner = bearer(sent.editToken!);
    const cases: Array<[label: string, method: string, target: string, ask: Ask, status: number, error: string]> = [
      ['a body of 16 KB and one byte', 'POST', '/api/pilotos', { body: 'x'.repeat(MAX_BODY_BYTES + 1) }, 413, 'too-large'],
      ['broken JSON', 'POST', '/api/pilotos', { body: '{"genome":' }, 400, 'bad-json'],
      ['a JSON list', 'POST', '/api/pilotos', { body: [] }, 400, 'bad-json'],
      ['a generation as text', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { generation: '40' }) }, 422, 'bad-field'],
      ['a genome as a number', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { genome: 7 }) }, 422, 'bad-field'],
      ['the name as a list', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { name: ['x'] }) }, 422, 'bad-field'],
      ['a NaN weight', 'POST', '/api/pilotos', { body: sendBody(goldenSet(0, NaN)) }, 422, 'bad-genome'],
      ['a weight of 51', 'POST', '/api/pilotos', { body: sendBody(goldenSet(0, 51)) }, 422, 'bad-genome'],
      ['337 weights', 'POST', '/api/pilotos', { body: sendBody(encodeGenome(golden.slice(0, 337))) }, 422, 'bad-genome'],
      ['a genome of the right length that is not base64', 'POST', '/api/pilotos', { body: sendBody('@'.repeat(fixture.genome.length)) }, 422, 'bad-genome'],
      ['generation 1e300', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { generation: 1e300 }) }, 422, 'bad-field'],
      ['generation -1', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { generation: -1 }) }, 422, 'bad-field'],
      ['a circuit with ../', 'POST', '/api/pilotos', { body: sendBody(fixture.genome, { trackId: '../../ranking' }) }, 422, 'bad-field'],
      ['the body wrapped in __proto__', 'POST', '/api/pilotos', { body: `{"__proto__":${JSON.stringify(sendBody(goldenMoved(2, 0.5)))}}` }, 422, 'bad-field'],
      ['a ranking path with ../', 'GET', '/api/ranking/..%2F..%2Fetc', {}, 404, 'not-found'],
      ['a generated circuit', 'GET', '/api/ranking/seed-5', {}, 404, 'not-found'],
      ['a limit of 0', 'GET', '/api/ranking/geral?limite=0', {}, 422, 'bad-field'],
      ['a limit of 101', 'GET', '/api/ranking/monza?limite=101', {}, 422, 'bad-field'],
      ['a limit that is not a number', 'GET', '/api/ranking/geral?limite=abc', {}, 422, 'bad-field'],
      ['a limit with an exponent', 'GET', '/api/ranking/geral?limite=1e2', {}, 422, 'bad-field'],
      ['a name with <b>', 'PATCH', pilot, { body: { name: '<b>x</b>' }, headers: owner }, 422, 'bad-name'],
      ['a blocked word', 'PATCH', pilot, { body: { name: 'Lobo porra' }, headers: owner }, 422, 'bad-name'],
      ['a name of one letter', 'PATCH', pilot, { body: { name: 'x' }, headers: owner }, 422, 'bad-name'],
      ['a name as a number', 'PATCH', pilot, { body: { name: 7 }, headers: owner }, 422, 'bad-field'],
      ['a rename with no name', 'PATCH', pilot, { body: {}, headers: owner }, 422, 'bad-field'],
      ['a rename that is not JSON', 'PATCH', pilot, { body: '{', headers: owner }, 400, 'bad-json'],
      ['the wrong method', 'PUT', '/api/pilotos', {}, 405, 'bad-method'],
      ['a send to a ranking', 'POST', '/api/ranking/geral', { body: sendBody() }, 405, 'bad-method'],
      ['a delete of the health check', 'DELETE', '/api/saude', { headers: bearer(ADMIN) }, 405, 'bad-method'],
      ['an unknown path', 'GET', '/api/nada', {}, 404, 'not-found'],
      ['the root', 'GET', '/', {}, 404, 'not-found'],
      ['a trailing slash', 'GET', '/api/saude/', {}, 404, 'not-found'],
      ['a driver that does not exist', 'GET', '/api/pilotos/zzzzzzzzzzzz', {}, 404, 'not-found'],
      ['an id that is not one', 'GET', '/api/pilotos/..%2F..%2Fx', {}, 404, 'not-found'],
      ['a rename of a driver that does not exist', 'PATCH', '/api/pilotos/zzzzzzzzzzzz', { body: { name: 'Lobo Bravo 1' }, headers: bearer(ADMIN) }, 404, 'not-found'],
      ['the wrong token', 'PATCH', pilot, { body: { name: 'Lobo Bravo 1' }, headers: bearer('x'.repeat(22)) }, 403, 'forbidden'],
      ["another driver's token", 'PATCH', `/api/pilotos/${other.pilot.id}`, { body: { name: 'Lobo Bravo 1' }, headers: owner }, 403, 'forbidden'],
      ['a token without Bearer', 'PATCH', pilot, { body: { name: 'Lobo Bravo 1' }, headers: { Authorization: sent.editToken! } }, 403, 'forbidden'],
      ['a password login', 'PATCH', pilot, { body: { name: 'Lobo Bravo 1' }, headers: { Authorization: `Basic ${btoa(`admin:${ADMIN}`)}` } }, 403, 'forbidden'],
      ['the hash of the token', 'PATCH', pilot, { body: { name: 'Lobo Bravo 1' }, headers: bearer(sha256(sent.editToken!)) }, 403, 'forbidden'],
      ['an edit token to delete', 'DELETE', pilot, { headers: owner }, 403, 'forbidden'],
      ['a delete with no token', 'DELETE', pilot, {}, 403, 'forbidden'],
    ];
    for (const [index, [label, method, target, request, status, error]] of cases.entries()) {
      // An address of its own, so that the limits never stand in for the check under test.
      const response = await ask(method, target, { ...request, ip: `203.0.113.${100 + index}` });
      assert.equal(response.status, status, `${label}: ${response.body}`);
      assert.deepEqual(read(response), { error }, label);
      assert.equal(response.headers['Content-Type'], 'application/json; charset=utf-8', label);
      if (status === 405) assert.ok(response.headers.Allow, `${label}: no Allow`);
    }

    assert.equal((await ask('GET', '/api/saude', { ip: '203.0.113.250' })).status, 200);
    // Only what the valid sends stored, as they stored it.
    assert.equal(records.list(), before);
    assert.equal(records.list().length, 2);

    // A line break in a new name is tidied into a space, as the page's rules do: it never reaches the file.
    const tidied = await ask('PATCH', pilot, { body: { name: 'Lince\nSereno' }, headers: owner, ip: '203.0.113.251' });
    assert.equal(tidied.status, 200);
    assert.equal(records.byId(sent.pilot.id)!.name, 'Lince Sereno');
  });

  it('keeps answering while a driver is checked', async (t) => {
    let finish = () => {};
    const { ask } = server(t, {
      run: () =>
        new Promise<CircuitResult[]>((resolve) => {
          finish = () => resolve(noLaps());
        }),
    });
    const pending = ask('POST', '/api/pilotos', { body: sendBody() });
    assert.equal((await ask('GET', '/api/saude')).status, 200);
    const overall = await ask('GET', '/api/ranking/geral');
    assert.equal(overall.status, 200);
    assert.deepEqual(read<{ rows: OverallRow[] }>(overall).rows, []);
    finish();
    assert.equal((await pending).status, 201);
  });

  it('says busy when the queue is full', async (t) => {
    const held = new Map<string, () => void>();
    const run: CheckRun = (genome) => new Promise((resolve) => held.set(genome, () => resolve(noLaps())));
    const { ask, records } = server(t, { queue: new CheckQueue(run, 1, 1) });
    const [one, two, three] = [0, 1, 2].map((index) => goldenMoved(index, 0.5));
    const first = ask('POST', '/api/pilotos', { body: sendBody(one) });
    const second = ask('POST', '/api/pilotos', { body: sendBody(two) });
    const busy = await ask('POST', '/api/pilotos', { body: sendBody(three) });
    assert.equal(busy.status, 503);
    assert.deepEqual(read(busy), { error: 'busy' });
    assert.deepEqual([...held.keys()], [one]);

    held.get(one)!();
    assert.equal((await first).status, 201);
    held.get(two)!();
    assert.equal((await second).status, 201);
    assert.equal(records.list().length, 2);
  });

  it('answers 500 to a failure inside, says nothing of it, and goes on', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    let failures = 1;
    const run: CheckRun = async () => {
      if (failures-- > 0) throw new Error('a check worker stopped with code 1');
      return noLaps();
    };
    const { ask, records } = server(t, { run });
    const failed = await ask('POST', '/api/pilotos', { body: sendBody() });
    assert.equal(failed.status, 500);
    assert.deepEqual(read(failed), { error: 'internal' });
    assert.equal(logged.mock.callCount(), 1);
    assert.ok(logged.mock.calls[0].arguments.some((argument) => argument instanceof Error && argument.message.includes('code 1')));
    assert.equal(records.list().length, 0);
    assert.equal((await ask('GET', '/api/saude')).status, 200);

    // The same brain can be sent again; and a copy waiting on a check that fails is checked itself.
    failures = 1;
    const [first, second] = await Promise.all([
      ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.5' }),
      ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.6' }),
    ]);
    assert.equal(first.status, 500);
    assert.equal(second.status, 201);
    assert.equal(read<SubmitResult>(second).duplicate, false);
    assert.equal(records.list().length, 1);
    assert.equal(logged.mock.callCount(), 2);
  });

  it('stores nothing for a sender that has gone before its check ends', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const held: Array<() => void> = [];
    const { ask, records } = server(t, { run: () => new Promise((resolve) => held.push(() => resolve(noLaps()))) });
    let left = false;
    const first = ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.40', gone: () => left });
    await settled();
    assert.equal(held.length, 1);
    // The page's time-out, or a page left or reloaded, while its driver is raced.
    left = true;
    const before = records.list();
    held.shift()!();
    assert.equal((await first).status, 500);
    assert.equal(records.list(), before);
    assert.equal(records.list().length, 0);
    // Nobody reads that answer: it is no failure of the server's.
    assert.equal(logged.mock.callCount(), 0);

    // Its next try is a fresh send, with its token, rather than a copy of a driver it cannot edit.
    const again = ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.40' });
    await settled();
    held.shift()!();
    const response = await again;
    assert.equal(response.status, 201);
    const sent = read<SubmitResult>(response);
    assert.equal(sent.duplicate, false);
    assert.match(sent.editToken!, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(records.byId(sent.pilot.id)!.tokenHash, sha256(sent.editToken!));
    assert.equal(records.list().length, 1);
  });

  it('checks a copy itself when the sender it waited on has gone', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const held: Array<() => void> = [];
    const { ask, records } = server(t, { run: () => new Promise((resolve) => held.push(() => resolve(noLaps()))) });
    let left = false;
    const first = ask('POST', '/api/pilotos', { body: sendBody(), ip: '203.0.113.41', gone: () => left });
    const second = ask('POST', '/api/pilotos', { body: sendBody(fixture.genome, { name: 'Outro Nome' }), ip: '203.0.113.42' });
    await settled();
    // The second waits for the first rather than racing too.
    assert.equal(held.length, 1);
    left = true;
    held.shift()!();
    assert.equal((await first).status, 500);
    await settled();
    // Nothing was stored for it to answer with: it is raced itself.
    assert.equal(held.length, 1);
    held.shift()!();
    const response = await second;
    assert.equal(response.status, 201);
    const sent = read<SubmitResult>(response);
    assert.equal(sent.duplicate, false);
    assert.equal(sent.pilot.name, 'Outro Nome');
    assert.equal(records.byId(sent.pilot.id)!.tokenHash, sha256(sent.editToken!));
    assert.equal(records.list().length, 1);
    assert.equal(logged.mock.callCount(), 0);
  });

  it('draws another id when the one drawn is taken', async (t) => {
    const taken = Buffer.alloc(9, 1);
    const free = Buffer.alloc(9, 2);
    const ids = [taken, taken, free];
    const { submit, records } = server(t, { run: quickRun, random: (bytes) => (bytes === 9 ? (ids.shift() ?? randomBytes(9)) : randomBytes(bytes)) });
    assert.equal((await submit(sendBody())).pilot.id, taken.toString('base64url'));
    assert.equal((await submit(sendBody(goldenMoved(0, 0.5)))).pilot.id, free.toString('base64url'));
    assert.equal(records.list().length, 2);

    // A source that only ever gives one value fails the send, not the server.
    const logged = t.mock.method(console, 'error', () => {});
    const stuck = server(t, { run: quickRun, random: (bytes) => Buffer.alloc(bytes, 3) });
    await stuck.submit(sendBody());
    const failed = await stuck.ask('POST', '/api/pilotos', { body: sendBody(goldenMoved(0, 0.5)) });
    assert.equal(failed.status, 500);
    assert.equal(logged.mock.callCount(), 1);
    assert.equal(stuck.records.list().length, 1);
    assert.equal((await stuck.ask('GET', '/api/saude')).status, 200);
  });

  it('reads the address the proxy wrote, only behind TRUST_PROXY', () => {
    assert.equal(clientIp('203.0.113.7', undefined, false), '203.0.113.7');
    // Without TRUST_PROXY the header is anyone's to write.
    assert.equal(clientIp('203.0.113.7', '203.0.113.99', false), '203.0.113.7');
    // Behind it, the last address is the one the proxy wrote; earlier ones came from the sender.
    assert.equal(clientIp('::1', '203.0.113.50, 203.0.113.9', true), '203.0.113.9');
    assert.equal(clientIp('::1', ' 203.0.113.9 ', true), '203.0.113.9');
    assert.equal(clientIp('::1', undefined, true), '::1');
    assert.equal(clientIp('::1', '', true), '::1');
    assert.equal(clientIp('::1', '203.0.113.9, ', true), '::1');
    assert.equal(clientIp(undefined, undefined, false), 'unknown');
  });

  it('goes through HTTP', async (t) => {
    const { api, config, records } = server(t);
    const http = createHttpServer(api, config);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    t.after(
      () =>
        new Promise<void>((resolve) => {
          http.closeAllConnections();
          http.close(() => resolve());
        }),
    );
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const json = { 'Content-Type': 'application/json' };

    const large = await fetch(`${base}/api/pilotos`, { method: 'POST', headers: json, body: 'x'.repeat(MAX_BODY_BYTES + 1) });
    assert.equal(large.status, 413);
    assert.deepEqual(await large.json(), { error: 'too-large' });
    // Sent in pieces with no length given, it is cut off at the limit all the same.
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 3; i++) controller.enqueue(new Uint8Array(8192).fill(120));
        controller.close();
      },
    });
    const streamed = await fetch(`${base}/api/pilotos`, { method: 'POST', headers: json, body: pieces, duplex: 'half' } as RequestInit);
    assert.equal(streamed.status, 413);
    assert.deepEqual(await streamed.json(), { error: 'too-large' });
    assert.equal(records.list().length, 0);

    const sent = await fetch(`${base}/api/pilotos`, { method: 'POST', headers: { ...json, Origin: SITE }, body: JSON.stringify(sendBody()) });
    assert.equal(sent.status, 201);
    assert.equal(sent.headers.get('access-control-allow-origin'), SITE);
    const result = (await sent.json()) as SubmitResult;
    assert.deepStrictEqual(result.pilot.results, goldenResults);
    assert.match(result.editToken!, /^[A-Za-z0-9_-]{22}$/);

    const health = await fetch(`${base}/api/saude`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(await health.json(), { ok: true, brainVersion: BRAIN_VERSION });

    const ranked = await fetch(`${base}/api/ranking/geral?limite=5`);
    assert.deepEqual(
      ((await ranked.json()) as { rows: OverallRow[] }).rows.map((row) => row.id),
      [result.pilot.id],
    );
  });

  it('stores nothing for a sender that hangs up while its driver is raced, through HTTP', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    let started = () => {};
    const racing = new Promise<void>((resolve) => (started = resolve));
    const { api, config, records } = server(t, {
      run: async () => {
        started();
        await gate;
        return noLaps();
      },
    });
    // Each request as the HTTP side hands it to the API, with the API's answer.
    const seen: Array<{ request: ApiRequest; answer: Promise<ApiResponse> }> = [];
    const http = createHttpServer((request) => {
      const answer = api(request);
      seen.push({ request, answer });
      return answer;
    }, config);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    t.after(
      () =>
        new Promise<void>((resolve) => {
          http.closeAllConnections();
          http.close(() => resolve());
        }),
    );
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const post = (signal?: AbortSignal) =>
      fetch(`${base}/api/pilotos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sendBody()), signal });

    const controller = new AbortController();
    const sending = post(controller.signal);
    await racing;
    const [{ request, answer }] = seen;
    assert.equal(request.gone!(), false);
    // What the page's time-out does, and a page left or reloaded.
    controller.abort();
    await assert.rejects(sending, { name: 'AbortError' });
    // The server learns it when the socket closes.
    for (let wait = 0; !request.gone!(); wait++) {
      assert.ok(wait < 200, 'the server never saw the client go');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    open();
    assert.equal((await answer).status, 500);
    assert.equal(records.list().length, 0);
    assert.equal(logged.mock.callCount(), 0);

    // Its next try is a fresh send, with its token.
    const again = await post();
    assert.equal(again.status, 201);
    const sent = (await again.json()) as SubmitResult;
    assert.equal(sent.duplicate, false);
    assert.match(sent.editToken!, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(records.list().length, 1);
  });
});

describe('rate limiter', () => {
  it('counts a fixed window per key and forgets the windows that are over', () => {
    let now = 0;
    const limiter = new RateLimiter(2, 10_000, () => now);
    assert.deepEqual(limiter.take('a'), { ok: true });
    assert.deepEqual(limiter.take('a'), { ok: true });
    assert.deepEqual(limiter.take('a'), { ok: false, retryAfter: 10 });
    assert.deepEqual(limiter.take('b'), { ok: true });
    // Whole seconds, rounded up: never 0 while the window lasts.
    now = 9_001;
    assert.deepEqual(limiter.take('a'), { ok: false, retryAfter: 1 });
    now = 10_000;
    assert.deepEqual(limiter.take('a'), { ok: true });
    // A clock set back does not keep a key waiting for longer than its window.
    now = 0;
    assert.deepEqual(limiter.take('a'), { ok: true });

    // Every thousandth call clears the windows that are over, so that the map stays bounded.
    now = 0;
    const sweeping = new RateLimiter(1, 1000, () => now);
    for (let i = 0; i < 999; i++) sweeping.take(`k${i}`);
    assert.equal(sweeping.size, 999);
    now = 5000;
    sweeping.take('late');
    assert.equal(sweeping.size, 1);
  });

  it('keys an IPv4 address by itself and an IPv6 one by its /64', () => {
    assert.equal(limitKey('203.0.113.7'), '203.0.113.7');
    // An IPv4 client of a socket that also takes IPv6, however the address is written.
    assert.equal(limitKey('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(limitKey('::FFFF:203.0.113.7'), '203.0.113.7');
    assert.equal(limitKey('0:0:0:0:0:ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(limitKey('::ffff:cb00:7107'), '203.0.113.7');
    // Any address of one /64 is one key, whatever its spelling.
    assert.equal(limitKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
    assert.equal(limitKey('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
    assert.equal(limitKey('2001:db8:1:2::203.0.113.7'), '2001:db8:1:2::/64');
    assert.notEqual(limitKey('2001:db8:1:3::1'), limitKey('2001:db8:1:2::1'));
    assert.equal(limitKey('2001:db8::'), '2001:db8:0:0::/64');
    // The zone names the interface, not the client.
    assert.equal(limitKey('fe80::1%eth0'), 'fe80:0:0:0::/64');
    assert.equal(limitKey('::1'), '0:0:0:0::/64');
    // Anything else is its own key, as it came.
    for (const other of ['unknown', '', '203.0.113.7%eth0', '203.0.113.300', '2001:db8::1::2', '2001:db8:1:2:3:4:5:6:7', '[2001:db8::1]', 'gggg::1']) {
      assert.equal(limitKey(other), other);
    }
  });
});
