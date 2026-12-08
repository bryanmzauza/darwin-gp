import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const n = genomeSize(netShape(defaultConfig));

/** The bits of every weight: 0 against -0 shows, where comparing numbers would not. */
const bits = (genome: Float32Array) => new Uint32Array(genome.buffer, genome.byteOffset, genome.length);

/** A genome of zeros with `value` at position 5. */
function withWeight(value: number): Float32Array {
  const genome = new Float32Array(n);
  genome[5] = value;
  return genome;
}

describe('genome codec', () => {
  it("reads the golden fixture's genome to the same bits as the golden script", () => {
    const genome = decodeGenome(fixture.genome, n);
    assert.ok(genome);
    assert.deepEqual(bits(genome), bits(genomeFromBase64(fixture.genome)));
    assert.equal(encodeGenome(genome), fixture.genome);
  });

  it('round-trips any float32, negative zero and subnormals included', () => {
    const genome = Float32Array.from([0, -0, 1.5, -49.999, 50, -50, Math.fround(1e-40), Math.fround(Math.PI)]);
    const back = decodeGenome(encodeGenome(genome), genome.length);
    assert.ok(back);
    assert.equal(back.length, genome.length);
    for (let i = 0; i < genome.length; i++) assert.ok(Object.is(back[i], genome[i]), `position ${i}: ${back[i]} instead of ${genome[i]}`);
  });

  it('refuses a wrong length', () => {
    const text = encodeGenome(new Float32Array(n));
    assert.ok(decodeGenome(text, n));
    assert.equal(decodeGenome(text, n - 1), null);
    assert.equal(decodeGenome(text, n + 1), null);
    assert.equal(decodeGenome('', n), null);
  });

  it('refuses NaN, infinities and weights beyond ±50', () => {
    for (const value of [NaN, Infinity, -Infinity, 50.001, -50.5]) {
      assert.equal(decodeGenome(encodeGenome(withWeight(value)), n), null, String(value));
    }
    for (const value of [50, -50]) {
      assert.equal(decodeGenome(encodeGenome(withWeight(value)), n)?.[5], value, String(value));
    }
  });

  it('refuses text that is not base64', () => {
    assert.equal(decodeGenome('não é base64!', n), null);
    assert.equal(decodeGenome('abc', n), null);
  });
});
