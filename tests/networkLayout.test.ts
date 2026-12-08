import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import { inputAtY, inputGroupSizes, inputRows } from '../src/ui/networkLayout';

const groups = inputGroupSizes(defaultConfig, 25);
const rows = inputRows(groups, 600);

/**
 * Where the network view put each input row on a 600 px canvas before the rows moved into their
 * own module, read off that layout by running it once. A literal list, not the formula again, so
 * that a change of the formula shows up here.
 */
const BEFORE = [
  63.344207763671875, 80.63621520996094, 97.92822265625, 115.22023010253906, 132.51223754882812, 149.8042449951172,
  167.09625244140625, 184.3882598876953, 201.68026733398438, 239.72267150878906, 257.0146789550781, 295.0570983886719,
  312.3490905761719, 329.64111328125, 346.93310546875, 364.2251281738281, 381.5171203613281, 419.5595397949219,
  436.8515625, 454.1435546875, 471.4355773925781, 488.7275695800781, 526.7699584960938, 544.06201171875, 561.35400390625,
];

describe('network view rows', () => {
  it('finds the row under the pointer at the centre of each input row', () => {
    assert.deepEqual(groups, [9, 2, 6, 5, 3]);
    assert.equal(rows.y.length, 25);
    for (let i = 0; i < 25; i++) assert.equal(inputAtY(rows, rows.y[i]), i, `row ${i}`);
  });

  it('finds no row between groups or above the first', () => {
    let last = -1;
    for (const size of groups.slice(0, -1)) {
      last += size;
      const between = (rows.y[last] + rows.y[last + 1]) / 2;
      assert.equal(inputAtY(rows, between), null, `between row ${last} and row ${last + 1}`);
    }
    assert.equal(inputAtY(rows, rows.y[0] - rows.pitch), null);
  });

  it('puts the rows where the network view drew them before', () => {
    assert.deepEqual(Array.from(rows.y), BEFORE);
  });

  it('caps a row at 22 px on a tall canvas, the rows centred in it', () => {
    const tall = inputRows(groups, 1200);
    assert.equal(tall.pitch, 22);
    assert.ok(Math.abs(tall.y[1] - tall.y[0] - 22) < 1e-3, `${tall.y[1] - tall.y[0]} px between rows`);
    // As much room above the first group's heading (under the 40 px title) as below the last row (over the 30 px legend).
    const above = tall.y[0] - 22 / 2 - 22 * 0.85 - 40;
    const below = 1200 - 30 - (tall.y[24] + 22 / 2);
    assert.ok(above > 100 && Math.abs(above - below) < 1e-3, `${above} px above, ${below} px below`);
  });
});
