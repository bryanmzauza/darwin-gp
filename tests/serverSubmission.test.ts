import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { GoldenFixture } from '../scripts/goldenRun';
import { parseSubmission, type Submission } from '../server/submission';
import { defaultConfig } from '../src/core/config';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import type { RankingError } from '../src/core/rankingProtocol';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = decodeGenome(fixture.genome, genomeSize(netShape(cfg)))!;

const valid = {
  genome: fixture.genome,
  brainVersion: BRAIN_VERSION,
  algorithm: 'es',
  trackId: 'spielberg',
  generation: 40,
  name: 'Lince Sereno 9',
};

/** A valid body with some fields changed; a field set to undefined is left out. */
const body = (changes: Record<string, unknown> = {}) => JSON.stringify({ ...valid, ...changes });

/** The golden genome with one weight changed. */
function goldenWith(index: number, value: number): string {
  const genome = golden.slice();
  genome[index] = value;
  return encodeGenome(genome);
}

function accepted(text: string): Submission {
  const result = parseSubmission(text, cfg);
  assert.ok(!('error' in result), `refused with ${'error' in result ? result.error : ''}`);
  return result;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

describe('submission check', () => {
  it('reads a valid submission', () => {
    const submission = accepted(body({ ancestorId: 'Ab3_-xYz0123' }));
    assert.equal(submission.genomeText, fixture.genome);
    assert.match(submission.hash, /^[0-9a-f]{64}$/);
    // The weights' bytes, not the text that carries them.
    assert.equal(submission.hash, sha256(Buffer.from(fixture.genome, 'base64')));
    assert.notEqual(submission.hash, sha256(fixture.genome));
    assert.deepEqual(submission.genome, golden);
    assert.equal(submission.brainVersion, BRAIN_VERSION);
    assert.equal(submission.algorithm, 'es');
    assert.equal(submission.trackId, 'spielberg');
    assert.equal(submission.generation, 40);
    assert.equal(submission.name, 'Lince Sereno 9');
    assert.equal(submission.ancestorId, 'Ab3_-xYz0123');

    // Optional fields left out, the edges of each rule, and a field nobody asked for.
    const bare = accepted(body({ name: undefined, trackId: 'seed-123456789', generation: 1, results: [] }));
    assert.equal(bare.name, null);
    assert.equal('ancestorId' in bare, false);
    assert.equal('results' in bare, false);
    assert.equal(bare.trackId, 'seed-123456789');
    assert.equal(accepted(body({ generation: 10_000_000 })).generation, 10_000_000);
    for (const algorithm of ['random', 'hill', 'genetic', 'es', 'de']) assert.equal(accepted(body({ algorithm })).algorithm, algorithm);
    // The name is only bounded here: one the name rules refuse is replaced later, not refused.
    assert.equal(accepted(body({ name: 'x'.repeat(200) })).name, 'x'.repeat(200));
    assert.equal(accepted(body({ name: '<b>x</b>' })).name, '<b>x</b>');
  });

  it('refuses every malformed submission with its error code', () => {
    const cases: Array<[string, string, RankingError]> = [
      ['broken JSON', '{', 'bad-json'],
      ['an array', '[]', 'bad-json'],
      ['null', 'null', 'bad-json'],
      ['a string', '"genome"', 'bad-json'],
      ['a number', '42', 'bad-json'],
      ['an empty body', '', 'bad-json'],
      ['generation 0', body({ generation: 0 }), 'bad-field'],
      ['generation -1', body({ generation: -1 }), 'bad-field'],
      ['generation 1.5', body({ generation: 1.5 }), 'bad-field'],
      ['generation 1e300', body({ generation: 1e300 }), 'bad-field'],
      ['generation 10 000 001', body({ generation: 10_000_001 }), 'bad-field'],
      ['generation as text', body({ generation: '40' }), 'bad-field'],
      ['no generation', body({ generation: undefined }), 'bad-field'],
      ['an unknown algorithm', body({ algorithm: 'cmaes' }), 'bad-field'],
      ['no algorithm', body({ algorithm: undefined }), 'bad-field'],
      ['a path for a circuit', body({ trackId: '../etc' }), 'bad-field'],
      ['a seed without a number', body({ trackId: 'seed-' }), 'bad-field'],
      ['a seed of ten digits', body({ trackId: 'seed-1234567890' }), 'bad-field'],
      ['a circuit in capitals', body({ trackId: 'MONZA' }), 'bad-field'],
      ['a short ancestor id', body({ ancestorId: 'x' }), 'bad-field'],
      ['an ancestor id with a slash', body({ ancestorId: 'abc/defghijk' }), 'bad-field'],
      ['an ancestor id as a number', body({ ancestorId: 123456789012 }), 'bad-field'],
      ['a name of 201 characters', body({ name: 'x'.repeat(201) }), 'bad-field'],
      ['a name as a number', body({ name: 7 }), 'bad-field'],
      ['a genome as a number', body({ genome: 7 }), 'bad-field'],
      ['no genome', body({ genome: undefined }), 'bad-field'],
      ['no brain version', body({ brainVersion: undefined }), 'bad-field'],
      ['the brain version as a number', body({ brainVersion: 2 }), 'bad-field'],
      ['an old brain version', body({ brainVersion: '1' }), 'old-version'],
      ['a genome of 337 weights', body({ genome: encodeGenome(golden.slice(0, 337)) }), 'bad-genome'],
      ['a NaN weight', body({ genome: goldenWith(0, NaN) }), 'bad-genome'],
      ['a weight of 51', body({ genome: goldenWith(0, 51) }), 'bad-genome'],
      ['a genome that is not base64', body({ genome: 'abc' }), 'bad-genome'],
      // In the order of the checks: the fields, then the version, then the genome.
      ['an old version with a bad field', body({ brainVersion: '1', generation: 0 }), 'bad-field'],
      ['an old version with a bad genome', body({ brainVersion: '1', genome: 'abc' }), 'old-version'],
    ];
    for (const [label, text, error] of cases) assert.deepEqual(parseSubmission(text, cfg), { error }, label);
  });

  it('gives one hash to one genome, whatever zero it holds', () => {
    const zero = goldenWith(3, 0);
    const negativeZero = goldenWith(3, -0);
    // The two texts differ: only the hash sees them as one genome.
    assert.notEqual(zero, negativeZero);
    const hash = accepted(body({ genome: zero })).hash;
    assert.equal(accepted(body({ genome: negativeZero })).hash, hash);
    assert.notEqual(accepted(body({ genome: goldenWith(3, 0.5) })).hash, hash);
    assert.notEqual(accepted(body()).hash, hash);
  });
});
