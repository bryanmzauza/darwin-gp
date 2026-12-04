import type { Track } from '../../../core/track';
import { clamp, smooth, type Field } from './field';
import type { P3 } from './geometry';

/**
 * Positions in the world from positions along the lap. `s` is in samples (fractional values
 * interpolate between samples along the same straight chords the road mesh uses, so things laid
 * on the road line up with its edges exactly); `lat` is metres to the left of the racing
 * direction.
 */
export class Frame {
  readonly n: number;
  readonly hw: number;
  readonly spacing: number;

  constructor(
    readonly track: Track,
    readonly field: Field,
  ) {
    this.n = track.n;
    this.hw = track.halfWidth;
    this.spacing = track.spacing;
  }

  wrap(i: number): number {
    return ((i % this.n) + this.n) % this.n;
  }

  /** Point on the road surface (banking included), `lift` above it. */
  road(i: number, lat: number, lift = 0): P3 {
    const { cx, cy, cz, tx, ty, bank } = this.track;
    const k = this.wrap(i);
    return [cx[k] + ty[k] * lat, cz[k] + lat * Math.sin(bank[k]) + lift, cy[k] - tx[k] * lat];
  }

  /**
   * Point on the ground beside the road: level with the road edge close to it, the terrain's
   * own height a few metres further out.
   */
  ground(i: number, lat: number, lift = 0): P3 {
    const { cx, cy, cz, tx, ty, bank } = this.track;
    const k = this.wrap(i);
    const x = cx[k] + ty[k] * lat;
    const z = cy[k] - tx[k] * lat;
    const edge = cz[k] + clamp(lat, -this.hw, this.hw) * Math.sin(bank[k]);
    const t = smooth(this.hw + 1, this.hw + 10, Math.abs(lat));
    const y = t > 0 ? edge + (this.field.heightAt(x, z) - edge) * t : edge;
    return [x, y + lift, z];
  }

  /** `road` at a fractional sample. */
  roadAt(s: number, lat: number, lift = 0): P3 {
    const i = Math.floor(s);
    return lerp3(this.road(i, lat, lift), this.road(i + 1, lat, lift), s - i);
  }

  groundAt(s: number, lat: number, lift = 0): P3 {
    const i = Math.floor(s);
    return lerp3(this.ground(i, lat, lift), this.ground(i + 1, lat, lift), s - i);
  }

  /** Unit tangent in the plan at a fractional sample: [x, z]. */
  tangentAt(s: number): [number, number] {
    const { tx, ty } = this.track;
    const i = this.wrap(Math.floor(s));
    const j = this.wrap(i + 1);
    const u = s - Math.floor(s);
    const x = tx[i] + (tx[j] - tx[i]) * u;
    const z = ty[i] + (ty[j] - ty[i]) * u;
    const l = Math.hypot(x, z) || 1;
    return [x / l, z / l];
  }

  /** Road surface normal at sample i (grade and banking). */
  normal(i: number): P3 {
    const { tx, ty, grade, bank } = this.track;
    const k = this.wrap(i);
    const ag = Math.cos(grade[k]);
    const ax = tx[k] * ag;
    const ay = Math.sin(grade[k]);
    const az = ty[k] * ag;
    const cb = Math.cos(bank[k]);
    const bx = ty[k] * cb;
    const by = Math.sin(bank[k]);
    const bz = -tx[k] * cb;
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    return ny < 0 ? [-nx / l, -ny / l, -nz / l] : [nx / l, ny / l, nz / l];
  }

  /** Sample index (fractional) of a distance along the lap in metres (negative: before the line). */
  at(metres: number): number {
    return metres / this.spacing;
  }
}

export function lerp3(a: P3, b: P3, t: number): P3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
