import { atan, atan2, hypot, sin, tan } from './fmath';

/**
 * A circuit is a closed centreline resampled at a constant arc-length step. Each sample carries
 * its position in the plane, its elevation, and how the road surface is tilted there: the
 * longitudinal slope (grade), the sideways tilt (bank) and the vertical curvature (crests and
 * dips). Constant spacing keeps every query O(window): a car only ever looks at the handful of
 * samples around where it already is.
 *
 * Plane coordinates follow the screen: x to the right, y downwards. Elevation z is up. On the real
 * circuits x points east and y south, so the map reads with north up.
 */
export type CircuitTheme = 'forest' | 'park' | 'alpine' | 'city' | 'coast' | 'desert';

/** What is known about a real circuit beyond its geometry. */
export interface CircuitInfo {
  id: string;
  /** Short name for lists (pt-BR). */
  name: string;
  /** Country name (pt-BR) and its ISO 3166-1 alpha-2 code. */
  country: string;
  countryCode: string;
  /** Official lap length, m. The built track matches it to within 0.2 %. */
  officialLength: number;
  turns: number;
  /** Racing direction seen on a north-up map. */
  direction: 'clockwise' | 'anticlockwise';
  /** Nominal road width, m (the simulation uses one width for the whole lap). */
  width: number;
  /** Landscape around the circuit, for the scenery. */
  theme: CircuitTheme;
  /** Approximate pole position lap time of recent seasons, s. */
  poleReference: number;
}

export interface Track {
  id: string;
  name: string;
  /** Present on real circuits, absent on procedural ones. */
  info?: CircuitInfo;
  halfWidth: number;
  /** Number of samples; sample i and i+1 are `spacing` metres apart along the lap (in plan). */
  n: number;
  spacing: number;
  length: number;
  /** Centreline: plane position and elevation (m). */
  cx: Float64Array;
  cy: Float64Array;
  cz: Float64Array;
  /** Unit tangent in the plane. */
  tx: Float64Array;
  ty: Float64Array;
  /** Left and right edges in the plane. */
  lx: Float64Array;
  ly: Float64Array;
  rx: Float64Array;
  ry: Float64Array;
  /** Signed plan curvature (1/m); positive turns right on the map. */
  curvature: Float64Array;
  /** Longitudinal slope (rad), positive = uphill in the direction of travel. */
  grade: Float64Array;
  /** Sideways tilt (rad), positive = left edge higher. */
  bank: Float64Array;
  /** Vertical curvature d²z/ds² (1/m): negative over a crest, positive in a dip. */
  vcurv: Float64Array;
  /** 1 where the rear wing may open (DRS): the long straights, from a little after the corner exit. */
  drs: Uint8Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/**
 * [x, y, elevation?, camber in degrees?] — elevation and camber default to 0. Camber is relative
 * to the corner: positive banks it inwards, negative makes it off-camber.
 */
export type ControlPoint = readonly [number, number, number?, number?];

export interface TrackOptions {
  halfWidth?: number;
  spacing?: number;
  /** Move the start line onto the straightest stretch of the lap. */
  startOnStraight?: boolean;
  /**
   * Corners are banked inwards automatically, in proportion to how tight they are, up to this
   * angle (degrees). Per-point camber from the control points is added on top, so a negative
   * value there makes an off-camber corner.
   */
  maxAutoBankDeg?: number;
  info?: CircuitInfo;
}

export interface Projection {
  /** Nearest centreline sample. */
  index: number;
  /** Segment [seg, seg+1] containing the closest point, and the position u ∈ [0, 1] along it. */
  seg: number;
  u: number;
  /** Arc-length position along the lap, in [0, length). */
  s: number;
  /** Signed distance to the centreline (positive = left of travel direction). */
  lateral: number;
}

/** Road surface under a point, interpolated between samples. */
export interface RoadSample {
  tx: number;
  ty: number;
  /** Height of the surface at the given lateral offset (banking included). */
  z: number;
  grade: number;
  bank: number;
  vcurv: number;
}

/**
 * The spline is walked in pieces about this long (m) before resampling. Fine enough that the
 * chords add no curvature of their own, whether control points are 5 m apart (real circuits) or
 * 400 m (procedural ones).
 */
const DENSE_STEP = 1;
const DEG = Math.PI / 180;

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Circular moving average with a window of ±radius samples. */
function smooth(values: Float64Array, radius: number): void {
  const n = values.length;
  const copy = Float64Array.from(values);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += copy[(((i + k) % n) + n) % n];
    values[i] = sum / (2 * radius + 1);
  }
}

function turnAngles(cx: Float64Array, cy: Float64Array): Float64Array {
  const n = cx.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const next = (i + 1) % n;
    const ax = cx[i] - cx[prev];
    const ay = cy[i] - cy[prev];
    const bx = cx[next] - cx[i];
    const by = cy[next] - cy[i];
    out[i] = atan2(ax * by - ay * bx, ax * bx + ay * by);
  }
  return out;
}

export function buildTrack(id: string, name: string, control: ReadonlyArray<ControlPoint>, options: TrackOptions = {}): Track {
  const halfWidth = options.halfWidth ?? 6;
  const targetSpacing = options.spacing ?? 5;
  const maxAutoBank = (options.maxAutoBankDeg ?? 4) * DEG;

  // 1. Dense closed Catmull-Rom spline through the control points (x, y, elevation, bank).
  const m = control.length;
  const value = (i: number, k: number): number => {
    const point = control[((i % m) + m) % m];
    if (k === 3) return (point[3] ?? 0) * DEG;
    return point[k] ?? 0;
  };
  const dense: number[] = [];
  for (let i = 0; i < m; i++) {
    const pieces = Math.max(4, Math.ceil(hypot(value(i + 1, 0) - value(i, 0), value(i + 1, 1) - value(i, 1)) / DENSE_STEP));
    for (let j = 0; j < pieces; j++) {
      const t = j / pieces;
      for (let k = 0; k < 4; k++) dense.push(catmullRom(value(i - 1, k), value(i, k), value(i + 1, k), value(i + 2, k), t));
    }
  }

  // 2. Resample at a constant plan arc-length step.
  const count = dense.length / 4;
  const cumulative = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    cumulative[i + 1] = cumulative[i] + hypot(dense[4 * j] - dense[4 * i], dense[4 * j + 1] - dense[4 * i + 1]);
  }
  const total = cumulative[count];
  const n = Math.max(16, Math.round(total / targetSpacing));
  let cx = new Float64Array(n);
  let cy = new Float64Array(n);
  let cz = new Float64Array(n);
  let extraBank = new Float64Array(n);
  let seg = 0;
  for (let i = 0; i < n; i++) {
    const target = (i / n) * total;
    while (cumulative[seg + 1] < target) seg++;
    const span = cumulative[seg + 1] - cumulative[seg];
    const u = span > 0 ? (target - cumulative[seg]) / span : 0;
    const next = (seg + 1) % count;
    cx[i] = dense[4 * seg] + (dense[4 * next] - dense[4 * seg]) * u;
    cy[i] = dense[4 * seg + 1] + (dense[4 * next + 1] - dense[4 * seg + 1]) * u;
    cz[i] = dense[4 * seg + 2] + (dense[4 * next + 2] - dense[4 * seg + 2]) * u;
    extraBank[i] = dense[4 * seg + 3] + (dense[4 * next + 3] - dense[4 * seg + 3]) * u;
  }

  // Optionally move the start line to the middle of the straightest stretch of the lap.
  if (options.startOnStraight) {
    const bend = turnAngles(cx, cy).map(Math.abs);
    const span = Math.min(n, Math.round(120 / targetSpacing));
    let bestStart = 0;
    let bestBend = Infinity;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < span; k++) sum += bend[(i + k) % n];
      if (sum < bestBend) {
        bestBend = sum;
        bestStart = i;
      }
    }
    const shift = (bestStart + Math.round(span / 4)) % n;
    const rotate = (a: Float64Array) => Float64Array.from(a, (_, i) => a[(i + shift) % n]);
    cx = rotate(cx);
    cy = rotate(cy);
    cz = rotate(cz);
    extraBank = rotate(extraBank);
  }

  // 3. Plan geometry: tangents, edges, curvature and the real (chord) length.
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  const lx = new Float64Array(n);
  const ly = new Float64Array(n);
  const rx = new Float64Array(n);
  const ry = new Float64Array(n);
  let length = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const next = (i + 1) % n;
    const dx = cx[next] - cx[prev];
    const dy = cy[next] - cy[prev];
    const norm = hypot(dx, dy) || 1;
    tx[i] = dx / norm;
    ty[i] = dy / norm;
    // Left normal of (tx, ty) is (ty, −tx) in screen coordinates (y grows downwards).
    lx[i] = cx[i] + ty[i] * halfWidth;
    ly[i] = cy[i] - tx[i] * halfWidth;
    rx[i] = cx[i] - ty[i] * halfWidth;
    ry[i] = cy[i] + tx[i] * halfWidth;
    length += hypot(cx[next] - cx[i], cy[next] - cy[i]);
    minX = Math.min(minX, lx[i], rx[i]);
    minY = Math.min(minY, ly[i], ry[i]);
    maxX = Math.max(maxX, lx[i], rx[i]);
    maxY = Math.max(maxY, ly[i], ry[i]);
  }
  const spacing = length / n;
  const curvature = turnAngles(cx, cy).map((angle) => angle / spacing);

  // 4. Vertical geometry: smooth the profile, then slope and vertical curvature.
  smooth(cz, 2);
  const grade = new Float64Array(n);
  const vcurv = new Float64Array(n);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const next = (i + 1) % n;
    grade[i] = atan((cz[next] - cz[prev]) / (2 * spacing));
    vcurv[i] = (cz[next] - 2 * cz[i] + cz[prev]) / (spacing * spacing);
    minZ = Math.min(minZ, cz[i]);
    maxZ = Math.max(maxZ, cz[i]);
  }
  smooth(vcurv, 3);

  // 5. Banking: tilt corners inwards (a right-hander raises the left edge). The extra camber from
  //    the control points is relative to the corner: positive banks it more, negative tilts it
  //    towards the outside (off-camber).
  const turning = Float64Array.from(curvature);
  smooth(turning, 4);
  const bank = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const tightness = Math.max(-1, Math.min(1, curvature[i] * 60));
    const direction = turning[i] >= 0 ? 1 : -1;
    bank[i] = tightness * maxAutoBank + extraBank[i] * direction;
  }
  smooth(bank, 6);

  return {
    id, name, info: options.info, halfWidth, n, spacing, length,
    cx, cy, cz, tx, ty, lx, ly, rx, ry, curvature, grade, bank, vcurv, drs: drsZones(curvature, spacing),
    minX, minY, maxX, maxY, minZ, maxZ,
  };
}

/** A stretch counts as straight while its radius, averaged over ±20 m, stays above this… */
const DRS_STRAIGHT_RADIUS = 500;
/** …for at least this long: on shorter ones an F1 car is still accelerating out of the corner. */
const DRS_MIN_STRAIGHT = 400;
/** The start/finish straight always gets a zone, even where it bends gently (Monaco, Imola). */
const DRS_MAIN_RADIUS = 250;
const DRS_MIN_MAIN = 300;
/** Like the real activation points, a zone starts this far after the corner exit. */
const DRS_OPEN_AFTER = 90;

/** Stretches straighter than `radius`, as [first sample, length in samples]. */
function straights(curvature: Float64Array, spacing: number, radius: number): Array<[number, number]> {
  const n = curvature.length;
  const half = Math.max(1, Math.round(20 / spacing));
  const straight = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -half; k <= half; k++) sum += curvature[(i + k + n) % n];
    straight[i] = Math.abs(sum / (2 * half + 1)) < 1 / radius ? 1 : 0;
  }
  const runs: Array<[number, number]> = [];
  // Walk the lap from a bend, so no straight is split across the start/finish line.
  const first = straight.indexOf(0);
  if (first < 0) return runs;
  for (let k = 0; k < n; ) {
    const i = (first + k) % n;
    let run = 0;
    while (run < n && straight[(i + run) % n]) run++;
    if (run > 0) runs.push([i, run]);
    k += Math.max(run, 1);
  }
  return runs;
}

/**
 * DRS zones, found from the curvature alone: the long straights, plus the start/finish straight,
 * each from a little after the corner exit to its end (the flap closes by itself under braking).
 */
function drsZones(curvature: Float64Array, spacing: number): Uint8Array {
  const n = curvature.length;
  const zones = straights(curvature, spacing, DRS_STRAIGHT_RADIUS).filter(([, run]) => run * spacing >= DRS_MIN_STRAIGHT);
  const holdsStart = ([first, run]: [number, number]) => first === 0 || first + run > n;
  if (!zones.some(holdsStart)) {
    const main = straights(curvature, spacing, DRS_MAIN_RADIUS).find((r) => holdsStart(r) && r[1] * spacing >= DRS_MIN_MAIN);
    if (main) zones.push(main);
  }
  const drs = new Uint8Array(n);
  for (const [first, run] of zones) {
    for (let j = Math.round(DRS_OPEN_AFTER / spacing); j < run; j++) drs[(first + j) % n] = 1;
  }
  return drs;
}

/**
 * Projects a point onto the centreline, searching only `window` samples around `hint`.
 * Writes into `out` to avoid allocating in the hot loop.
 */
export function project(track: Track, x: number, y: number, hint: number, out: Projection, window = 8): void {
  const { n, cx, cy, spacing } = track;
  let best = hint;
  let bestDist = Infinity;
  for (let k = -window; k <= window; k++) {
    const i = (((hint + k) % n) + n) % n;
    const dx = x - cx[i];
    const dy = y - cy[i];
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }

  // Refine on the two segments that touch the nearest sample.
  let bestSeg = best;
  let bestU = 0;
  let bestSq = Infinity;
  let bestCross = 0;
  for (let k = -1; k <= 0; k++) {
    const a = (best + k + n) % n;
    const b = (a + 1) % n;
    const ex = cx[b] - cx[a];
    const ey = cy[b] - cy[a];
    const px = x - cx[a];
    const py = y - cy[a];
    const lenSq = ex * ex + ey * ey;
    let u = lenSq > 0 ? (px * ex + py * ey) / lenSq : 0;
    if (u < 0) u = 0;
    else if (u > 1) u = 1;
    const qx = px - ex * u;
    const qy = py - ey * u;
    const sq = qx * qx + qy * qy;
    if (sq < bestSq) {
      bestSq = sq;
      bestSeg = a;
      bestU = u;
      bestCross = ex * py - ey * px;
    }
  }

  out.index = best;
  out.seg = bestSeg;
  out.u = bestU;
  out.s = ((bestSeg + bestU) * spacing) % track.length;
  // In screen coordinates a positive cross product means the point is to the right.
  out.lateral = bestCross > 0 ? -Math.sqrt(bestSq) : Math.sqrt(bestSq);
}

/** The road surface at a projected position (interpolated between the two nearest samples). */
export function sampleRoad(track: Track, seg: number, u: number, lateral: number, out: RoadSample): void {
  const a = seg;
  const b = seg + 1 === track.n ? 0 : seg + 1;
  const v = 1 - u;
  let tx = track.tx[a] * v + track.tx[b] * u;
  let ty = track.ty[a] * v + track.ty[b] * u;
  const norm = Math.sqrt(tx * tx + ty * ty) || 1;
  tx /= norm;
  ty /= norm;
  const bank = track.bank[a] * v + track.bank[b] * u;
  out.tx = tx;
  out.ty = ty;
  out.bank = bank;
  out.grade = track.grade[a] * v + track.grade[b] * u;
  out.vcurv = track.vcurv[a] * v + track.vcurv[b] * u;
  out.z = track.cz[a] * v + track.cz[b] * u + lateral * sin(bank);
}

/**
 * Distance from (ox, oy) along the unit direction (dx, dy) to the nearest wall, capped at `range`.
 * Only boundary segments from `behind` samples before `hint` to `window` samples after it are
 * tested (a ray pointing down the road only needs to look ahead).
 */
export function castRay(
  track: Track,
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  range: number,
  hint: number,
  window: number,
  behind = window,
): number {
  const { n, cx, cy, lx, ly, rx, ry } = track;
  // Both wall segments of a sample lie within halfWidth + spacing of its centre point.
  const reach = track.halfWidth + track.spacing;
  let nearest = range;
  // Which side of the ray each wall vertex lies on (cross product with the ray direction). A wall
  // segment can only be hit where its two ends lie on opposite sides, and consecutive segments
  // share a vertex, so each vertex is measured once. Samples too far away to hold a nearer wall
  // are skipped without measuring anything.
  let a = (((hint - behind) % n) + n) % n;
  let leftSide = 0;
  let rightSide = 0;
  let measured = false;
  let far = nearest + reach;
  for (let k = -behind; k <= window; k++) {
    const b = a + 1 === n ? 0 : a + 1;
    const cxa = cx[a] - ox;
    const cya = cy[a] - oy;
    if (cxa * cxa + cya * cya > far * far) {
      measured = false;
      a = b;
      continue;
    }
    if (!measured) {
      leftSide = dx * (ly[a] - oy) - dy * (lx[a] - ox);
      rightSide = dx * (ry[a] - oy) - dy * (rx[a] - ox);
    }
    const nextLeft = dx * (ly[b] - oy) - dy * (lx[b] - ox);
    const nextRight = dx * (ry[b] - oy) - dy * (rx[b] - ox);
    if ((leftSide <= 0) !== (nextLeft <= 0)) {
      const w = leftSide / (leftSide - nextLeft);
      const t = (lx[a] + (lx[b] - lx[a]) * w - ox) * dx + (ly[a] + (ly[b] - ly[a]) * w - oy) * dy;
      if (t >= 0 && t < nearest) {
        nearest = t;
        far = nearest + reach;
      }
    }
    if ((rightSide <= 0) !== (nextRight <= 0)) {
      const w = rightSide / (rightSide - nextRight);
      const t = (rx[a] + (rx[b] - rx[a]) * w - ox) * dx + (ry[a] + (ry[b] - ry[a]) * w - oy) * dy;
      if (t >= 0 && t < nearest) {
        nearest = t;
        far = nearest + reach;
      }
    }
    leftSide = nextLeft;
    rightSide = nextRight;
    measured = true;
    a = b;
  }
  return nearest;
}

export interface TrackReport {
  ok: boolean;
  /** Tightest corner radius on the centreline (m). */
  minRadius: number;
  /** Radius of the inside edge in that corner (m): where it reaches zero the edge folds over. */
  minInnerRadius: number;
  /** Closest approach between two different stretches of the centreline (m). */
  minSeparation: number;
  /** Steepest slope, as a fraction (0.1 = 10 %). */
  maxGrade: number;
  /** Most tilted stretch, in degrees. */
  maxBankDeg: number;
}

/**
 * Tightest centreline radius an F1 car can drive round: its steering lock barely makes the
 * Monaco hairpin, which is about 13 m.
 */
export const MIN_TURN_RADIUS = 9;
/** Room left between the inside edge and the centre of the tightest corner, m. */
export const MIN_INNER_RADIUS = 3;
/** Eau Rouge-Raidillon, the steepest climb in F1, is about 18 %. */
export const MAX_GRADE = 0.2;

/**
 * A circuit is drivable when every corner is one an F1 car can turn and its inside edge keeps
 * some room before folding over, no two stretches of road overlap, and no slope is steeper than
 * a real circuit's.
 */
export function inspectTrack(track: Track): TrackReport {
  const { n, cx, cy, curvature, spacing, halfWidth } = track;
  let maxCurvature = 0;
  let maxGrade = 0;
  let maxBank = 0;
  for (let i = 0; i < n; i++) {
    const local = (curvature[(i - 1 + n) % n] + curvature[i] + curvature[(i + 1) % n]) / 3;
    maxCurvature = Math.max(maxCurvature, Math.abs(local));
    maxGrade = Math.max(maxGrade, Math.abs(tan(track.grade[i])));
    maxBank = Math.max(maxBank, Math.abs(track.bank[i]));
  }
  const minRadius = maxCurvature > 0 ? 1 / maxCurvature : Infinity;

  // Two samples belong to "different stretches" when they are far apart along the lap.
  const skip = Math.ceil((Math.PI * (halfWidth * 2 + 4)) / spacing) + 2;
  let minSeparation = Infinity;
  for (let i = 0; i < n; i++) {
    for (let j = i + skip; j < n; j++) {
      if (n - j + i < skip) continue;
      const d = hypot(cx[i] - cx[j], cy[i] - cy[j]);
      if (d < minSeparation) minSeparation = d;
    }
  }

  const minInnerRadius = minRadius - halfWidth;
  const ok =
    minRadius >= MIN_TURN_RADIUS &&
    minInnerRadius >= MIN_INNER_RADIUS &&
    minSeparation >= halfWidth * 2 + 4 &&
    maxGrade <= MAX_GRADE;
  return { ok, minRadius, minInnerRadius, minSeparation, maxGrade, maxBankDeg: maxBank / DEG };
}
