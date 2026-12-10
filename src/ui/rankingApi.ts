/**
 * The page's side of the online ranking: one method per thing the page asks the server. Every call
 * settles with an outcome and never rejects. The server may be down, slow, behind a proxy that
 * answers with its own error page, or of another version, and the training must go on whatever
 * comes back; so every answer is read field by field, and anything else reads as "unavailable".
 *
 * Pure (no DOM): fetch and the timers are handed in, so it runs under Node with fakes of both.
 */
import type { CircuitResult } from '../core/evaluation';
import {
  RANKING_PATHS,
  type CircuitRow,
  type HealthBody,
  type OverallRow,
  type PublicPilot,
  type SubmissionBody,
  type SubmitResult,
} from '../core/rankingProtocol';
import { BRAIN_VERSION } from '../core/version';
import { algorithms, type AlgorithmId } from '../evolution';

/** Where `npm run server` listens: the page served by Vite on this machine reaches it there. */
export const DEV_RANKING_API = 'http://localhost:8787';

/** A read, or a rename, gives up after this long: the section then says the ranking is unavailable. */
export const READ_TIMEOUT_MS = 8000;
/**
 * A send waits for the server to race the driver on every circuit, maybe behind a queue of others
 * (some 12 s at worst), so it waits longer than a read.
 */
export const SUBMIT_TIMEOUT_MS = 30000;

/**
 * The server's address, without a trailing slash, or null when the page has none and asks nothing
 * of the network: the address set in the build, if it is an http(s) one; this machine's in dev when
 * none is set. A set address that is not http(s) is a mistake, and is not swapped for another.
 */
export function rankingApiBase(env: { DEV?: boolean; VITE_RANKING_API?: string } | undefined): string | null {
  const value = typeof env?.VITE_RANKING_API === 'string' ? env.VITE_RANKING_API.trim() : '';
  if (value === '') return env?.DEV === true ? DEV_RANKING_API : null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // The API's paths go after the address: a query or a fragment there would swallow them.
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.search !== '' || url.hash !== '') return null;
  return url.href.replace(/\/+$/, '');
}

/**
 * Why a call came to nothing:
 *  - unavailable: no answer, or none the page can read (network, timeout, 5xx, a proxy's page, another shape);
 *  - busy: the server's queue of races is full;
 *  - rate-limited: too many requests from this address;
 *  - old-version: the server runs another simulator than this page;
 *  - refused: the server would not take what was sent (too large, a bad field, genome or name);
 *  - not-found: no such driver, or no such ranking;
 *  - forbidden: the edit token is not this driver's, or the page's origin is not allowed.
 */
export type RankingFailure = 'unavailable' | 'busy' | 'rate-limited' | 'old-version' | 'refused' | 'not-found' | 'forbidden';

export type RankingOutcome<T> = { ok: true; value: T } | { ok: false; failure: RankingFailure };

interface Clock {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

/** A request before it goes out: the path after the address, and fetch's options. */
interface Exchange {
  path: string;
  init: RequestInit;
}

/** An answer as it came: its status and its body read as JSON, undefined when it is not JSON. */
interface Answer {
  status: number;
  body: unknown;
}

type Failed = { ok: false; failure: RankingFailure };

const fail = (failure: RankingFailure): Failed => ({ ok: false, failure });
const ok = <T>(value: T): RankingOutcome<T> => ({ ok: true, value });

export class RankingClient {
  private readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
  private readonly startTimer: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly stopTimer: (timer: ReturnType<typeof setTimeout> | undefined) => void;

  /** `base` as rankingApiBase gives it; fetch and the timers default to the page's own. */
  constructor(
    private readonly base: string,
    fetchImpl?: typeof fetch,
    clock?: Clock,
  ) {
    // Each one is called on its own, never as a method of this object: a browser's own fetch and
    // timers throw "Illegal invocation" when called on anything but the window. And fetch is looked
    // up at the call: a browser without it then fails one call, not the page.
    this.fetchImpl = (url, init) => (fetchImpl ?? globalThis.fetch)(url, init);
    this.startTimer = (run, ms) => (clock?.setTimeout ?? globalThis.setTimeout)(run, ms);
    this.stopTimer = (timer) => (clock?.clearTimeout ?? globalThis.clearTimeout)(timer);
  }

  /** Whether the server is there, and runs this page's simulator. */
  health(): Promise<RankingOutcome<HealthBody>> {
    return this.call(READ_TIMEOUT_MS, () => read(RANKING_PATHS.health), (body) => {
      if (!isRecord(body) || body.ok !== true || !isText(body.brainVersion)) return fail('unavailable');
      if (body.brainVersion !== BRAIN_VERSION) return fail('old-version');
      return ok({ ok: true, brainVersion: body.brainVersion });
    });
  }

  /** The first `limit` rows of the overall ranking. */
  overall(limit: number): Promise<RankingOutcome<OverallRow[]>> {
    return this.call(READ_TIMEOUT_MS, () => read(`${RANKING_PATHS.overall}?limite=${encodeURIComponent(limit)}`), (body) =>
      rowsOf(body, overallRowFrom),
    );
  }

  /** The first `limit` rows of one circuit's ranking. */
  circuit(trackId: string, limit: number): Promise<RankingOutcome<CircuitRow[]>> {
    return this.call(
      READ_TIMEOUT_MS,
      () => read(`${RANKING_PATHS.circuit}${encodeURIComponent(trackId)}?limite=${encodeURIComponent(limit)}`),
      (body) => {
        const rows = rowsOf(body, circuitRowFrom);
        // Rows of another circuit than the one asked for are not this ranking.
        return rows.ok && isRecord(body) && body.trackId !== trackId ? fail('unavailable') : rows;
      },
    );
  }

  /** A ranked driver with its genome, of any version: the page decides whether it can race it. */
  pilot(id: string): Promise<RankingOutcome<PublicPilot & { genome: string }>> {
    return this.call(READ_TIMEOUT_MS, () => read(`${RANKING_PATHS.pilots}/${encodeURIComponent(id)}`), (body) => {
      if (!isRecord(body) || !isRecord(body.pilot)) return fail('unavailable');
      const pilot = publicPilotFrom(body.pilot);
      const { genome } = body.pilot;
      return pilot && isText(genome) ? ok({ ...pilot, genome }) : fail('unavailable');
    });
  }

  /**
   * Sends a driver. The server races it itself before it answers, so this waits longer than a read.
   * A brain ranked already comes back as that driver, marked as a duplicate and without a token.
   */
  submit(body: SubmissionBody): Promise<RankingOutcome<SubmitResult>> {
    return this.call(SUBMIT_TIMEOUT_MS, () => write('POST', RANKING_PATHS.pilots, submissionOf(body)), submitResultOf);
  }

  /** Renames a ranked driver, with the edit token its send gave back. */
  rename(id: string, name: string, token: string): Promise<RankingOutcome<PublicPilot>> {
    return this.call(
      READ_TIMEOUT_MS,
      () => write('PATCH', `${RANKING_PATHS.pilots}/${encodeURIComponent(id)}`, { name }, { Authorization: `Bearer ${token}` }),
      (body) => {
        const pilot = isRecord(body) && isRecord(body.pilot) ? publicPilotFrom(body.pilot) : null;
        return pilot ? ok(pilot) : fail('unavailable');
      },
    );
  }

  /**
   * One request and its answer, read by `readBody` when its status is a success. Settles within
   * `timeout` ms whatever fetch does: the request is aborted then, and a fetch that ignores the abort
   * is left behind rather than waited for. Anything thrown on the way, building the request
   * included, reads as unavailable.
   */
  private async call<T>(timeout: number, build: () => Exchange, readBody: (body: unknown) => RankingOutcome<T>): Promise<RankingOutcome<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { path, init } = build();
      const controller = new AbortController();
      const expired = new Promise<null>((resolve) => {
        timer = this.startTimer(() => {
          controller.abort();
          resolve(null);
        }, timeout);
      });
      const answer = await Promise.race([this.exchange(path, { ...init, signal: controller.signal }), expired]);
      if (answer === null) return fail('unavailable');
      if (answer.status < 200 || answer.status > 299) return fail(failureOf(answer.status, answer.body));
      return readBody(answer.body);
    } catch {
      // A refused connection, an answer the browser hid (a cross-origin one it was not allowed to
      // read), a body cut off: all of them are "no answer".
      return fail('unavailable');
    } finally {
      try {
        this.stopTimer(timer);
      } catch {
        // Nothing to undo: a timer that cannot be cleared fires into a promise settled already.
      }
    }
  }

  /** Fetches and reads the whole body, so that the time limit covers a body that is slow to come too. */
  private async exchange(path: string, init: RequestInit): Promise<Answer> {
    const response = await this.fetchImpl(this.base + path, init);
    return { status: response.status, body: parseJson(await response.text()) };
  }
}

/** A GET with no header of its own: a simple cross-origin request, which needs no preflight. */
const read = (path: string): Exchange => ({ path, init: { method: 'GET' } });

/** A request with a JSON body. */
function write(method: string, path: string, body: unknown, headers: Record<string, string> = {}): Exchange {
  return { path, init: { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) } };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The failure an answer other than a success stands for. */
function failureOf(status: number, body: unknown): RankingFailure {
  const code = isRecord(body) && isText(body.error) ? body.error : null;
  if (status === 409 && code === 'old-version') return 'old-version';
  if (status === 429) return 'rate-limited';
  // Only the server's own: a proxy answers 503 too while the server is down, and that is no queue.
  if (status === 503 && code === 'busy') return 'busy';
  if (status === 404) return 'not-found';
  if (status === 403) return 'forbidden';
  if (status === 413 || status === 422) return 'refused';
  return 'unavailable';
}

/**
 * A send's body, built field by field: nothing else the caller's object carries goes out (the
 * times the page checked never count), and a missing name or ancestor is left out, never sent as
 * null, which the server refuses.
 */
function submissionOf(body: SubmissionBody): SubmissionBody {
  const { genome, brainVersion, algorithm, trackId, generation, name, ancestorId } = body;
  const sent: SubmissionBody = { genome, brainVersion, algorithm, trackId, generation };
  if (isText(name)) sent.name = name;
  if (isText(ancestorId)) sent.ancestorId = ancestorId;
  return sent;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** A whole number from `min` up: a place, a generation, a count of circuits. */
const isWhole = (value: unknown, min: number): value is number => isNumber(value) && Number.isInteger(value) && value >= min;
const isAlgorithm = (value: unknown): value is AlgorithmId => algorithms.some((algorithm) => algorithm.id === value);

/**
 * A ranking's rows, each read by `rowFrom`. A ranking of another simulator is said to be so whatever
 * its rows look like: a later version may well have changed them.
 */
function rowsOf<Row>(body: unknown, rowFrom: (value: unknown) => Row | null): RankingOutcome<Row[]> {
  if (!isRecord(body) || !isText(body.brainVersion)) return fail('unavailable');
  if (body.brainVersion !== BRAIN_VERSION) return fail('old-version');
  if (!Array.isArray(body.rows)) return fail('unavailable');
  const rows: Row[] = [];
  for (const value of body.rows) {
    const row = rowFrom(value);
    if (!row) return fail('unavailable');
    rows.push(row);
  }
  return ok(rows);
}

/** `target` with the ancestor in `value` when there is one, or null when `value` is not an ancestor. */
function withAncestor<T extends { ancestor?: { id: string; name: string } }>(target: T, value: unknown): T | null {
  if (value === undefined) return target;
  if (!isRecord(value) || !isText(value.id) || !isText(value.name)) return null;
  target.ancestor = { id: value.id, name: value.name };
  return target;
}

function overallRowFrom(value: unknown): OverallRow | null {
  if (!isRecord(value)) return null;
  const { position, id, name, completed, meanGap, algorithm, trackId, generation, ancestor } = value;
  if (!isWhole(position, 1) || !isText(id) || !isText(name) || !isWhole(completed, 0)) return null;
  if ((meanGap !== null && !isNumber(meanGap)) || !isAlgorithm(algorithm) || !isText(trackId) || !isWhole(generation, 1)) return null;
  return withAncestor<OverallRow>({ position, id, name, completed, meanGap, algorithm, trackId, generation }, ancestor);
}

function circuitRowFrom(value: unknown): CircuitRow | null {
  if (!isRecord(value)) return null;
  const { position, id, name, lapTime, algorithm, trackId, generation, ancestor } = value;
  if (!isWhole(position, 1) || !isText(id) || !isText(name) || !isNumber(lapTime)) return null;
  if (!isAlgorithm(algorithm) || !isText(trackId) || !isWhole(generation, 1)) return null;
  return withAncestor<CircuitRow>({ position, id, name, lapTime, algorithm, trackId, generation }, ancestor);
}

/** One circuit's time, with a lap exactly when it completed. Any circuit: another version may race others. */
function resultFrom(value: unknown): CircuitResult | null {
  if (!isRecord(value)) return null;
  const { trackId, completed, lapTime, distance } = value;
  if (!isText(trackId) || typeof completed !== 'boolean' || !isNumber(distance)) return null;
  if (lapTime !== null && !isNumber(lapTime)) return null;
  if (completed !== (lapTime !== null)) return null;
  return { trackId, completed, lapTime, distance };
}

function publicPilotFrom(value: Record<string, unknown>): PublicPilot | null {
  const { id, name, brainVersion, algorithm, trackId, generation, submittedAt, results, completed, meanGap, ancestor } = value;
  if (!isText(id) || !isText(name) || !isText(brainVersion) || !isAlgorithm(algorithm) || !isText(trackId) || !isWhole(generation, 1)) return null;
  if (!isText(submittedAt) || !Array.isArray(results) || !isWhole(completed, 0) || (meanGap !== null && !isNumber(meanGap))) return null;
  const times: CircuitResult[] = [];
  for (const entry of results) {
    const result = resultFrom(entry);
    if (!result) return null;
    times.push(result);
  }
  return withAncestor<PublicPilot>({ id, name, brainVersion, algorithm, trackId, generation, submittedAt, results: times, completed, meanGap }, ancestor);
}

/** The answer to a send: a token exactly when it is no duplicate, since a copy belongs to its first sender. */
function submitResultOf(body: unknown): RankingOutcome<SubmitResult> {
  if (!isRecord(body) || !isRecord(body.pilot)) return fail('unavailable');
  const pilot = publicPilotFrom(body.pilot);
  const { position, duplicate, editToken } = body;
  if (!pilot || (position !== null && !isWhole(position, 1)) || typeof duplicate !== 'boolean') return fail('unavailable');
  const token = duplicate ? (editToken === null ? null : undefined) : isText(editToken) && editToken !== '' ? editToken : undefined;
  if (token === undefined) return fail('unavailable');
  return ok({ pilot, position, duplicate, editToken: token });
}
