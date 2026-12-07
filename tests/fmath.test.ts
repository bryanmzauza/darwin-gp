import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { atan, atan2, cos, exp, hypot, log, pow, sin, sincos, tan } from '../src/core/fmath';

const POINTS = 200_000;
const LIMIT = 1e-12;
const show = (value: number) => (Object.is(value, -0) ? '-0' : String(value));

/** Largest error of `ours` against `theirs` over POINTS evenly spaced arguments in [from, to]. */
function worst(ours: (x: number) => number, theirs: (x: number) => number, from: number, to: number, relative: boolean) {
  let error = 0;
  let at = from;
  for (let i = 0; i < POINTS; i++) {
    const x = from + ((to - from) * i) / (POINTS - 1);
    const expected = theirs(x);
    const e = relative ? Math.abs(ours(x) / expected - 1) : Math.abs(ours(x) - expected);
    // Written this way so that a NaN error is kept, and fails the test.
    if (!(e <= error)) {
      error = e;
      at = x;
    }
  }
  return { error, at };
}

type Sweep = [name: string, ours: (x: number) => number, theirs: (x: number) => number, from: number, to: number, kind: 'abs' | 'rel'];

/** The ranges the simulation and the optimisers feed each function. */
const used: Sweep[] = [
  ['sin: ten turns of heading', sin, Math.sin, -64, 64, 'abs'],
  ['cos: ten turns of heading', cos, Math.cos, -64, 64, 'abs'],
  ['sin: steering, slope and banking', sin, Math.sin, -0.5, 0.5, 'abs'],
  ['cos: steering, slope and banking', cos, Math.cos, -0.5, 0.5, 'abs'],
  ['tan: slope, steering and the peak slip', tan, Math.tan, -1.5, 1.5, 'abs'],
  ['atan: slip angles and slopes', atan, Math.atan, -2, 2, 'abs'],
  ['atan: a car sliding sideways', atan, Math.atan, -300, 300, 'abs'],
  ['exp: step sizes', exp, Math.exp, -10, 10, 'rel'],
  ['log: uniform draws', log, Math.log, 2 ** -32, 1, 'abs'],
  ['log: the smallest draws', log, Math.log, 2 ** -32, 2 ** -20, 'abs'],
  ['log: rank weights', log, Math.log, 1, 100, 'abs'],
  ['pow: 2 to the y', (y) => pow(2, y), (y) => Math.pow(2, y), -2, 1, 'rel'],
  ['pow: x to the 1.5', (x) => pow(x, 1.5), (x) => Math.pow(x, 1.5), 0.01, 100, 'rel'],
  ['hypot: metres', (x) => hypot(x, 3.7), (x) => Math.hypot(x, 3.7), -2000, 2000, 'rel'],
  ['hypot: centimetres', (x) => hypot(x, 0.37 * x + 1), (x) => Math.hypot(x, 0.37 * x + 1), -1e6, 1e6, 'rel'],
];

/** Far outside those ranges: whatever a broken car or a strange track feeds still gets a sound answer. */
const everywhere: Sweep[] = [
  ['exp from underflow to overflow', exp, Math.exp, -700, 700, 'rel'],
  ['atan of 10^e', (e) => atan(10 ** e), (e) => Math.atan(10 ** e), -300, 300, 'abs'],
  ['atan of -10^e', (e) => atan(-(10 ** e)), (e) => Math.atan(-(10 ** e)), -300, 300, 'abs'],
  ['log of 10^e', (e) => log(10 ** e), (e) => Math.log(10 ** e), -300, 300, 'abs'],
  ['hypot of 10^e', (e) => hypot(10 ** e, 0.731 * 10 ** e), (e) => Math.hypot(10 ** e, 0.731 * 10 ** e), -150, 150, 'rel'],
];

describe('deterministic maths', () => {
  for (const [name, ours, theirs, from, to, kind] of [...used, ...everywhere]) {
    it(`${name}: within 1e-12 of Math over [${from}, ${to}]`, () => {
      const { error, at } = worst(ours, theirs, from, to, kind === 'rel');
      assert.ok(error <= LIMIT, `${kind} error ${error} at ${at}`);
    });
  }

  it('tan keeps 1e-12 relative right up to its poles, where the Cauchy draw reaches', () => {
    let error = 0;
    for (let i = 0; i < POINTS; i++) {
      const u = (Math.floor((i / POINTS) * 2 ** 32) + 1) / 2 ** 32; // rng.next() gives k / 2^32
      if (u === 0.5) continue; // tan is 0 there: nothing to divide by
      const x = Math.PI * (u - 0.5);
      error = Math.max(error, Math.abs(tan(x) / Math.tan(x) - 1));
    }
    assert.ok(error <= LIMIT, `relative error ${error}`);
    const edge = Math.PI * (0 - 0.5); // rng.next() === 0
    assert.ok(Math.abs(tan(edge) / Math.tan(edge) - 1) <= LIMIT, `at the pole: ${tan(edge)}`);
  });

  it('atan2 agrees with Math.atan2 all the way round, from a millimetre to a kilometre', () => {
    let error = 0;
    for (let i = 0; i < POINTS; i++) {
      const angle = -Math.PI + (2 * Math.PI * i) / (POINTS - 1);
      const radius = 10 ** ((i % 7) - 3);
      const y = radius * Math.sin(angle);
      const x = radius * Math.cos(angle);
      error = Math.max(error, Math.abs(atan2(y, x) - Math.atan2(y, x)));
    }
    assert.ok(error <= LIMIT, `error ${error}`);
  });

  it('atan2 treats signed zeros, the four quadrants and infinities exactly as Math.atan2', () => {
    const values = [0, -0, 1, -1, 2.5, -2.5, Infinity, -Infinity, NaN];
    for (const y of values) {
      for (const x of values) {
        const ours = atan2(y, x);
        const theirs = Math.atan2(y, x);
        const what = `atan2(${show(y)}, ${show(x)}) = ${show(ours)}, Math gives ${show(theirs)}`;
        if (y === 0 || x === 0 || !Number.isFinite(y) || !Number.isFinite(x)) assert.ok(Object.is(ours, theirs), what);
        else assert.ok(Math.abs(ours - theirs) <= LIMIT && Math.sign(ours) === Math.sign(theirs), what);
      }
    }
  });

  it('answers NaN, infinities, signed zeros and extremes as Math does', () => {
    const values = [NaN, Infinity, -Infinity, 0, -0, 1, -1, 2, -2, 0.5, -0.5, 3, -3, 1e300, -1e300, 5e-324];
    const same = (ours: number, theirs: number, what: string) => {
      const exact = Number.isNaN(theirs) || !Number.isFinite(theirs) || theirs === 0 || theirs === 1;
      assert.ok(exact ? Object.is(ours, theirs) : Math.abs(ours / theirs - 1) <= LIMIT, `${what} = ${show(ours)}, Math gives ${show(theirs)}`);
    };
    for (const v of values) {
      // Past 1.6 million radians the angle is only folded, not reduced exactly (see the last test).
      if (Math.abs(v) !== 1e300) {
        same(sin(v), Math.sin(v), `sin(${show(v)})`);
        same(cos(v), Math.cos(v), `cos(${show(v)})`);
        same(tan(v), Math.tan(v), `tan(${show(v)})`);
      }
      same(atan(v), Math.atan(v), `atan(${show(v)})`);
      same(exp(v), Math.exp(v), `exp(${show(v)})`);
      same(log(v), Math.log(v), `log(${show(v)})`);
      for (const w of values) {
        same(pow(v, w), Math.pow(v, w), `pow(${show(v)}, ${show(w)})`);
        same(hypot(v, w), Math.hypot(v, w), `hypot(${show(v)}, ${show(w)})`);
      }
    }
  });

  it('sin and cos keep 1e-12 for a heading of a million radians', () => {
    for (const [name, ours, theirs] of [['sin', sin, Math.sin], ['cos', cos, Math.cos]] as const) {
      const { error, at } = worst(ours, theirs, -1e6, 1e6, false);
      assert.ok(error <= LIMIT, `${name}: error ${error} at ${at}`);
    }
    // The hardest arguments for the reduction: right next to a multiple of a quarter turn.
    let error = 0;
    for (let k = 1; k < 636_000; k += 7) {
      for (const offset of [0, 1e-9, -1e-9]) {
        const x = k * (Math.PI / 2) + offset;
        error = Math.max(error, Math.abs(sin(x) - Math.sin(x)), Math.abs(cos(x) - Math.cos(x)));
      }
    }
    assert.ok(error <= LIMIT, `error ${error} next to a quarter turn`);
  });

  it('sin and cos stay between -1 and 1 for any finite angle, however large', () => {
    for (const x of [2e6, -2e6, 1e9, 1e15, 1e22, 1e300, -1e300]) {
      for (const value of [sin(x), cos(x)]) assert.ok(value >= -1 && value <= 1, `${x}: ${value}`);
    }
  });

  it('sincos gives the very bits of sin and cos', () => {
    const out = new Float64Array(2);
    const check = (x: number) => {
      sincos(x, out);
      // Object.is, not ===: −0 must come back as −0, and NaN as NaN.
      if (!Object.is(out[0], sin(x)) || !Object.is(out[1], cos(x))) {
        assert.fail(`sincos(${show(x)}) gives ${show(out[0])}, ${show(out[1])}; sin and cos give ${show(sin(x))}, ${show(cos(x))}`);
      }
    };
    for (const [from, to] of [[-64, 64], [-1e6, 1e6]] as const) {
      for (let i = 0; i < POINTS; i++) check(from + ((to - from) * i) / (POINTS - 1));
    }
    // The sixteen values of the NaN and infinities test, the huge ones included: whatever sin and cos
    // answer there, sincos must answer too.
    for (const x of [NaN, Infinity, -Infinity, 0, -0, 1, -1, 2, -2, 0.5, -0.5, 3, -3, 1e300, -1e300, 5e-324]) check(x);
  });
});
