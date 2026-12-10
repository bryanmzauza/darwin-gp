/**
 * The ranking server's settings, read once at the start from its options and environment. Every
 * setting is checked here, so that a wrong one stops the server with a clear message instead of
 * leaving it running in a way nobody asked for.
 */

export interface ServerConfig {
  port: number;
  /** The folder that keeps ranking.json. */
  dataDir: string;
  /** The exact origins whose pages may call the API; 'localhost', in dev, for any page served from this machine. */
  allowedOrigins: readonly string[] | 'localhost';
  /** Who presents it is the administrator; null when ADMIN_TOKEN is unset, and then nobody is. */
  adminToken: string | null;
  /** Whether the client's address is the one the proxy in front wrote in X-Forwarded-For. */
  trustProxy: boolean;
  /** Worker threads that race the drivers sent. */
  workers: number;
  /** Drivers that may wait for a worker before the server says it is busy. */
  queueLimit: number;
  /** The address it listens on; null for every interface. */
  host: string | null;
}

const DEFAULT_PORT = 8787;
const DEV_DATA_DIR = '.cache/server-data';
/** 16 waiting with 2 workers is about 12 s in the worst case, below the page's 30 s for a send. */
const QUEUE_LIMIT = 16;
/** The IPv4 loopback address, written out: a proxy pointed at it finds it whatever `localhost` resolves to. */
const LOOPBACK = '127.0.0.1';
/** Long enough that guessing it is hopeless; visible ASCII, so that it travels in a header as typed. */
const ADMIN_TOKEN = /^[\x21-\x7e]{24,}$/;

/**
 * The settings in `argv` (process.argv: `--dev` is the only option) and `env`, or what is wrong with
 * them. `--dev` gives a port, a data folder and the origins of this machine, and the environment
 * still wins where it is set; without it, DATA_DIR and ALLOWED_ORIGINS are required.
 */
export function readConfig(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  cores: number,
): ServerConfig | { error: string } {
  const options = argv.slice(2);
  const unknown = options.find((option) => option !== '--dev');
  // A mistyped --dev would otherwise ask for the production settings, or start without dev's.
  if (unknown !== undefined) return { error: `unknown option ${unknown} (the only option is --dev)` };
  const dev = options.includes('--dev');
  // An empty variable, as a service file may leave one, is an unset one.
  const value = (name: string): string | undefined => (env[name] === '' ? undefined : env[name]);

  const portText = value('PORT');
  const port = portText === undefined ? DEFAULT_PORT : /^[0-9]{1,5}$/.test(portText) ? Number(portText) : NaN;
  if (!(port >= 1 && port <= 65535)) return { error: `PORT must be a whole number from 1 to 65535, not ${JSON.stringify(portText)}` };

  const dataDir = value('DATA_DIR') ?? (dev ? DEV_DATA_DIR : undefined);
  if (dataDir === undefined) return { error: 'DATA_DIR is required (the folder that keeps ranking.json)' };

  const origins = readOrigins(value('ALLOWED_ORIGINS'));
  if (typeof origins === 'object' && 'error' in origins) return origins;
  const allowedOrigins = origins ?? (dev ? 'localhost' : undefined);
  if (allowedOrigins === undefined) {
    return { error: 'ALLOWED_ORIGINS is required (comma-separated origins, e.g. https://exemplo.com.br)' };
  }

  const adminToken = value('ADMIN_TOKEN') ?? null;
  if (adminToken !== null && !ADMIN_TOKEN.test(adminToken)) {
    return { error: 'ADMIN_TOKEN must be at least 24 visible ASCII characters with no spaces (e.g. openssl rand -hex 32), or unset' };
  }

  const trustProxy = value('TRUST_PROXY');
  if (trustProxy !== undefined && trustProxy !== '1') return { error: `TRUST_PROXY must be 1 or unset, not ${JSON.stringify(trustProxy)}` };

  // One core is left to the thread that answers requests; more than two workers gain little here.
  const spare = Math.floor(cores) - 1;
  const workers = Math.min(2, Math.max(1, Number.isFinite(spare) ? spare : 1));

  // Behind a proxy, the address the limits count is one a header names, so only the proxy, on this
  // machine, may reach the port: anyone else could name a new address with every request. In dev,
  // nothing outside this machine needs it. Otherwise every interface, and each connection's own
  // address is the one counted, which nobody can forge.
  const host = dev || trustProxy === '1' ? LOOPBACK : null;

  return { port, dataDir, allowedOrigins, adminToken, trustProxy: trustProxy === '1', workers, queueLimit: QUEUE_LIMIT, host };
}

/**
 * The origins listed in ALLOWED_ORIGINS, undefined when it lists none, or the first that is not an
 * origin. A browser sends its page's origin as scheme, host and port only: an entry with a path or
 * a trailing slash would never match one, and the page would fail with no word as to why.
 */
function readOrigins(text: string | undefined): readonly string[] | undefined | { error: string } {
  const entries = (text ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) return undefined;
  for (const entry of entries) {
    let origin: string | null = null;
    try {
      const url = new URL(entry);
      if (url.protocol === 'http:' || url.protocol === 'https:') origin = url.origin;
    } catch {
      // Not a URL at all: refused below.
    }
    if (origin !== entry) {
      return { error: `ALLOWED_ORIGINS has ${JSON.stringify(entry)}, not an origin such as https://exemplo.com.br (no path, no trailing slash)` };
    }
  }
  return entries;
}
