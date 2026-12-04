import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseOverrides } from '../scripts/overrides';

describe('benchmark overrides', () => {
  it('reads booleans and enums', () => {
    assert.deepEqual(parseOverrides('positionSensors=true,memory=cells'), { positionSensors: true, memory: 'cells' });
    assert.deepEqual(parseOverrides(''), {});
    assert.deepEqual(parseOverrides('controls=pedals'), { controls: 'pedals' });
  });
  it('reads the noise level, from 0 to 0.2', () => {
    assert.deepEqual(parseOverrides('noise=0.05'), { noise: 0.05 });
    assert.deepEqual(parseOverrides('noise=0'), { noise: 0 });
    assert.deepEqual(parseOverrides('noise=0.2'), { noise: 0.2 });
  });
  it('refuses unknown keys and values', () => {
    assert.throws(() => parseOverrides('hidden=20'));
    assert.throws(() => parseOverrides('memory=lstm'));
    assert.throws(() => parseOverrides('positionSensors=sim'));
    assert.throws(() => parseOverrides('controls=joystick'));
    assert.throws(() => parseOverrides('noise=-1'));
    assert.throws(() => parseOverrides('noise=0.5'));
    assert.throws(() => parseOverrides('noise=muito'));
    assert.throws(() => parseOverrides('noise='));
  });
});
