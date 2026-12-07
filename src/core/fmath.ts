/**
 * The transcendental functions of the simulator and the optimisers, built so that every JavaScript
 * engine gives the same answer to the last bit.
 *
 * Math.sin, Math.exp and the like are only required to come close to the true value, and each
 * engine rounds them its own way. A last-bit difference, fed back through thousands of physics
 * steps, puts a car somewhere else, so a genome would lap differently in another browser. The four
 * arithmetic operations and the square root are another matter: IEEE 754 rounds them correctly, so
 * they agree everywhere. This module is built from them alone: + − × ÷, comparisons, Math.sqrt,
 * Math.abs, Math.floor, Math.round, Math.trunc, Math.fround, Math.min and Math.max; besides those,
 * `n & 3` to take the quadrant of a small integer, and one `%` to fold huge angles (the remainder of
 * two doubles is exact). Nothing reads a double through its bits, which would bring the byte order
 * in, and not even Math.PI is used: the module has its own constants.
 *
 * No engine fuses a * b + c into a single operation, so the order written is the order computed.
 * That order is part of the result: rewriting an expression into an equivalent one, such as
 * (a + b) + c into a + (b + c), changes the last bits and with them every result recorded before.
 *
 * Over the ranges the project feeds them, these stay within 4e-15 of Math: in absolute terms for sin,
 * cos, atan and log, in relative terms for exp, pow, hypot and tan. Only the relative bound holds for
 * tan: its absolute error passes 4e-15 already near ±1.5, and towards its poles, which the Cauchy
 * draw reaches, its value runs into the billions, and to −1.6e16 at the draw that lands on the
 * double nearest −π/2 (tests/fmath.test.ts holds them all to 1e-12). Series coefficients are
 * written as divisions evaluated when the module loads, so there is no long decimal to check; every
 * other literal has at most 17 significant digits or is an integer divided by a power of two.
 */

/** The double nearest π (the same value as Math.PI). */
const PI = 3.141592653589793;
const HALF_PI = PI / 2;
const QUARTER_PI = PI / 4;
const TWO_PI = 2 * PI;

// ---------------------------------------------------------------------------------------------------
// sin, cos, tan
// ---------------------------------------------------------------------------------------------------

/*
 * 2π in three parts whose sum carries about 120 bits of it: the top 33 bits, the next 33 bits, and
 * the double nearest what is left. The first two are integers over powers of two, so they are exact.
 */
/** floor(2π × 2^30) / 2^30. */
const TWO_PI_1 = 6746518852 / 1073741824;
/** floor((2π − TWO_PI_1) × 2^63) / 2^63. */
const TWO_PI_2 = 2242054355 / 1073741824 / 8589934592;
/** The double nearest 2π − TWO_PI_1 − TWO_PI_2. */
const TWO_PI_3 = 8.089064995183803e-21;
/** The reduction works in quarter turns; dividing by 4 is exact. */
const Q1 = TWO_PI_1 / 4;
const Q2 = TWO_PI_2 / 4;
const Q3 = TWO_PI_3 / 4;
const INV_QUARTER_TURN = 2 / PI;
/**
 * Q1 has 33 significant bits, so n × Q1 is exact while |n| ≤ 2^20, which holds up to here: about
 * 1 647 099 radians, below which the reduction adds no error. Past it the angle is first folded by
 * the exact remainder of TWO_PI, a double about 2.4e-16 short of 2π, and that shortfall comes back
 * once for every turn folded away. So the error is a step, not a slope that starts at zero: about
 * 6.4e-11 just past this bound, then growing with the angle, to about 3.9e-10 at 1e7 radians. The
 * result never leaves [−1, 1].
 */
const EXACT_RANGE = 1048576 * Q1;

const S3 = -1 / 6;
const S5 = 1 / 120;
const S7 = -1 / 5040;
const S9 = 1 / 362880;
const S11 = -1 / 39916800;
const S13 = 1 / 6227020800;
const S15 = -1 / 1307674368000;

const C2 = -1 / 2;
const C4 = 1 / 24;
const C6 = -1 / 720;
const C8 = 1 / 40320;
const C10 = -1 / 3628800;
const C12 = 1 / 479001600;
const C14 = -1 / 87178291200;

/*
 * Maclaurin kernels for |r| ≤ π/4 (a hair more after reduction), in z = r². Each is summed as two
 * interleaved halves, the odd and the even powers of z, which keeps the chain of dependent
 * operations short. The odd kernel is written r × (1 + …), not r + r × …: only that form gives −0
 * back for −0.
 */
function sinKernel(r: number): number {
  const z = r * r;
  const w = z * z;
  return r * (1 + (z * (S3 + w * (S7 + w * (S11 + w * S15))) + w * (S5 + w * (S9 + w * S13))));
}

function cosKernel(r: number): number {
  const z = r * r;
  const w = z * z;
  return 1 + (z * (C2 + w * (C6 + w * (C10 + w * C14))) + w * (C4 + w * (C8 + w * C12)));
}

/**
 * What `reduce` leaves of its angle, in [−π/4, π/4] or a hair more. `reduce` is its only writer, and
 * nothing may run between a call to `reduce` and the read of `reduced` that follows it: every reader
 * (sin, cos, tan, sincos) copies it on the very next line.
 */
let reduced = 0;

/**
 * Takes the nearest whole number n of quarter turns off x (Cody–Waite: n × 2π/4 is subtracted in
 * three parts, in that order, so the remainder keeps its bits even near a multiple of π/2), leaves
 * the remainder in `reduced` and returns n's quadrant, n mod 4 (also for negative n).
 */
function reduce(x: number): number {
  if (x > EXACT_RANGE || x < -EXACT_RANGE) x %= TWO_PI;
  const n = Math.round(x * INV_QUARTER_TURN);
  reduced = x - n * Q1 - n * Q2 - n * Q3;
  return n & 3;
}

export function sin(x: number): number {
  if (x <= QUARTER_PI && x >= -QUARTER_PI) return sinKernel(x);
  const quadrant = reduce(x);
  const r = reduced;
  return quadrant === 0 ? sinKernel(r) : quadrant === 1 ? cosKernel(r) : quadrant === 2 ? -sinKernel(r) : -cosKernel(r);
}

export function cos(x: number): number {
  if (x <= QUARTER_PI && x >= -QUARTER_PI) return cosKernel(x);
  const quadrant = reduce(x);
  const r = reduced;
  return quadrant === 0 ? cosKernel(r) : quadrant === 1 ? -sinKernel(r) : quadrant === 2 ? -cosKernel(r) : sinKernel(r);
}

/**
 * sin(x) into out[0] and cos(x) into out[1], for the price of one reduction. The two come out of the
 * same reduction, the same kernels and the same signs as sin and cos, so they are those very bits
 * (tests/fmath.test.ts checks): a caller may take either route without changing a result.
 */
export function sincos(x: number, out: Float64Array): void {
  if (x <= QUARTER_PI && x >= -QUARTER_PI) {
    out[0] = sinKernel(x);
    out[1] = cosKernel(x);
    return;
  }
  const quadrant = reduce(x);
  const r = reduced;
  const s = sinKernel(r);
  const c = cosKernel(r);
  if (quadrant === 0) {
    out[0] = s;
    out[1] = c;
  } else if (quadrant === 1) {
    out[0] = c;
    out[1] = -s;
  } else if (quadrant === 2) {
    out[0] = -s;
    out[1] = -c;
  } else {
    out[0] = -c;
    out[1] = s;
  }
}

export function tan(x: number): number {
  if (x <= QUARTER_PI && x >= -QUARTER_PI) return sinKernel(x) / cosKernel(x);
  const quadrant = reduce(x);
  const r = reduced;
  // An odd number of quarter turns swaps sine and cosine: tan(r + π/2) = −cos r / sin r.
  return quadrant === 1 || quadrant === 3 ? -cosKernel(r) / sinKernel(r) : sinKernel(r) / cosKernel(r);
}

// ---------------------------------------------------------------------------------------------------
// atan, atan2
// ---------------------------------------------------------------------------------------------------

const T3 = -1 / 3;
const T5 = 1 / 5;
const T7 = -1 / 7;
const T9 = 1 / 9;
const T11 = -1 / 11;
const T13 = 1 / 13;
const T15 = -1 / 15;
const T17 = 1 / 17;

/** atan for |u| up to about 0.2: Maclaurin up to u^17, interleaved like the sine kernel. */
function atanKernel(u: number): number {
  const z = u * u;
  const w = z * z;
  return u * (1 + (z * (T3 + w * (T7 + w * (T11 + w * T15))) + w * (T5 + w * (T9 + w * (T13 + w * T17)))));
}

const TAN_PI_8 = Math.sqrt(2) - 1;
const TAN_3PI_8 = Math.sqrt(2) + 1;
const PI_8 = PI / 8;
const THREE_PI_8 = 3 * (PI / 8);

/**
 * Small arguments go straight to the series. Larger ones are moved next to the nearest of π/8, π/4,
 * 3π/8 and π/2 by the tangent subtraction formula, atan t = a + atan((t − tan a) / (1 + t tan a)),
 * which leaves the series an argument it converges on quickly. The sign comes back at the end.
 */
export function atan(x: number): number {
  if (x !== x) return x;
  const t = x < 0 ? -x : x;
  if (t < 0.2) return atanKernel(x);
  let r: number;
  if (t < 0.67) r = PI_8 + atanKernel((t - TAN_PI_8) / (1 + t * TAN_PI_8));
  else if (t < 1.5) r = QUARTER_PI + atanKernel((t - 1) / (1 + t));
  else if (t < 5) r = THREE_PI_8 + atanKernel((t - TAN_3PI_8) / (1 + t * TAN_3PI_8));
  else r = HALF_PI + atanKernel(-1 / t);
  return x < 0 ? -r : r;
}

/** The special cases one by one, in the order Math.atan2 settles them, then atan(y / x) moved to x's side. */
export function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  // y = ±0: x's sign (1 / x tells −0 from +0) picks between y itself and ±π.
  if (y === 0) return x > 0 || (x === 0 && 1 / x > 0) ? y : 1 / y > 0 ? PI : -PI;
  if (x === 0) return y > 0 ? HALF_PI : -HALF_PI;
  if (x === Infinity) return y === Infinity ? QUARTER_PI : y === -Infinity ? -QUARTER_PI : y > 0 ? 0 : -0;
  if (x === -Infinity) return y === Infinity ? 3 * QUARTER_PI : y === -Infinity ? -3 * QUARTER_PI : y > 0 ? PI : -PI;
  if (y === Infinity) return HALF_PI;
  if (y === -Infinity) return -HALF_PI;
  const z = atan(y / x);
  return x > 0 ? z : y > 0 ? z + PI : z - PI;
}

// ---------------------------------------------------------------------------------------------------
// exp, log, pow
// ---------------------------------------------------------------------------------------------------

/** floor(ln 2 × 2^32) / 2^32: k × LN2_HI is exact for every k exp can meet. */
const LN2_HI = 2977044471 / 4294967296;
/** The double nearest ln 2 − LN2_HI. */
const LN2_LO = 1.9082149292705877e-10;
const INV_LN2 = 1 / (LN2_HI + LN2_LO);

/** 2^k sits at POW2[k + POW2_ZERO], for k from −1074 to 1023. */
const POW2_ZERO = 1075;
/** Filled by doubling and halving from 1, both exact, down to the smallest subnormal. */
const POW2 = new Float64Array(POW2_ZERO + 1024);
{
  let v = 1;
  for (let k = 0; k <= 1023; k++) {
    POW2[k + POW2_ZERO] = v;
    v *= 2;
  }
  v = 1;
  for (let k = 0; k >= -1074; k--) {
    POW2[k + POW2_ZERO] = v;
    v /= 2;
  }
}

const E2 = 1 / 2;
const E3 = 1 / 6;
const E4 = 1 / 24;
const E5 = 1 / 120;
const E6 = 1 / 720;
const E7 = 1 / 5040;
const E8 = 1 / 40320;
const E9 = 1 / 362880;
const E10 = 1 / 3628800;
const E11 = 1 / 39916800;
const E12 = 1 / 479001600;
const E13 = 1 / 6227020800;

/**
 * x = k ln 2 + r with |r| ≤ ln 2 / 2 (ln 2 subtracted in two parts, like 2π above), e^r by its
 * Maclaurin series up to r^13 in Horner form, then times 2^k from the table. The cut-offs are where
 * Math.exp overflows to infinity and underflows to 0.
 */
export function exp(x: number): number {
  if (x !== x) return x;
  if (x > 709.79) return Infinity;
  if (x < -745.14) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  const p =
    1 +
    r * (1 + r * (E2 + r * (E3 + r * (E4 + r * (E5 + r * (E6 + r * (E7 + r * (E8 + r * (E9 + r * (E10 + r * (E11 + r * (E12 + r * E13))))))))))));
  // Outside [−1022, 1023] the scale goes on in two steps: 2^1024 is not a double, nor is 2^−1075.
  if (k > 1023) return p * POW2[1023 + POW2_ZERO] * POW2[k - 1023 + POW2_ZERO];
  if (k < -1022) return p * POW2[-1022 + POW2_ZERO] * POW2[k + 1022 + POW2_ZERO];
  return p * POW2[k + POW2_ZERO];
}

const SQRT2 = Math.sqrt(2);
const SQRT1_2 = Math.sqrt(0.5);

const L3 = 1 / 3;
const L5 = 1 / 5;
const L7 = 1 / 7;
const L9 = 1 / 9;
const L11 = 1 / 11;
const L13 = 1 / 13;
const L15 = 1 / 15;
const L17 = 1 / 17;

/**
 * x = m × 2^e with m in [√½, √2), found by halving or doubling (both exact) and counting; then
 * ln m = 2 atanh s with s = (m − 1) / (m + 1), |s| < 0.172, by its series up to s^17.
 */
export function log(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let m = x;
  let e = 0;
  while (m >= SQRT2) {
    m *= 0.5;
    e++;
  }
  while (m < SQRT1_2) {
    m *= 2;
    e--;
  }
  const s = (m - 1) / (m + 1);
  const z = s * s;
  const lm = 2 * s * (1 + z * (L3 + z * (L5 + z * (L7 + z * (L9 + z * (L11 + z * (L13 + z * (L15 + z * L17))))))));
  return e * LN2_HI + (e * LN2_LO + lm);
}

/**
 * Math.pow's table of special cases, then exp(y ln x). Not exact even for a whole exponent:
 * pow(2, 3) is 7.999999999999998. For a square or a cube, write the product (x * x * x).
 */
export function pow(x: number, y: number): number {
  if (y === 0) return 1; // even for a NaN base
  if (x !== x || y !== y) return NaN;
  const ax = x < 0 ? -x : x;
  const yInt = y === Math.trunc(y);
  // From 2^53 on every double is even.
  const yOdd = yInt && (y < 0 ? -y : y) < 9007199254740992 && y - 2 * Math.floor(y / 2) === 1;
  if (y === Infinity || y === -Infinity) {
    if (ax === 1) return NaN;
    return (ax > 1) === (y > 0) ? Infinity : 0;
  }
  if (ax === 0 || ax === Infinity) {
    const big = (ax === Infinity) === (y > 0);
    // A negative base (−0 included) keeps its sign only under an odd exponent.
    const negative = yOdd && (x < 0 || (x === 0 && 1 / x < 0));
    return big ? (negative ? -Infinity : Infinity) : negative ? -0 : 0;
  }
  if (x < 0) {
    if (!yInt) return NaN;
    const v = exp(y * log(ax));
    return yOdd ? -v : v;
  }
  return exp(y * log(x));
}

/**
 * Two arguments only: no call site passes more. The larger side is factored out, so squaring the
 * ratio of the two can neither overflow nor underflow.
 */
export function hypot(x: number, y: number): number {
  // An infinite side wins even over NaN, as in Math.hypot.
  if (x === Infinity || x === -Infinity || y === Infinity || y === -Infinity) return Infinity;
  if (x !== x || y !== y) return NaN;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  const big = ax > ay ? ax : ay;
  const small = ax > ay ? ay : ax;
  if (big === 0) return 0;
  const q = small / big;
  return big * Math.sqrt(1 + q * q);
}
