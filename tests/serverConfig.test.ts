import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readConfig, type ServerConfig } from '../server/config';

/** process.argv as Node gives it: the program, the file, then the options. */
const argv = (...options: string[]) => ['node', 'main.js', ...options];

/** Production settings that pass every check; each case changes one. */
const production = { DATA_DIR: '/srv/darwin-gp/dados', ALLOWED_ORIGINS: 'https://exemplo.com.br' };

function accepted(result: ServerConfig | { error: string }): ServerConfig {
  assert.ok(!('error' in result), `refused with ${'error' in result ? result.error : ''}`);
  return result;
}

function refused(result: ServerConfig | { error: string }, mention: string): void {
  assert.ok('error' in result, `accepted, expected an error about ${mention}`);
  assert.ok(result.error.includes(mention), `"${result.error}" does not mention ${mention}`);
}

describe('server configuration', () => {
  it('starts in dev with no environment', () => {
    assert.deepEqual(readConfig(argv('--dev'), {}, 8), {
      port: 8787,
      dataDir: '.cache/server-data',
      allowedOrigins: 'localhost',
      adminToken: null,
      trustProxy: false,
      workers: 2,
      queueLimit: 16,
      host: '127.0.0.1',
    });
    // The rest of the environment still counts in dev, when it is set.
    const set = accepted(
      readConfig(argv('--dev'), { PORT: '9000', DATA_DIR: 'outra', ADMIN_TOKEN: 'fake-admin-token-for-tests', TRUST_PROXY: '1' }, 8),
    );
    assert.equal(set.port, 9000);
    assert.equal(set.dataDir, 'outra');
    assert.equal(set.adminToken, 'fake-admin-token-for-tests');
    assert.equal(set.trustProxy, true);
    assert.equal(set.allowedOrigins, 'localhost');
    assert.deepEqual(accepted(readConfig(argv('--dev'), { ALLOWED_ORIGINS: 'http://exemplo.com.br:5181' }, 8)).allowedOrigins, [
      'http://exemplo.com.br:5181',
    ]);
    // An empty variable is an unset one.
    assert.equal(accepted(readConfig(argv('--dev'), { DATA_DIR: '', PORT: '' }, 8)).dataDir, '.cache/server-data');
  });

  it('requires the data folder and the origins outside dev', () => {
    refused(readConfig(argv(), {}, 8), 'DATA_DIR');
    assert.deepEqual(readConfig(argv(), { DATA_DIR: production.DATA_DIR }, 8), {
      error: 'ALLOWED_ORIGINS is required (comma-separated origins, e.g. https://exemplo.com.br)',
    });
    refused(readConfig(argv(), { ALLOWED_ORIGINS: production.ALLOWED_ORIGINS }, 8), 'DATA_DIR');
    refused(readConfig(argv(), { ...production, ALLOWED_ORIGINS: ' , ' }, 8), 'ALLOWED_ORIGINS is required');

    assert.deepEqual(readConfig(argv(), { ...production, ALLOWED_ORIGINS: 'https://exemplo.com.br, https://www.exemplo.com.br' }, 4), {
      port: 8787,
      dataDir: '/srv/darwin-gp/dados',
      allowedOrigins: ['https://exemplo.com.br', 'https://www.exemplo.com.br'],
      adminToken: null,
      trustProxy: false,
      workers: 2,
      queueLimit: 16,
      host: null,
    });
    assert.deepEqual(accepted(readConfig(argv(), { ...production, ALLOWED_ORIGINS: 'http://localhost:5181' }, 4)).allowedOrigins, [
      'http://localhost:5181',
    ]);
    // A browser's Origin never has a path or a trailing slash: such an entry would never match.
    for (const origin of ['https://exemplo.com.br/', 'https://exemplo.com.br/pagina', 'exemplo.com.br', 'ftp://exemplo.com.br', '*']) {
      refused(readConfig(argv(), { ...production, ALLOWED_ORIGINS: origin }, 4), 'ALLOWED_ORIGINS');
    }
  });

  it('refuses a bad port, a short admin token and a TRUST_PROXY other than 1', () => {
    for (const port of ['0', '65536', 'abc', '80.5', '-1', ' 80', '1e3', '0x50']) {
      refused(readConfig(argv(), { ...production, PORT: port }, 4), 'PORT');
    }
    assert.equal(accepted(readConfig(argv(), { ...production, PORT: '1' }, 4)).port, 1);
    assert.equal(accepted(readConfig(argv(), { ...production, PORT: '65535' }, 4)).port, 65535);

    refused(readConfig(argv(), { ...production, ADMIN_TOKEN: 'x'.repeat(23) }, 4), 'ADMIN_TOKEN');
    refused(readConfig(argv(), { ...production, ADMIN_TOKEN: 'fake admin token with spaces' }, 4), 'ADMIN_TOKEN');
    assert.equal(accepted(readConfig(argv(), { ...production, ADMIN_TOKEN: 'x'.repeat(24) }, 4)).adminToken, 'x'.repeat(24));

    for (const value of ['0', 'true', 'yes', '2']) refused(readConfig(argv(), { ...production, TRUST_PROXY: value }, 4), 'TRUST_PROXY');
    assert.equal(accepted(readConfig(argv(), { ...production, TRUST_PROXY: '1' }, 4)).trustProxy, true);

    // A mistyped --dev would otherwise start a production server, or ask for its settings.
    refused(readConfig(argv('--dve'), {}, 4), '--dve');
  });

  it('listens on the loopback address behind a proxy and in dev, on every interface otherwise', () => {
    // In dev, nothing outside this machine reaches it.
    assert.equal(accepted(readConfig(argv('--dev'), {}, 4)).host, '127.0.0.1');
    // Behind a proxy, only the proxy on this machine reaches it: no one else can write the X-Forwarded-For it trusts.
    assert.equal(accepted(readConfig(argv(), { ...production, TRUST_PROXY: '1' }, 4)).host, '127.0.0.1');
    assert.equal(accepted(readConfig(argv('--dev'), { TRUST_PROXY: '1' }, 4)).host, '127.0.0.1');
    // Without one, the address of each connection is the client's own, and nothing can be forged.
    assert.equal(accepted(readConfig(argv(), production, 4)).host, null);
  });

  it('uses one or two workers', () => {
    const workers = (cores: number) => accepted(readConfig(argv('--dev'), {}, cores)).workers;
    assert.equal(workers(1), 1);
    assert.equal(workers(2), 1);
    assert.equal(workers(3), 2);
    assert.equal(workers(16), 2);
    // Whatever the count of cores says, there is a worker.
    assert.equal(workers(0), 1);
    assert.equal(workers(NaN), 1);
  });
});
