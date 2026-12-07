import type { SimConfig } from './config';
import { atan, atan2, cos, hypot, sin, tan } from './fmath';
import { project, sampleRoad, type Projection, type RoadSample, type Track } from './track';
import { createVehicle, stepVehicle, topSpeed, tyreFriction, type VehicleParams, type VehicleState } from './vehicle';

export interface ReferenceResult {
  /** Lap times in seconds, if the car stayed on the road. */
  laps: number[];
  /** Where it left the road, if it did. */
  offAt: number | null;
  /** Largest distance from the centreline reached, m. */
  maxLateral: number;
  /** The car as it ended the run (tyres, fuel, battery…). */
  car: VehicleState;
  /**
   * Lowest vertical load felt above FAST_SPEED, in g: 1 on flat ground, less over a crest. A crest
   * that drops it near zero at top speed is elevation noise, not road. Infinity if the car never
   * got that fast.
   */
  minVerticalG: number;
  /** Fastest speed reached at each centreline sample over the run, m/s: 0 where it never got. */
  speedAt: Float64Array;
}

/** Speed above which a crest's unloading is checked, m/s (250 km/h): only fast straights. */
export const FAST_SPEED = 250 / 3.6;

/** Grip of an axle carrying `load` (N) with `shift` (N) moved from one tyre to the other. */
function axleGrip(p: VehicleParams, load: number, shift: number): number {
  const half = load / 2;
  const s = shift < half ? shift : half;
  return tyreFriction(half + s, p) * (half + s) + tyreFriction(half - s, p) * (half - s);
}

/**
 * Largest steady lateral acceleration (m/s²) the car holds at speed v, with warm new tyres, where
 * the road's vertical curvature adds `vcurv`·v² to gravity. Each axle has to make its own share of
 * the cornering force out of two tyres loaded unevenly by the sideways weight transfer.
 */
export function corneringLimit(p: VehicleParams, v: number, vcurv = 0): number {
  const mass = p.mass + p.startFuel;
  const wheelbase = p.cgToFront + p.cgToRear;
  const weight = Math.max(0, mass * (p.gravity + v * v * vcurv));
  const downforce = 0.5 * p.airDensity * p.downforceArea * v * v;
  const front = (weight * p.cgToRear) / wheelbase + downforce * p.aeroBalance;
  const rear = (weight * p.cgToFront) / wheelbase + downforce * (1 - p.aeroBalance);
  let low = 0;
  let high = 10 * p.gravity;
  for (let i = 0; i < 30; i++) {
    const ay = (low + high) / 2;
    const transfer = (mass * ay * p.cgHeight) / p.trackWidth;
    const holds =
      (mass * ay * p.cgToRear) / wheelbase <= axleGrip(p, front, transfer * p.rollFront) &&
      (mass * ay * p.cgToFront) / wheelbase <= axleGrip(p, rear, transfer * (1 - p.rollFront));
    if (holds) low = ay;
    else high = ay;
  }
  return low;
}

/** Deceleration (m/s²) the brakes and tyres give at speed v while also cornering at `lateral` m/s². */
function brakingLimit(p: VehicleParams, v: number, lateral: number, vcurv: number): number {
  const mass = p.mass + p.startFuel;
  const q = 0.5 * p.airDensity * v * v;
  const load = Math.max(0, mass * (p.gravity + v * v * vcurv)) + q * p.downforceArea;
  const grip = p.aidLimit * tyreFriction(load / 4, p) * load;
  const lateralForce = mass * lateral;
  const along = Math.sqrt(Math.max(0, grip * grip - lateralForce * lateralForce));
  return (Math.min(along, p.maxBrakeForce) + q * p.dragArea) / mass;
}

/** A path around the lap: one point per centreline sample, and the curvature and length of each step. */
export interface RacingLine {
  x: Float64Array;
  y: Float64Array;
  curvature: Float64Array;
  /** Distance from point i to point i + 1, m. */
  step: Float64Array;
}

/**
 * The line a driver takes: the path across the road (the car's centre keeping `margin` metres
 * from the edges) that bends as little as possible: wide on entry, clipping the apex, wide on
 * exit. Each point slides sideways down the gradient of the summed squared curvature (the fourth
 * difference of the path), first over long stretches and then over short ones.
 */
export function racingLine(track: Track, margin: number): RacingLine {
  const { n, cx, cy, tx, ty } = track;
  const room = Math.max(0, track.halfWidth - margin);
  const offset = new Float64Array(n);
  const x = Float64Array.from(cx);
  const y = Float64Array.from(cy);
  for (const reach of [12, 6, 3, 1]) {
    for (let it = 0; it < 150; it++) {
      for (let i = 0; i < n; i++) {
        const a = (i - 2 * reach + 2 * n) % n;
        const b = (i - reach + n) % n;
        const c = (i + reach) % n;
        const d = (i + 2 * reach) % n;
        const fx = x[a] - 4 * x[b] + 6 * x[i] - 4 * x[c] + x[d];
        const fy = y[a] - 4 * y[b] + 6 * y[i] - 4 * y[c] + y[d];
        // Left normal of the track is (ty, −tx) on this y-down plane.
        let e = offset[i] - 0.06 * (fx * ty[i] - fy * tx[i]);
        if (e > room) e = room;
        else if (e < -room) e = -room;
        offset[i] = e;
        x[i] = cx[i] + e * ty[i];
        y[i] = cy[i] - e * tx[i];
      }
    }
  }
  const step = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    step[i] = hypot(x[j] - x[i], y[j] - y[i]);
  }
  // Curvature from the circle through points two steps either side (positive turns right).
  const curvature = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n;
    const b = (i + 2) % n;
    const ux = x[i] - x[a];
    const uy = y[i] - y[a];
    const vx = x[b] - x[i];
    const vy = y[b] - y[i];
    const cross = ux * vy - uy * vx;
    const chord = hypot(x[b] - x[a], y[b] - y[a]);
    curvature[i] = (2 * cross) / (hypot(ux, uy) * hypot(vx, vy) * chord || 1);
  }
  return { x, y, curvature, step };
}

/**
 * Speed plan along a line: the fastest speed at each point that the car can take through the
 * bend there, then braking zones worked out backwards from every bend with the deceleration the
 * car really has at each speed. `margin` (< 1) keeps some grip in reserve.
 */
export function planSpeed(track: Track, line: RacingLine, p: VehicleParams, margin: number): Float64Array {
  const { n } = track;
  const vmax = topSpeed(p, true);
  const plan = new Float64Array(n);
  const bend = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = -1; j <= 1; j++) k = Math.max(k, Math.abs(line.curvature[(i + j + n) % n]));
    bend[i] = k;
    const fits = (v: number) => v * v * k <= margin * corneringLimit(p, v, track.vcurv[i]);
    if (fits(vmax)) {
      plan[i] = vmax;
      continue;
    }
    // Grip grows with speed through downforce, so the limit is found by bisection on speed.
    let low = 1;
    let high = vmax;
    for (let it = 0; it < 24; it++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid;
      else high = mid;
    }
    plan[i] = low;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let step = 0; step < n; step++) {
      const i = n - 1 - step;
      const j = (i + 1) % n;
      const v = plan[j];
      const decel = margin * brakingLimit(p, v, v * v * bend[j], track.vcurv[j]) + p.gravity * sin(track.grade[j]);
      const reach = Math.sqrt(v * v + 2 * Math.max(decel, 1) * line.step[i]);
      if (reach < plan[i]) plan[i] = reach;
    }
  }
  return plan;
}

/** Front slip angle a driver never steers past: the tyre's peak, where more lock only slides. */
function peakSlip(p: VehicleParams): number {
  return tan(Math.PI / (2 * p.tyreC)) / p.tyreB;
}

/**
 * A hand-written, non-learning driver used to prove every circuit can be driven with this
 * physics, and to give the evolved drivers a lap time to compare against.
 *
 * It follows a racing line (`racingLine`) by pure pursuit, never turning the front wheels past
 * the tyre's peak slip angle. Speed follows `planSpeed`, worked out from the car's real limits:
 * grip that grows with speed through downforce, braking, and the tyres' load sensitivity.
 */
export function referenceDrive(track: Track, cfg: SimConfig, laps = 3, margin = 0.94): ReferenceResult {
  const { n } = track;
  const p = cfg.car;
  const wheelbase = p.cgToFront + p.cgToRear;
  const line = racingLine(track, cfg.carWidth / 2 + 1);
  const plan = planSpeed(track, line, p, margin);
  const slipLimit = peakSlip(p);

  // It starts from pole position: on the racing line, pointing along it.
  const car = createVehicle(p, line.x[0], line.y[0], atan2(line.y[1] - line.y[0], line.x[1] - line.x[0]));
  const where: Projection = { index: 0, seg: 0, u: 0, s: 0, lateral: 0 };
  project(track, car.x, car.y, 0, where);
  const road: RoadSample = { tx: 1, ty: 0, z: 0, grade: 0, bank: 0, vcurv: 0 };
  const limit = track.halfWidth - cfg.carWidth / 2;
  const times: number[] = [];
  let progress = 0;
  let lastS = 0;
  let time = 0;
  let lapStart = 0;
  let maxLateral = 0;
  let minVerticalG = Infinity;
  const speedAt = new Float64Array(n);
  const timeLimit = (laps * track.length) / 20;

  while (times.length < laps && time < timeLimit) {
    const lookAhead = Math.max(6, 0.3 * car.vx);
    const j = (where.index + Math.round(lookAhead / track.spacing)) % n;
    const bearing = atan2(line.y[j] - car.y, line.x[j] - car.x) - car.heading;
    const alpha = atan2(sin(bearing), cos(bearing));
    let wheel = atan((2 * wheelbase * sin(alpha)) / lookAhead);
    // Where the front tyres already point relative to their travel, plus at most the peak slip.
    const u = Math.max(car.vx, 1);
    const travel = atan((car.vy + p.cgToFront * car.yawRate) / u);
    wheel = Math.max(travel - slipLimit, Math.min(travel + slipLimit, wheel));
    const ratio = car.vx / p.steerSpeedRef;
    const command = Math.max(-1, Math.min(1, (wheel * (1 + ratio * ratio)) / p.maxSteer));
    const step = cfg.steerRate * cfg.dt;
    car.steer += Math.max(-step, Math.min(step, command - car.steer));
    // Look a little ahead on the plan: the brakes need a moment to bite.
    const ahead = (where.index + 1 + Math.round((0.1 * car.vx) / track.spacing)) % n;
    const pedal = Math.max(-1, Math.min(1, (plan[ahead] - car.vx) * cfg.pedalGain));

    sampleRoad(track, where.seg, where.u, where.lateral, road);
    const drsZone = track.drs[where.index] === 1;
    for (let k = 0; k < cfg.substeps; k++) {
      stepVehicle(car, pedal, road, p, cfg.dt / cfg.substeps, drsZone);
      if (car.vx > FAST_SPEED) minVerticalG = Math.min(minVerticalG, car.az / p.gravity);
      if (car.vx > speedAt[where.index]) speedAt[where.index] = car.vx;
    }
    time += cfg.dt;

    project(track, car.x, car.y, where.index, where);
    let delta = where.s - lastS;
    if (delta < -track.length / 2) delta += track.length;
    else if (delta > track.length / 2) delta -= track.length;
    progress += delta;
    lastS = where.s;
    if (Math.floor(progress / track.length) > times.length) {
      times.push(time - lapStart);
      lapStart = time;
    }
    maxLateral = Math.max(maxLateral, Math.abs(where.lateral));
    if (Math.abs(where.lateral) > limit) return { laps: times, offAt: where.s, maxLateral, car, minVerticalG, speedAt };
  }
  return { laps: times, offAt: null, maxLateral, car, minVerticalG, speedAt };
}
