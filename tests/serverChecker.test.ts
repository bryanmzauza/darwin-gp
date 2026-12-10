import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { GoldenFixture } from '../scripts/goldenRun';
import { CheckQueue, inProcessRun, type CheckRun } from '../server/checker';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluatePilot, type CircuitResult } from '../src/core/evaluation';
import { decodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;

/** Results that tell which request they answer. */
const answerTo = (genome: string): CircuitResult[] => [{ trackId: genome, completed: false, lapTime: null, distance: 0 }];

/** A run that starts when asked and ends only when the test says so, counting what runs at once. */
function heldRun() {
  const started: string[] = [];
  const ends = new Map<string, { resolve: (results: CircuitResult[]) => void; reject: (error: Error) => void }>();
  const state = { running: 0, most: 0 };
  const run: CheckRun = (genome) => {
    started.push(genome);
    state.running++;
    state.most = Math.max(state.most, state.running);
    return new Promise<CircuitResult[]>((resolve, reject) => ends.set(genome, { resolve, reject })).finally(() => {
      state.running--;
    });
  };
  const finish = (genome: string) => ends.get(genome)!.resolve(answerTo(genome));
  return { run, started, finish, state };
}

describe('time checks', () => {
  it('gives the same times as evaluatePilot, bit for bit', async () => {
    const golden = decodeGenome(fixture.genome, genomeSize(netShape(cfg)))!;
    const expected = evaluatePilot(golden, cfg);
    const results = await inProcessRun(cfg)(fixture.genome);
    assert.equal(results.length, 12);
    assert.deepEqual(
      results.map((result) => result.trackId),
      CHECK_TRACK_IDS,
    );
    results.forEach((result, i) => {
      const want = expected[i];
      assert.equal(result.completed, want.completed, result.trackId);
      assert.ok(Object.is(result.lapTime, want.lapTime), `${result.trackId}: lap ${result.lapTime} against ${want.lapTime}`);
      assert.ok(Object.is(result.distance, want.distance), `${result.trackId}: ${result.distance} m against ${want.distance} m`);
    });
    // The golden driver completes its own circuit: a lap is really compared.
    assert.ok(results.some((result) => result.completed && result.lapTime !== null));
    // A genome that does not read is refused, never raced.
    await assert.rejects(inProcessRun(cfg)('@@@@'));
    await assert.rejects(inProcessRun(cfg)(fixture.genome.slice(4)));
  });

  it('runs at most the workers given, in order, and refuses beyond the limit', async () => {
    const { run, started, finish, state } = heldRun();
    const queue = new CheckQueue(run, 2, 3);
    const checks = ['a', 'b', 'c', 'd', 'e'].map((genome) => queue.check(genome));
    assert.ok(checks.every((check) => check !== null));
    assert.deepEqual(started, ['a', 'b']);
    assert.equal(queue.waiting, 3);
    assert.equal(queue.check('f'), null);
    assert.equal(queue.waiting, 3);

    finish('a');
    assert.deepEqual(await checks[0], answerTo('a'));
    assert.deepEqual(started, ['a', 'b', 'c']);
    assert.equal(queue.waiting, 2);

    // A free place in the line takes a request again, behind those already waiting.
    const sixth = queue.check('f');
    assert.notEqual(sixth, null);
    assert.equal(queue.waiting, 3);

    // Whichever ends, the next to start is the one that came first.
    finish('c');
    assert.deepEqual(await checks[2], answerTo('c'));
    assert.deepEqual(started, ['a', 'b', 'c', 'd']);
    const rest: Array<[string, Promise<CircuitResult[]> | null]> = [['b', checks[1]], ['d', checks[3]], ['e', checks[4]], ['f', sixth]];
    for (const [genome, check] of rest) {
      finish(genome);
      assert.deepEqual(await check, answerTo(genome));
    }
    assert.deepEqual(started, ['a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(state.most, 2);
    assert.equal(state.running, 0);
    assert.equal(queue.waiting, 0);
  });

  it('passes a failed run on to its caller and goes on with the next', async () => {
    const started: string[] = [];
    const run: CheckRun = (genome) => {
      started.push(genome);
      // One run that throws before it gives a promise, one whose promise is rejected.
      if (genome === 'thrown') throw new Error('thrown at once');
      if (genome === 'rejected') return Promise.reject(new Error('rejected later'));
      return Promise.resolve(answerTo(genome));
    };
    const queue = new CheckQueue(run, 1, 4);
    const checks = ['thrown', 'a', 'rejected', 'b'].map((genome) => queue.check(genome)!);
    assert.equal(queue.waiting, 3);
    // Settled together, so that no rejection waits without a handler.
    const settled = await Promise.allSettled(checks);
    assert.deepEqual(
      settled.map((outcome) => (outcome.status === 'fulfilled' ? outcome.value : (outcome.reason as Error).message)),
      ['thrown at once', answerTo('a'), 'rejected later', answerTo('b')],
    );
    assert.deepEqual(started, ['thrown', 'a', 'rejected', 'b']);
    assert.equal(queue.waiting, 0);

    // The queue is free again: a new request starts at once.
    assert.deepEqual(await queue.check('c'), answerTo('c'));
  });
});
