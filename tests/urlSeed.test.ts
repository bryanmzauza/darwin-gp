import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickSeed } from '../src/ui/urlSeed';

/** A draw that must not happen: a seed given in the link is kept as it is. */
const noDraw = () => {
  throw new Error('drew a seed although the link had one');
};

describe('seed from the link', () => {
  it('keeps a seed given in the link', () => {
    assert.deepEqual(pickSeed('7', noDraw), { seed: 7, drawn: false });
    assert.deepEqual(pickSeed('999999999', noDraw), { seed: 999999999, drawn: false });
  });

  it('draws one between 1 and 999 999 when the link has none or a bad one', () => {
    for (const param of [null, '', 'abc', '0', '-3', '2.5', '1e5', '0123', '1234567890']) {
      const label = JSON.stringify(param);
      assert.deepEqual(pickSeed(param, () => 0), { seed: 1, drawn: true }, label);
      assert.deepEqual(pickSeed(param, () => 0.9999999), { seed: 999999, drawn: true }, label);
    }
  });
});
