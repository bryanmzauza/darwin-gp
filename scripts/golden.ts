/**
 * The golden race of tests/golden.test.ts, with the circuits' hashes and the reference driver's
 * laps of tests/golden-reference.test.ts.
 *
 *   npm run golden                              compares today's race with the stored one
 *   npm run golden -- --write                   stores it again (needs a new BRAIN_VERSION if it changed)
 *   npm run golden -- --write --genome <file>   starts from another driver: { trackId, genome, origin }
 *
 * The tests only read tests/fixtures/golden.json; this is the one thing that writes it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureFixture, nextFixture, sameFixture, type GoldenFixture } from './goldenRun';

const path = fileURLToPath(new URL('../tests/fixtures/golden.json', import.meta.url));
const args = process.argv.slice(2);
const write = args.includes('--write');
const genomeFile = args.includes('--genome') ? args[args.indexOf('--genome') + 1] : null;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// Without this check a bare --genome would quietly fall back on the stored driver.
if (genomeFile !== null && (genomeFile === undefined || genomeFile.startsWith('--'))) fail('--genome needs a file: { trackId, genome, origin }');

const previous: GoldenFixture | null = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
const source: { trackId?: string; genome?: string; origin?: string } | null = genomeFile ? JSON.parse(readFileSync(genomeFile, 'utf8')) : previous;
if (!source) fail(`no ${path}: pass --write --genome <file>`);
const { trackId, genome, origin } = source;
if (!trackId || !genome || !origin) {
  const missing = Object.entries({ trackId, genome, origin }).filter(([, value]) => !value);
  fail(`${genomeFile ?? path} has no ${missing.map(([key]) => key).join(', ')}`);
}

let measured: GoldenFixture;
try {
  measured = measureFixture(genome, trackId, origin);
} catch (error) {
  fail((error as Error).message);
}
const { genome: _genome, ...shown } = measured;
console.log(JSON.stringify(shown, null, 2));

if (write) {
  let stored: GoldenFixture;
  try {
    stored = nextFixture(previous, measured);
  } catch (error) {
    fail((error as Error).message);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(stored, null, 2) + '\n');
  console.log(`written to ${path}`);
} else {
  if (previous === null || !sameFixture(previous, measured)) fail('DIFFERENT from the stored race');
  console.log('same as the stored race');
}
