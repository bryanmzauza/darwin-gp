/**
 * The ranking server. `npm run server` runs it in dev; `npm run build:server` makes the one file a
 * production server runs, `node dist-server/main.js` (see server/README.md).
 *
 * That one file is also each worker thread's code: started as a worker, it only races the drivers
 * it is sent (server/checker.ts); started as the program, it reads its settings and its data,
 * starts the workers and answers HTTP. Imported by a test, it does neither.
 */
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { availableParallelism } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { defaultConfig } from '../src/core/config';
import { MAX_BODY_BYTES } from '../src/core/rankingProtocol';
import { createRng } from '../src/core/rng';
import { createApi, errorResponse, type Api, type ApiResponse } from './api';
import { CheckQueue, serveChecks, workerRun } from './checker';
import { readConfig, type ServerConfig } from './config';
import { FILE_NAME, PilotRecords } from './store';

/**
 * The address a request comes from, for the limits. Behind TRUST_PROXY it is the last one in
 * X-Forwarded-For, the one the proxy wrote: any before it were written by the sender, who can write
 * anything there. Without it, the header is ignored, since anyone can send one.
 */
export function clientIp(remoteAddress: string | undefined, forwardedFor: string | undefined, trustProxy: boolean): string {
  if (trustProxy && forwardedFor !== undefined) {
    const last = forwardedFor.split(',').at(-1)!.trim();
    if (last !== '') return last;
  }
  return remoteAddress ?? 'unknown';
}

const TOO_LARGE = Symbol('too large');

/** The body as text; TOO_LARGE once it passes MAX_BODY_BYTES, the rest unread; null if the client went away. */
function readBody(request: IncomingMessage): Promise<string | typeof TOO_LARGE | null> {
  // A length declared over the limit is refused before a byte of the body is read.
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) return Promise.resolve(TOO_LARGE);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (outcome: string | typeof TOO_LARGE | null) => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('close', onGone);
      resolve(outcome);
    };
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) finish(TOO_LARGE);
      else chunks.push(chunk);
    };
    const onEnd = () => finish(Buffer.concat(chunks).toString('utf8'));
    const onGone = () => finish(null);
    request.on('data', onData);
    request.on('end', onEnd);
    request.on('close', onGone);
  });
}

function send(response: ServerResponse, answer: ApiResponse, close = false): void {
  // The client may have gone while its answer was worked out.
  if (response.destroyed || response.headersSent) return;
  response.writeHead(answer.status, close ? { ...answer.headers, Connection: 'close' } : answer.headers);
  response.end(answer.body);
}

async function serve(request: IncomingMessage, response: ServerResponse, api: Api, config: ServerConfig): Promise<void> {
  const headers: Record<string, string | undefined> = Object.create(null);
  for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value.join(', ') : value;

  const body = await readBody(request);
  if (body === null) return;
  if (body === TOO_LARGE) {
    // The connection closes after the refusal, so the rest of the body is never taken in; what is
    // already on its way is let through and dropped, rather than left to reset the connection
    // before the client reads the answer.
    request.resume();
    send(response, errorResponse('too-large', headers.origin, config), true);
    return;
  }

  let target: URL | null = null;
  try {
    target = new URL(request.url ?? '/', 'http://localhost');
  } catch {
    // Not a path: answered as an unknown one.
  }
  const answer = await api({
    method: request.method ?? '',
    path: target?.pathname ?? '',
    query: target?.searchParams ?? new URLSearchParams(),
    headers,
    body,
    ip: clientIp(request.socket.remoteAddress, headers['x-forwarded-for'], config.trustProxy),
    // Set when the client hangs up before its answer is written. Not the request's own `destroyed`
    // or 'close': those come as soon as the body is read, whoever is still there.
    gone: () => response.destroyed,
  });
  send(response, answer);
}

/** The HTTP server over `api`: it reads each body up to MAX_BODY_BYTES and the client's address. */
export function createHttpServer(api: Api, config: ServerConfig): Server {
  return createServer((request, response) => {
    serve(request, response, api, config).catch((error: unknown) => {
      console.error('ranking: answering a request failed:', error);
      send(response, errorResponse('internal', undefined, config));
    });
  });
}

/** Whether this file is the program Node was started with, rather than one a test imported. */
function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const here = fileURLToPath(import.meta.url);
  // Node starts `node main` as main.js, and leaves the path as it was typed.
  return (extname(entry) === '' ? [entry, `${entry}.js`] : [entry]).some((path) => {
    try {
      const started = realpathSync(resolve(path));
      // Windows paths ignore case, and a drive letter comes in either.
      return process.platform === 'win32' ? here.toLowerCase() === started.toLowerCase() : here === started;
    } catch {
      return false;
    }
  });
}

function stopWith(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

function start(): void {
  const config = readConfig(process.argv, process.env, availableParallelism());
  if ('error' in config) return stopWith(config.error);
  let records: PilotRecords;
  try {
    records = PilotRecords.load(config.dataDir);
  } catch (error) {
    // Never started empty over a file it cannot read: the first write would replace every driver.
    return stopWith((error as Error).message);
  }

  const checks = workerRun(new URL(import.meta.url), config.workers);
  const queue = new CheckQueue(checks.run, config.workers, config.queueLimit);
  const api = createApi({
    records,
    queue,
    config,
    now: () => new Date(),
    random: (bytes) => randomBytes(bytes),
    // Names of drivers sent unnamed differ from one start to the next.
    nameRng: createRng(randomBytes(4).readUInt32LE(0)),
  });
  const server = createHttpServer(api, config);
  const where = config.host === null ? `every interface, port ${config.port}` : `${config.host}:${config.port}`;
  let listening = false;
  server.on('error', (error) => {
    // Once listening, a server that errs may go on answering wrong, health ok and every send a 500:
    // it ends instead, and the service manager starts it again (Restart=on-failure).
    if (listening) {
      console.error(`ranking: the server failed, stopping: ${error.message}`);
      process.exit(1);
    }
    stopWith(`cannot listen on ${where}: ${error.message}`);
    void checks.close();
  });
  server.listen({ port: config.port, ...(config.host === null ? {} : { host: config.host }) }, () => {
    listening = true;
    const count = records.list().length;
    const file = resolve(join(config.dataDir, FILE_NAME));
    console.log(`Darwin GP ranking on ${where}, ${count} driver${count === 1 ? '' : 's'} in ${file}`);
  });

  const stop = (signal: NodeJS.Signals) => {
    console.log(`${signal}: closing the ranking server`);
    // Requests under way are answered, then the workers go; a connection left idle is closed now,
    // and any still open after a while is cut.
    server.close(() => void checks.close());
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 15_000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (!isMainThread) serveChecks(defaultConfig);
else if (isEntry()) start();
