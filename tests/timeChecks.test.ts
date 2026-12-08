import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { genomeFromBase64, type GoldenFixture } from '../scripts/goldenRun';
import { defaultConfig } from '../src/core/config';
import { CHECK_TRACK_IDS, evaluatePilot, type CircuitResult } from '../src/core/evaluation';
import { genomeSize } from '../src/core/network';
import { netShape } from '../src/core/simulation';
import { CHECK_CHUNK, TimeChecks, type CheckListener } from '../src/ui/timeChecks';

const fixture: GoldenFixture = JSON.parse(readFileSync(new URL('./fixtures/golden.json', import.meta.url), 'utf8'));
const cfg = defaultConfig;
const golden = genomeFromBase64(fixture.genome);
/** All weights at zero: the car drives straight on and leaves each track within a few hundred steps. */
const zeros = () => new Float32Array(genomeSize(netShape(cfg)));

/** A clock that moves on one millisecond every time it is read. */
const fakeClock = () => {
  let time = 0;
  return () => time++;
};

type Event = ['progress', string, number, number] | ['finished', string, CircuitResult[]];

/** A listener that notes every call, in order. */
const recorder = (): { listener: CheckListener; events: Event[] } => {
  const events: Event[] = [];
  return {
    events,
    listener: {
      progress: (id, done, total) => events.push(['progress', id, done, total]),
      finished: (id, results) => events.push(['finished', id, results]),
    },
  };
};

/** Runs the queue until it is empty; a bound, so that a queue that never empties fails instead of hanging. */
const drain = (checks: TimeChecks, budgetMs: number, now: () => number): number => {
  let calls = 0;
  while (checks.pending > 0 && calls < 10_000) {
    checks.run(budgetMs, now);
    calls++;
  }
  assert.equal(checks.pending, 0, 'the queue never emptied');
  return calls;
};

const finishedIds = (events: Event[]) => events.filter((e) => e[0] === 'finished').map((e) => e[1]);

describe('time checks', () => {
  it('gives exactly what evaluatePilot gives, circuit by circuit', () => {
    assert.equal(CHECK_CHUNK, 250);
    const ids = ['spielberg', 'monaco'];
    const { listener, events } = recorder();
    const checks = new TimeChecks(cfg, listener, ids);
    checks.enqueue('a', golden);
    assert.equal(checks.pending, 1);
    const calls = drain(checks, 3, fakeClock());
    assert.deepEqual(events, [
      ['progress', 'a', 1, 2],
      ['progress', 'a', 2, 2],
      ['finished', 'a', evaluatePilot(golden, cfg, ids)],
    ]);
    // Spielberg alone takes fixture.steps steps: slices of three blocks spread it over many calls.
    assert.ok(calls > fixture.steps / (3 * CHECK_CHUNK), `${calls} calls`);
  });

  it('checks pilots one after another, in the order they came', () => {
    const { listener, events } = recorder();
    const checks = new TimeChecks(cfg, listener);
    checks.enqueue('a', zeros());
    checks.enqueue('b', zeros());
    assert.equal(checks.pending, 2);
    drain(checks, 3, fakeClock());
    const total = CHECK_TRACK_IDS.length;
    const steps = (id: string): Event[] => Array.from({ length: total }, (_, i): Event => ['progress', id, i + 1, total]);
    const results = evaluatePilot(zeros(), cfg);
    assert.deepEqual(events, [...steps('a'), ['finished', 'a', results], ...steps('b'), ['finished', 'b', results]]);
  });

  it('drops a pilot deleted while its times are being checked', () => {
    const { listener, events } = recorder();
    const checks = new TimeChecks(cfg, listener, ['spielberg', 'monaco']);
    checks.enqueue('a', golden);
    checks.enqueue('b', zeros());
    const now = fakeClock();
    // One block of Spielberg, far from the end of its race.
    checks.run(0, now);
    checks.cancel('a');
    assert.equal(checks.pending, 1);
    drain(checks, 3, now);
    assert.deepEqual(finishedIds(events), ['b']);
    assert.ok(events.every((e) => e[1] !== 'a'));
    // Cancelling a pilot that is not waiting changes nothing.
    checks.cancel('a');
    assert.equal(checks.pending, 0);
  });

  it('ignores a pilot already waiting', () => {
    const { listener, events } = recorder();
    const checks = new TimeChecks(cfg, listener, ['monaco']);
    checks.enqueue('a', zeros());
    checks.enqueue('a', zeros());
    assert.equal(checks.pending, 1);
    drain(checks, 3, fakeClock());
    assert.deepEqual(finishedIds(events), ['a']);
  });

  it('always moves forward, even with no time left', () => {
    const { listener, events } = recorder();
    const checks = new TimeChecks(cfg, listener, ['spielberg', 'monaco']);
    checks.enqueue('a', golden);
    const calls = drain(checks, 0, fakeClock());
    assert.deepEqual(finishedIds(events), ['a']);
    // One block per call: Spielberg's race alone needs this many.
    assert.ok(calls >= Math.ceil(fixture.steps / CHECK_CHUNK), `${calls} calls`);
  });
});
