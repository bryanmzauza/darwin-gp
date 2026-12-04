import type { Track } from '../../../core/track';
import { fbm } from './noise';
import { insidePolygon, polygonDistance, type Theme, type Water } from './themes';

/** Spacing of the fine grid that follows the circuit (m). */
export const FINE = 5;
/** Side of a terrain tile (m): coarse grids nest exactly inside it. */
export const TILE = 160;
/** How far from the centreline the circuit shapes the land (m). */
export const REACH = 170;

/**
 * Everything the scenery needs to know about "where is the track from here", answered from
 * grids instead of scanning the lap:
 *
 * - a fine 5 m grid around the circuit holding, for each node, the nearest centreline sample,
 *   the distance to it and the signed lateral offset. It is filled by stamping a disc around
 *   each sample (O(samples × disc) instead of O(cells × samples): ~5 M steps on Spa instead of
 *   hundreds of millions);
 * - a coarse 160 m grid of the landscape far out (the theme's hills, mountains, dunes), laid over
 *   a smooth fill of the circuit's own elevation;
 * - the ground height everywhere: the road's edge height beside it, blending into the landscape
 *   beyond a flat "platform" whose width the layout chooses per sample and side (wide where the
 *   pits or a grandstand stand, narrow on a plain verge).
 */
export class Field {
  readonly originX: number;
  readonly originZ: number;
  readonly nx: number;
  readonly nz: number;
  /** Distance to the centreline (m); REACH + 1 where no sample is within reach. */
  readonly dist: Float32Array;
  /** Nearest centreline sample, −1 where none is within reach. */
  readonly index: Int32Array;
  /** Signed offset from that sample, positive to the left of the racing direction. */
  readonly lat: Float32Array;
  /** Ground height at each fine node, filled by `shape()`. */
  readonly height: Float32Array;

  readonly macroOriginX: number;
  readonly macroOriginZ: number;
  readonly macroN: number;
  readonly macro: Float32Array;
  readonly macroDistance: Float32Array;
  /** Half the side of the whole landscape square, centred on the circuit (m). */
  readonly extent: number;
  readonly centerX: number;
  readonly centerZ: number;

  constructor(
    readonly track: Track,
    readonly theme: Theme,
    readonly water: Water | null,
    readonly inland: ((x: number, z: number) => number) | null,
  ) {
    const { n, cx, cy } = track;
    // Fine grid: the circuit's box plus the reach, aligned to whole tiles.
    this.originX = Math.floor((track.minX - REACH - 10) / TILE) * TILE;
    this.originZ = Math.floor((track.minY - REACH - 10) / TILE) * TILE;
    const endX = Math.ceil((track.maxX + REACH + 10) / TILE) * TILE;
    const endZ = Math.ceil((track.maxY + REACH + 10) / TILE) * TILE;
    this.nx = (endX - this.originX) / FINE + 1;
    this.nz = (endZ - this.originZ) / FINE + 1;
    const cells = this.nx * this.nz;
    this.dist = new Float32Array(cells).fill(REACH + 1);
    this.index = new Int32Array(cells).fill(-1);
    this.lat = new Float32Array(cells);
    this.height = new Float32Array(cells);

    // Nearest sample: stamp a disc of radius REACH around each one.
    const d2 = new Float32Array(cells).fill(Infinity);
    const r = Math.ceil(REACH / FINE);
    for (let i = 0; i < n; i++) {
      const gx0 = Math.round((cx[i] - this.originX) / FINE);
      const gz0 = Math.round((cy[i] - this.originZ) / FINE);
      for (let gz = Math.max(0, gz0 - r); gz <= Math.min(this.nz - 1, gz0 + r); gz++) {
        const dz = this.originZ + gz * FINE - cy[i];
        const row = gz * this.nx;
        for (let gx = Math.max(0, gx0 - r); gx <= Math.min(this.nx - 1, gx0 + r); gx++) {
          const dx = this.originX + gx * FINE - cx[i];
          const d = dx * dx + dz * dz;
          if (d < d2[row + gx]) {
            d2[row + gx] = d;
            this.index[row + gx] = i;
          }
        }
      }
    }
    for (let k = 0; k < cells; k++) {
      const i = this.index[k];
      if (i < 0 || d2[k] > REACH * REACH) {
        this.index[k] = -1;
        continue;
      }
      const x = this.originX + (k % this.nx) * FINE;
      const z = this.originZ + Math.floor(k / this.nx) * FINE;
      // Near the road, measure to the polyline rather than to the sample (≤ 2.5 m off along).
      const p = projectNear(track, x, z, i);
      this.dist[k] = p.dist;
      this.lat[k] = p.lat;
      this.index[k] = p.index;
    }

    // Landscape grid, 160 m, out to where the haze swallows everything.
    this.centerX = (track.minX + track.maxX) / 2;
    this.centerZ = (track.minY + track.maxY) / 2;
    const half = Math.max(track.maxX - track.minX, track.maxY - track.minY) / 2;
    this.extent = Math.ceil((half + 8000) / TILE) * TILE;
    this.macroOriginX = Math.floor((this.centerX - this.extent) / TILE) * TILE;
    this.macroOriginZ = Math.floor((this.centerZ - this.extent) / TILE) * TILE;
    this.macroN = Math.round((2 * this.extent) / TILE) + 2;
    this.macro = new Float32Array(this.macroN * this.macroN);
    this.macroDistance = new Float32Array(this.macroN * this.macroN);
    // The circuit's own elevation, spread smoothly over the land (inverse-distance weights over a
    // thinned-out lap), with the theme's relief growing away from the track.
    const step = Math.max(1, Math.round(20 / track.spacing));
    const sx: number[] = [];
    const sz: number[] = [];
    const sh: number[] = [];
    for (let i = 0; i < n; i += step) {
      sx.push(cx[i]);
      sz.push(cy[i]);
      sh.push(track.cz[i]);
    }
    for (let gz = 0; gz < this.macroN; gz++) {
      for (let gx = 0; gx < this.macroN; gx++) {
        const x = this.macroOriginX + gx * TILE;
        const z = this.macroOriginZ + gz * TILE;
        let wSum = 0;
        let hSum = 0;
        let best = Infinity;
        for (let j = 0; j < sx.length; j++) {
          const dd = (x - sx[j]) ** 2 + (z - sz[j]) ** 2;
          if (dd < best) best = dd;
          const w = 1 / (dd + 250 * 250);
          wSum += w * w;
          hSum += w * w * sh[j];
        }
        const distance = Math.sqrt(best);
        const k = gz * this.macroN + gx;
        this.macroDistance[k] = distance;
        this.macro[k] = hSum / wSum + theme.relief(x, z, distance) + (inland ? inland(x, z) * smooth(60, 300, distance) : 0);
      }
    }
  }

  /** Landscape height away from the circuit: the macro grid plus small undulations, then water. */
  landHeight(x: number, z: number): number {
    return this.wet(this.macroAt(x, z) + 1.1 * fbm(x / 95, z / 95, 2, 91), x, z);
  }

  macroAt(x: number, z: number): number {
    const fx = clamp((x - this.macroOriginX) / TILE, 0, this.macroN - 1.0001);
    const fz = clamp((z - this.macroOriginZ) / TILE, 0, this.macroN - 1.0001);
    return bilinear(this.macro, this.macroN, fx, fz);
  }

  macroDistanceAt(x: number, z: number): number {
    const fx = clamp((x - this.macroOriginX) / TILE, 0, this.macroN - 1.0001);
    const fz = clamp((z - this.macroOriginZ) / TILE, 0, this.macroN - 1.0001);
    return bilinear(this.macroDistance, this.macroN, fx, fz);
  }

  /** Sea and harbours: the land meets the water with a beach or a quay wall. */
  wet(h: number, x: number, z: number): number {
    const w = this.water;
    if (!w) return h;
    const inside = insidePolygon(w.polygon, x, z);
    const shore = polygonDistance(w.polygon, x, z);
    if (inside) return w.level - (w.quay ? 7 : Math.min(9, 0.4 + shore * 0.03));
    if (w.quay) return Math.max(h, w.level + 2.2);
    // A beach rising from the waterline; inland the ground stays well clear of the sea level, or
    // far away the sea plane would win the depth test against land only just above it.
    const floor = w.level + 0.4 + 3 * smooth(0, 140, shore);
    return lerp(w.level + 0.4, Math.max(h, floor), smooth(0, 90, shore));
  }

  isWater(x: number, z: number): boolean {
    return this.water !== null && insidePolygon(this.water.polygon, x, z);
  }

  /**
   * Fills `height` for the fine grid. `platform(i, side)` is how far from the centreline the
   * ground stays level with the road edge at sample i (side +1 left, −1 right); beyond it the
   * land blends into the landscape over a distance that grows with the height difference, so
   * embankments and cuttings never get steeper than about 1 in 2.
   */
  shape(platform: (i: number, side: number) => number): void {
    const { track } = this;
    const { n, cx, cy, cz, tx, ty, bank, halfWidth: hw } = track;
    const cells = this.nx * this.nz;
    const land = new Float32Array(cells);
    for (let k = 0; k < cells; k++) {
      land[k] = this.macroAt(this.originX + (k % this.nx) * FINE, this.originZ + Math.floor(k / this.nx) * FINE) +
        1.1 * fbm((this.originX + (k % this.nx) * FINE) / 95, (this.originZ + Math.floor(k / this.nx) * FINE) / 95, 2, 91);
    }
    // Road-edge height and blend weight, averaged over the samples around each node: soft weights
    // for the height (so two stretches meet without a crease), sharp ones for the blend.
    const eSum = new Float32Array(cells);
    const wSum = new Float32Array(cells);
    const tSum = new Float32Array(cells);
    const vSum = new Float32Array(cells);
    const r = Math.ceil(REACH / FINE);
    const reach2 = REACH * REACH;
    for (let i = 0; i < n; i++) {
      const gx0 = Math.round((cx[i] - this.originX) / FINE);
      const gz0 = Math.round((cy[i] - this.originZ) / FINE);
      const sinBank = Math.sin(bank[i]);
      const pl = platform(i, 1);
      const pr = platform(i, -1);
      for (let gz = Math.max(0, gz0 - r); gz <= Math.min(this.nz - 1, gz0 + r); gz++) {
        const dz = this.originZ + gz * FINE - cy[i];
        const row = gz * this.nx;
        for (let gx = Math.max(0, gx0 - r); gx <= Math.min(this.nx - 1, gx0 + r); gx++) {
          const dx = this.originX + gx * FINE - cx[i];
          const dd = dx * dx + dz * dz;
          if (dd > reach2) continue;
          const k = row + gx;
          const lat = dx * ty[i] - dz * tx[i];
          const e = cz[i] + Math.max(-hw, Math.min(hw, lat)) * sinBank;
          const flat = lat >= 0 ? pl : pr;
          const span = Math.min(REACH - flat - 2, Math.max(22, 2.2 * Math.abs(land[k] - e)));
          const d = Math.sqrt(dd);
          const t = span <= 0 ? 0 : smooth(flat, flat + span, d);
          const w = 1 / ((dd + 25) * (dd + 25));
          const v = w * w;
          eSum[k] += w * e;
          wSum[k] += w;
          tSum[k] += v * t;
          vSum[k] += v;
        }
      }
    }
    for (let k = 0; k < cells; k++) {
      const x = this.originX + (k % this.nx) * FINE;
      const z = this.originZ + Math.floor(k / this.nx) * FINE;
      const h = wSum[k] > 0 ? lerp(eSum[k] / wSum[k], land[k], tSum[k] / vSum[k]) : land[k];
      this.height[k] = this.wet(h, x, z);
    }
  }

  /** Ground height anywhere: the fine grid where it exists, the landscape beyond. */
  heightAt(x: number, z: number): number {
    const fx = (x - this.originX) / FINE;
    const fz = (z - this.originZ) / FINE;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) return this.landHeight(x, z);
    return bilinear(this.height, this.nx, Math.min(fx, this.nx - 1.0001), Math.min(fz, this.nz - 1.0001));
  }

  /** Distance from (x, z) to the centreline, interpolated; REACH + 1 beyond reach. */
  distanceAt(x: number, z: number): number {
    const fx = (x - this.originX) / FINE;
    const fz = (z - this.originZ) / FINE;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) return REACH + 1;
    return bilinear(this.dist, this.nx, Math.min(fx, this.nx - 1.0001), Math.min(fz, this.nz - 1.0001));
  }

  /** Index of the fine node nearest to (x, z), or −1 outside the grid. */
  nodeAt(x: number, z: number): number {
    const gx = Math.round((x - this.originX) / FINE);
    const gz = Math.round((z - this.originZ) / FINE);
    if (gx < 0 || gz < 0 || gx >= this.nx || gz >= this.nz) return -1;
    return gz * this.nx + gx;
  }

  /**
   * Room beside sample i on one side: how far out (from the centreline) the land still belongs to
   * this stretch of road, before another stretch is nearer. Capped at `cap`.
   */
  room(i: number, side: number, cap: number): number {
    const { cx, cy, tx, ty, halfWidth } = this.track;
    for (let d = halfWidth + 1; d < cap; d += 2) {
      const x = cx[i] + ty[i] * d * side;
      const z = cy[i] - tx[i] * d * side;
      const nearest = this.distanceAt(x, z);
      if (nearest > REACH) return Math.min(cap, Math.max(d, REACH - 10));
      if (nearest < d - 4) return d - 2;
    }
    return cap;
  }
}

/** Closest point of the polyline around sample i: distance, signed lateral offset, nearest sample. */
export function projectNear(track: Track, x: number, z: number, i: number): { dist: number; lat: number; index: number; s: number } {
  const { n, cx, cy } = track;
  let best = Infinity;
  let lat = 0;
  let index = i;
  let s = i;
  for (let k = -1; k <= 0; k++) {
    const a = (i + k + n) % n;
    const b = (a + 1) % n;
    const ex = cx[b] - cx[a];
    const ez = cy[b] - cy[a];
    const len2 = ex * ex + ez * ez || 1;
    const u = clamp(((x - cx[a]) * ex + (z - cy[a]) * ez) / len2, 0, 1);
    const qx = x - cx[a] - ex * u;
    const qz = z - cy[a] - ez * u;
    const d = Math.hypot(qx, qz);
    if (d < best) {
      best = d;
      // Left of the direction of travel is positive (screen coordinates, y down).
      lat = ex * qz - ez * qx > 0 ? -d : d;
      index = u < 0.5 ? a : b;
      s = a + u;
    }
  }
  return { dist: best, lat, index, s };
}

export function clamp(x: number, a: number, b: number): number {
  return x < a ? a : x > b ? b : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function bilinear(grid: Float32Array, stride: number, fx: number, fz: number): number {
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const k = iz * stride + ix;
  const a = grid[k] + (grid[k + 1] - grid[k]) * u;
  const b = grid[k + stride] + (grid[k + stride + 1] - grid[k + stride]) * u;
  return a + (b - a) * v;
}
