import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseOverrides } from '../scripts/overrides';

describe('benchmark overrides', () => {
  it('reads booleans and enums', () => {
    assert.deepEqual(parseOverrides('positionSensors=true,memory=cells'), { positionSensors: true, memory: 'cells' });
    assert.deepEqual(parseOverrides(''), {});
    assert.deepEqual(parseOverrides('controls=pedals'), { controls: 'pedals' });
  });
  it('refuses unknown keys and values', () => {
    assert.throws(() => parseOverrides('hidden=20'));
    assert.throws(() => parseOverrides('memory=lstm'));
    assert.throws(() => parseOverrides('positionSensors=sim'));
    assert.throws(() => parseOverrides('controls=joystick'));
  });
});
