import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import { mergeChampions, renderChampions } from '../scripts/championTools';
import { CHAMPIONS, championFor, UNIVERSAL_ID } from '../src/core/champions';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluateCircuit, evaluatePilot } from '../src/core/evaluation';
import { decodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';

const cfg = defaultConfig;
const size = genomeSize(netShape(cfg));

/** The genome an entry ships, read back the way the page reads it. */
function genomeOf(trackId: string, text: string): Float32Array {
  const genome = decodeGenome(text, size);
  assert.ok(genome, `${trackId}: the genome does not read back as ${size} weights`);
  return genome;
}

describe('shipped champions', () => {
  it('ships drivers of this simulator', () => {
    for (const entry of CHAMPIONS) assert.equal(entry.brainVersion, BRAIN_VERSION, `${entry.trackId} was trained for another simulator`);
  });

  it('times each circuit champion to the stored lap, bit for bit', () => {
    for (const entry of CHAMPIONS) {
      if (entry.trackId === UNIVERSAL_ID) continue;
      const result = evaluateCircuit(genomeOf(entry.trackId, entry.genome), cfg, entry.trackId);
      assert.equal(result.completed, true, `${entry.trackId}: no longer finishes`);
      assert.ok(Object.is(result.lapTime, entry.lapTime), `${entry.trackId}: ${result.lapTime} against ${entry.lapTime}`);
    }
  });

  it('lets the universal driver complete 8 of 12, its unseen circuit included', () => {
    for (const entry of CHAMPIONS) {
      if (entry.trackId !== UNIVERSAL_ID) continue;
      assert.equal(entry.lapTime, null);
      assert.ok(entry.holdout !== undefined && CHECK_TRACK_IDS.includes(entry.holdout), `holdout ${entry.holdout} is not a circuit`);
      const results = evaluatePilot(genomeOf(entry.trackId, entry.genome), cfg);
      const completed = results.filter((result) => result.completed).map((result) => result.trackId);
      assert.ok(completed.length >= 8, `completes ${completed.length} of ${results.length}: ${completed.join(', ')}`);
      assert.ok(completed.includes(entry.holdout), `does not complete ${entry.holdout}, the circuit it never saw`);
    }
  });

  it('keeps one entry per circuit, in menu order, the universal driver last', () => {
    const ids = CHAMPIONS.map((entry) => entry.trackId);
    assert.equal(new Set(ids).size, ids.length, `repeated: ${ids.join(', ')}`);
    for (const id of ids) assert.ok(CHECK_TRACK_IDS.includes(id) || id === UNIVERSAL_ID, `${id} is not a circuit`);
    assert.deepStrictEqual(CHAMPIONS, mergeChampions([], CHAMPIONS));
  });

  it('is the file renderChampions writes, byte for byte', () => {
    // The interface the scripts write lives in a string: only this file, type-checked, checks it.
    // Compared with LF line ends, in case a checkout gives the file CRLF.
    const text = readFileSync(new URL('../src/core/champions.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(text, renderChampions(CHAMPIONS));
  });

  it('stays within 40 KB', () => {
    const { size: bytes } = statSync(new URL('../src/core/champions.ts', import.meta.url));
    assert.ok(bytes <= 40000, `${bytes} bytes`);
  });

  it('finds a champion by circuit', () => {
    for (const entry of CHAMPIONS) assert.equal(championFor(entry.trackId), entry);
    assert.equal(championFor('nowhere'), undefined);
  });
});
