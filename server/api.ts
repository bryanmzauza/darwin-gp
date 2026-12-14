/**
 * The ranking's HTTP API, as a function from a request to its answer. No socket here: server/main.ts
 * carries the bytes, and the tests call this directly.
 *
 * Every request goes through the same steps, in this order:
 *  1. the origin: another site's page gets nothing done but a GET, and a preflight is answered here;
 *  2. the limits per address, an IPv6 one counted by its /64: 10 sends an hour, 30 renames and deletes
 *     an hour (none counted with the administrator's token), 120 other requests a minute;
 *  3. the route.
 * The times the ranking counts are the server's own: a driver sent is raced by the check queue, and
 * whatever times its body carries are never read.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, overallOf, poleTimes, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome } from '../src/core/genomeCodec';
import { generateName, validateName } from '../src/core/names';
import { genomeSize } from '../src/core/network';
import { circuitRanking, overallPosition, overallRanking } from '../src/core/ranking';
import {
  DEFAULT_LIMIT,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  RANKING_PATHS,
  type HealthBody,
  type PublicPilot,
  type RankingError,
  type SubmitResult,
} from '../src/core/rankingProtocol';
import type { Rng } from '../src/core/rng';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';
import type { CheckQueue } from './checker';
import type { ServerConfig } from './config';
import { nearestAncestor } from './lineage';
import { limitKey, RateLimiter } from './rateLimit';
import type { PilotRecord, PilotRecords } from './store';
import { parseSubmission, type Submission } from './submission';

export interface ApiRequest {
  method: string;
  /** The path alone, without the query. */
  path: string;
  query: URLSearchParams;
  /** By lower-case name. */
  headers: Readonly<Record<string, string | undefined>>;
  body: string;
  /** The client's address, as server/main.ts reads it. */
  ip: string;
  /** Whether the client has gone, so that its answer can no longer reach it; left out, it never has. */
  gone?: () => boolean;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export type Api = (request: ApiRequest) => Promise<ApiResponse>;

export interface ApiDeps {
  records: PilotRecords;
  queue: CheckQueue;
  config: ServerConfig;
  /** The clock of the limits and of each driver's submittedAt. */
  now: () => Date;
  /** Random bytes, for ids and edit tokens. */
  random: (bytes: number) => Buffer;
  /** Draws the names of drivers sent with none the name rules accept. */
  nameRng: Rng;
}

const HOUR = 3_600_000;
const MINUTE = 60_000;
const SENDS_PER_HOUR = 10;
const EDITS_PER_HOUR = 30;
const READS_PER_MINUTE = 120;

/** 9 bytes make an id of 12 base64url characters. */
const ID_BYTES = 9;
/** 128 bits: guessing one is hopeless. */
const TOKEN_BYTES = 16;
/** Two drivers drawing one id is a 1 in 2^72 event: a run of clashes means a broken random source. */
const ID_DRAWS = 8;

const STATUS: Readonly<Record<RankingError, number>> = {
  'too-large': 413,
  'bad-json': 400,
  'bad-field': 422,
  'bad-genome': 422,
  'old-version': 409,
  'bad-name': 422,
  'not-found': 404,
  'bad-method': 405,
  forbidden: 403,
  'rate-limited': 429,
  busy: 503,
  internal: 500,
};

/** What a preflight is told: the methods and headers the page uses, remembered for 10 minutes. */
const PREFLIGHT: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '600',
};

/** In dev, a page served from this machine, on any port: Vite's, its preview's. */
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/;

/** The last segment of the overall ranking's path, which no circuit's id can be. */
const OVERALL = RANKING_PATHS.overall.slice(RANKING_PATHS.circuit.length);

/** An answer before the headers every answer shares; no body means none at all, as for a 204. */
interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

const ok = (body: unknown): Answer => ({ status: 200, body });
const fail = (error: RankingError, headers?: Record<string, string>): Answer => ({ status: STATUS[error], body: { error }, headers });

const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

/**
 * The CORS headers for a request from `origin`: the origin echoed when its page may read the answer.
 * Vary is always there, since the answer depends on the Origin whatever it is.
 */
function corsHeaders(origin: string | undefined, allowed: ServerConfig['allowedOrigins']): Record<string, string> {
  const permitted = origin !== undefined && (allowed === 'localhost' ? DEV_ORIGIN.test(origin) : allowed.includes(origin));
  return permitted ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

function respond(answer: Answer, cors: Record<string, string>): ApiResponse {
  // The answers change with every send: nothing in between may keep one.
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors, ...answer.headers };
  if (answer.body === undefined) return { status: answer.status, headers, body: '' };
  return {
    status: answer.status,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(answer.body),
  };
}

/** A refusal made outside the API, such as a body cut off by the HTTP side, with the same headers. */
export function errorResponse(error: RankingError, origin: string | undefined, config: ServerConfig): ApiResponse {
  return respond(fail(error), corsHeaders(origin, config.allowedOrigins));
}

/** The one path segment after `prefix`, or null when the path is not `prefix` and one segment. */
function segmentAfter(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  const segment = path.slice(prefix.length);
  return segment !== '' && !segment.includes('/') ? segment : null;
}

/** The `?limite=` asked for: DEFAULT_LIMIT when absent, null when not a whole number from 1 to MAX_LIMIT. */
function limitOf(query: URLSearchParams): number | null {
  const text = query.get('limite');
  if (text === null) return DEFAULT_LIMIT;
  const limit = /^[0-9]{1,3}$/.test(text) ? Number(text) : NaN;
  return limit >= 1 && limit <= MAX_LIMIT ? limit : null;
}

/** The token in `Authorization: Bearer <token>`, or null. */
function bearerToken(headers: ApiRequest['headers']): string | null {
  return /^Bearer +(\S+)$/i.exec(headers.authorization ?? '')?.[1] ?? null;
}

const poles = poleTimes();

/** A stored driver as anyone may see it, built field by field: the token's hash and the genome's stay here. */
function publicPilot(record: PilotRecord): PublicPilot {
  const overall = overallOf(record.results, poles);
  return {
    id: record.id,
    name: record.name,
    brainVersion: record.brainVersion,
    algorithm: record.algorithm,
    trackId: record.trackId,
    generation: record.generation,
    submittedAt: record.submittedAt,
    results: record.results.map(({ trackId, completed, lapTime, distance }): CircuitResult => ({ trackId, completed, lapTime, distance })),
    completed: overall.completed,
    // A driver of another version may hold a circuit with no pole here: its gap means nothing.
    meanGap: Number.isFinite(overall.meanGap) ? overall.meanGap : null,
    ...(record.ancestor ? { ancestor: { id: record.ancestor.id, name: record.ancestor.name } } : {}),
  };
}

export function createApi(deps: ApiDeps): Api {
  const { records, queue, config, now, random, nameRng } = deps;
  const clock = () => now().getTime();
  const sends = new RateLimiter(SENDS_PER_HOUR, HOUR, clock);
  const edits = new RateLimiter(EDITS_PER_HOUR, HOUR, clock);
  const reads = new RateLimiter(READS_PER_MINUTE, MINUTE, clock);
  const adminDigest = config.adminToken === null ? null : digest(config.adminToken);
  const weightCount = genomeSize(netShape(defaultConfig));
  /** The checks under way, by hash. Each settles, and never rejects, once its driver is stored or has failed. */
  const checking = new Map<string, Promise<void>>();
  /** Stored genomes, read once each: a record is replaced, never changed, so its weights never go stale. */
  const weights = new WeakMap<PilotRecord, Float32Array | null>();

  /** Hashes are compared, so that the time taken tells nothing of the token. */
  const isAdmin = (token: string | null) => token !== null && adminDigest !== null && timingSafeEqual(digest(token), adminDigest);
  const isOwner = (token: string | null, record: PilotRecord) => {
    if (token === null) return false;
    const stored = Buffer.from(record.tokenHash, 'hex');
    const presented = digest(token);
    return stored.length === presented.length && timingSafeEqual(stored, presented);
  };

  /**
   * The stored driver of this simulator with that hash. One of another version is kept, but it is
   * not this brain in this ranking.
   */
  const storedCopy = (hash: string) => records.list().find((record) => record.hash === hash && record.brainVersion === BRAIN_VERSION);

  function weightsOf(record: PilotRecord): Float32Array | null {
    if (!weights.has(record)) weights.set(record, decodeGenome(record.genome, weightCount));
    return weights.get(record)!;
  }

  /** The declared ancestor if it is stored, else the nearest driver of this simulator, if one is near enough. */
  function ancestorOf(submission: Submission): { id: string; name: string } | undefined {
    let ancestor = submission.ancestorId === undefined ? undefined : records.byId(submission.ancestorId);
    if (!ancestor) {
      const candidates: Array<{ id: string; genome: Float32Array }> = [];
      for (const record of records.list()) {
        const genome = record.brainVersion === BRAIN_VERSION ? weightsOf(record) : null;
        if (genome) candidates.push({ id: record.id, genome });
      }
      const nearest = nearestAncestor(submission.genome, candidates);
      ancestor = nearest === null ? undefined : records.byId(nearest);
    }
    return ancestor && { id: ancestor.id, name: ancestor.name };
  }

  function newId(): string {
    for (let draw = 0; draw < ID_DRAWS; draw++) {
      const id = random(ID_BYTES).toString('base64url');
      // Drawn again rather than let `add` refuse it: a clash is no fault of the sender's.
      if (!records.byId(id)) return id;
    }
    throw new Error(`no free driver id in ${ID_DRAWS} draws`);
  }

  /**
   * Waits for the driver's times, then stores it, named, with the hash of a new edit token; stores
   * nothing, and gives null, when its sender has gone by then.
   */
  async function store(
    submission: Submission,
    check: Promise<CircuitResult[]>,
    gone: () => boolean,
  ): Promise<{ record: PilotRecord; token: string } | null> {
    const results = await check;
    // Stored, it would answer the sender's next try as a copy, with no token to rename it ever: that
    // try is a fresh send instead, and a copy waiting on this one is checked itself.
    if (gone()) return null;
    const ancestor = ancestorOf(submission);
    const name =
      (submission.name === null ? null : validateName(submission.name)) ??
      generateName(nameRng, new Set(records.list().map((record) => record.name)));
    const token = random(TOKEN_BYTES).toString('base64url');
    const record = records.add({
      id: newId(),
      name,
      brainVersion: submission.brainVersion,
      algorithm: submission.algorithm,
      trackId: submission.trackId,
      generation: submission.generation,
      results,
      ...(ancestor ? { ancestor } : {}),
      genome: submission.genomeText,
      hash: submission.hash,
      submittedAt: now().toISOString(),
      tokenHash: digest(token).toString('hex'),
    });
    return { record, token };
  }

  /** The answer to a send: the driver, where it stands, and its token unless it was a copy. */
  function sent(record: PilotRecord, token: string | null): Answer {
    const body: SubmitResult = {
      pilot: publicPilot(record),
      position: overallPosition(records.list(), record.id),
      duplicate: token === null,
      editToken: token,
    };
    return { status: token === null ? 200 : 201, body };
  }

  async function submit(request: ApiRequest): Promise<Answer> {
    const submission = parseSubmission(request.body, defaultConfig);
    if ('error' in submission) return fail(submission.error);
    // A brain sent twice is one driver, whether the first copy is stored or still being checked.
    for (;;) {
      const stored = storedCopy(submission.hash);
      if (stored) return sent(stored, null);
      const pending = checking.get(submission.hash);
      if (!pending) break;
      // Stored, the first copy is found above; failed, or left by its sender, this one is checked itself.
      await pending;
    }
    const check = queue.check(submission.genomeText);
    if (!check) return fail('busy');
    const work = store(submission, check, request.gone ?? (() => false));
    // Set before anything else can run, so that a copy arriving from now on waits for this one.
    checking.set(
      submission.hash,
      work.finally(() => checking.delete(submission.hash)).then(
        () => undefined,
        () => undefined,
      ),
    );
    const stored = await work;
    // The sender has gone: nobody reads this answer, and no fault of the server's is there to log.
    if (stored === null) return fail('internal');
    return sent(stored.record, stored.token);
  }

  function ranking(board: string, query: URLSearchParams): Answer {
    // Only this simulator's circuits have a ranking: a generated circuit, or any other text, has none.
    if (board !== OVERALL && !CHECK_TRACK_IDS.includes(board)) return fail('not-found');
    const limit = limitOf(query);
    if (limit === null) return fail('bad-field');
    if (board === OVERALL) return ok({ brainVersion: BRAIN_VERSION, rows: overallRanking(records.list(), limit) });
    return ok({ brainVersion: BRAIN_VERSION, trackId: board, rows: circuitRanking(records.list(), board, limit) });
  }

  /** Any version's driver: the page checks the version before it races one. */
  function pilot(id: string): Answer {
    const record = records.byId(id);
    return record ? ok({ pilot: { ...publicPilot(record), genome: record.genome } }) : fail('not-found');
  }

  function rename(id: string, request: ApiRequest): Answer {
    const record = records.byId(id);
    if (!record) return fail('not-found');
    const token = bearerToken(request.headers);
    if (!isAdmin(token) && !isOwner(token, record)) return fail('forbidden');
    let data: unknown;
    try {
      data = JSON.parse(request.body);
    } catch {
      return fail('bad-json');
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail('bad-json');
    const { name } = data as Record<string, unknown>;
    if (typeof name !== 'string') return fail('bad-field');
    // The same rules as a name typed in the page, and the name kept as they tidy it.
    const valid = validateName(name);
    if (valid === null) return fail('bad-name');
    // The name it has already: nothing to write.
    if (valid === record.name) return ok({ pilot: publicPilot(record) });
    // Found just above, with nothing run in between.
    return ok({ pilot: publicPilot(records.rename(id, valid)!) });
  }

  function remove(id: string, request: ApiRequest): Answer {
    if (!isAdmin(bearerToken(request.headers))) return fail('forbidden');
    return records.remove(id) ? { status: 204 } : fail('not-found');
  }

  function route(request: ApiRequest): Answer | Promise<Answer> {
    const { method, path } = request;
    const wrongMethod = (allow: string) => fail('bad-method', { Allow: allow });
    if (path === RANKING_PATHS.health) {
      return method === 'GET' ? ok({ ok: true, brainVersion: BRAIN_VERSION } satisfies HealthBody) : wrongMethod('GET');
    }
    if (path === RANKING_PATHS.pilots) return method === 'POST' ? submit(request) : wrongMethod('POST');
    const id = segmentAfter(path, `${RANKING_PATHS.pilots}/`);
    if (id !== null) {
      if (method === 'GET') return pilot(id);
      if (method === 'PATCH') return rename(id, request);
      if (method === 'DELETE') return remove(id, request);
      return wrongMethod('GET, PATCH, DELETE');
    }
    const board = segmentAfter(path, RANKING_PATHS.circuit);
    if (board !== null) return method === 'GET' ? ranking(board, request.query) : wrongMethod('GET');
    return fail('not-found');
  }

  async function handle(request: ApiRequest, cors: Record<string, string>): Promise<Answer> {
    const { method, headers } = request;
    // Another site's page reads nothing (no echoed origin), and gets nothing done: refused before
    // anything is counted, read or raced. A request with no Origin is curl or the administrator.
    if (headers.origin !== undefined && !('Access-Control-Allow-Origin' in cors) && method !== 'GET') return fail('forbidden');
    if (method === 'OPTIONS') return { status: 204, headers: PREFLIGHT };
    const isSend = method === 'POST' && request.path === RANKING_PATHS.pilots;
    const isEdit = (method === 'PATCH' || method === 'DELETE') && segmentAfter(request.path, `${RANKING_PATHS.pilots}/`) !== null;
    // Every send counts, taken or refused: a refused one still cost a parse, and maybe a race. So does
    // every rename or delete, each a rewrite of the whole file, but the administrator's: a flood must
    // not hold up its moderation.
    const limiter = isSend ? sends : isEdit ? (isAdmin(bearerToken(headers)) ? null : edits) : reads;
    const taken = limiter?.take(limitKey(request.ip));
    if (taken && !taken.ok) return fail('rate-limited', { 'Retry-After': String(taken.retryAfter) });
    // The HTTP side cuts a body off at this size already; this keeps the API whole on its own.
    if (Buffer.byteLength(request.body) > MAX_BODY_BYTES) return fail('too-large');
    return route(request);
  }

  return async (request) => {
    const cors = corsHeaders(request.headers.origin, config.allowedOrigins);
    try {
      return respond(await handle(request, cors), cors);
    } catch (error) {
      // The detail is for whoever runs the server; the client learns only that it failed.
      console.error(`ranking: ${request.method} ${request.path} failed:`, error);
      return respond(fail('internal'), cors);
    }
  };
}
