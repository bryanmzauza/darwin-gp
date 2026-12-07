import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { referenceHash, type GoldenFixture } from '../scripts/goldenRun';
import { circuits } from '../src/core/tracks';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));

// The golden driver never reaches top gear or hot tyres; the reference driver, near the limit on
// every circuit, does, so a change there fails here.
describe('golden reference driver', () => {
  it('drives the reference driver three laps on every circuit exactly as recorded', () => {
    const ids = circuits.map((circuit) => circuit.id);
    assert.deepEqual(Object.keys(fixture.reference), ids);
    for (const id of ids) assert.equal(referenceHash(id), fixture.reference[id], id);
  });
});
