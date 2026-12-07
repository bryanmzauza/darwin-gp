import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ToastQueue } from '../src/ui/toasts';

describe('toasts', () => {
  it('shows at most three, dropping the oldest for a fourth', () => {
    const queue = new ToastQueue();
    for (const [i, at] of [0, 10, 20, 30].entries()) queue.push(`toast ${i + 1}`, at);
    assert.deepEqual(queue.visible(40), ['toast 2', 'toast 3', 'toast 4']);
  });

  it('drops a toast after four seconds', () => {
    const queue = new ToastQueue();
    queue.push('first full lap', 0);
    assert.deepEqual(queue.visible(3999), ['first full lap']);
    assert.deepEqual(queue.visible(4000), []);
  });
});
