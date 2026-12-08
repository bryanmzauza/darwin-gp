import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shortcutFor } from '../src/ui/shortcuts';

const on = (tagName: string) => ({ tagName, isContentEditable: false });
const body = on('BODY');
const none = { ctrl: false, alt: false, meta: false };
/** Every key that does something on the page, Shift's capital F included. */
const KEYS = ['1', '2', '3', '4', '5', ' ', 'f', 'F', 'Escape'];

describe('keyboard shortcuts', () => {
  it('maps 1 to 5 to the camera buttons, in order', () => {
    for (const index of [0, 1, 2, 3, 4] as const) {
      assert.deepEqual(shortcutFor(String(index + 1), body, none), { kind: 'view', index });
    }
  });

  it('maps space to pause, F to full screen and Escape back to the leader', () => {
    assert.deepEqual(shortcutFor(' ', body, none), { kind: 'pause' });
    assert.deepEqual(shortcutFor('f', body, none), { kind: 'fullscreen' });
    assert.deepEqual(shortcutFor('F', body, none), { kind: 'fullscreen' });
    assert.deepEqual(shortcutFor('Escape', body, none), { kind: 'unfollow' });
    for (const key of ['6', 'a', 'Enter']) assert.equal(shortcutFor(key, body, none), null, key);
  });

  it('ignores keys typed into a form field or with Ctrl, Alt or Meta', () => {
    const fields = [on('INPUT'), on('SELECT'), on('TEXTAREA'), { tagName: 'DIV', isContentEditable: true }];
    for (const target of fields) {
      for (const key of KEYS) assert.equal(shortcutFor(key, target, none), null, `${JSON.stringify(key)} in ${target.tagName}`);
    }
    for (const modifier of ['ctrl', 'alt', 'meta'] as const) {
      for (const key of KEYS) assert.equal(shortcutFor(key, body, { ...none, [modifier]: true }), null, `${modifier} + ${JSON.stringify(key)}`);
    }
  });

  it('leaves the space bar to a focused button or link', () => {
    for (const tag of ['BUTTON', 'A', 'SUMMARY']) assert.equal(shortcutFor(' ', on(tag), none), null, tag);
    assert.deepEqual(shortcutFor('1', on('BUTTON'), none), { kind: 'view', index: 0 });
  });

  it('pauses on a button that a mouse click left focused', () => {
    for (const tag of ['BUTTON', 'A', 'SUMMARY']) assert.deepEqual(shortcutFor(' ', on(tag), none, false), { kind: 'pause' }, tag);
    assert.equal(shortcutFor(' ', on('INPUT'), none, false), null);
  });
});
