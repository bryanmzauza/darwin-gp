import { Material } from '../mesh';
import { REACH, type Field } from './field';
import type { Frame } from './frame';
import { Layer, shade, type ChunkSink, type P3, type RGB } from './geometry';
import { garageBays, type Layout, type Stand } from './layout';
import { Random, seedOf, valueNoise } from './noise';
import type { Occupancy } from './occupancy';
import { AD_COLORS } from './trackside';

const CONCRETE: RGB = [0.76, 0.76, 0.74];
const STEEL: RGB = [0.5, 0.51, 0.53];
const ROOF: RGB = [0.88, 0.89, 0.9];
const SEATS: readonly RGB[] = [[0.2, 0.32, 0.62], [0.62, 0.14, 0.12], [0.32, 0.34, 0.37], [0.16, 0.42, 0.3], [0.85, 0.85, 0.86]];
const GLASS: RGB = [0.2, 0.26, 0.32];

/** Grandstands, the pit building with its garages and race control, and the paddock behind. */
export function buildVenue(sink: ChunkSink, frame: Frame, layout: Layout, occupancy: Occupancy): void {
  const seed = seedOf(frame.track.id);
  layout.stands.forEach((stand, k) => grandstand(sink, frame, stand, SEATS[(seed + k) % SEATS.length], occupancy));
  if (layout.pit) pitBuilding(sink, frame, layout, seed, occupancy);
}

/**
 * A grandstand following the track in straight sections of about 25 m: a parapet in front,
 * seating raked up to a back wall (the crowd is drawn by the seating's material), stair aisles,
 * end walls, and on the bigger stands a cantilevered roof.
 */
function grandstand(sink: ChunkSink, frame: Frame, st: Stand, seats: RGB, occupancy: Occupancy): void {
  const sg = st.sign;
  const sections = Math.max(1, Math.round((st.to - st.from) / 5));
  const per = (st.to - st.from) / sections;
  const front = st.front;
  const back = st.front + st.depth;
  for (let k = 0; k < sections; k++) {
    const a = st.from + k * per + 0.1;
    const b = st.from + (k + 1) * per - 0.1;
    const fa = frame.groundAt(a, sg * front);
    const fb = frame.groundAt(b, sg * front);
    const ba = frame.groundAt(a, sg * back);
    const bb = frame.groundAt(b, sg * back);
    const y0 = Math.min(fa[1], fb[1], ba[1], bb[1]) - 0.3;
    const yf = y0 + 2.2;
    const yt = y0 + 2.2 + st.height;
    const at = (p: P3, y: number): P3 => [p[0], y, p[2]];
    const inset = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1], p[2] + (q[2] - p[2]) * t];
    const g = sink.at(Layer.Caster, fa[0], fa[2], Material.Matte);
    // Parapet and the concrete under the seats.
    g.solid([at(fa, y0), at(fb, y0), at(inset(fb, bb, 0.04), y0), at(inset(fa, ba, 0.04), y0), at(fa, yf + 0.9), at(fb, yf + 0.9), at(inset(fb, bb, 0.04), yf + 0.9), at(inset(fa, ba, 0.04), yf + 0.9)], CONCRETE);
    // Advertising along the parapet.
    const c = AD_COLORS[(Math.floor(a) * 7 + k) % AD_COLORS.length];
    const o = (p: P3, y: number): P3 => [p[0] + (p[0] - ba[0]) * 0.002, y, p[2] + (p[2] - ba[2]) * 0.002];
    g.face(o(fa, y0 + 1.6), o(fb, y0 + 1.6), o(fb, yf + 0.7), o(fa, yf + 0.7), c);
    // Seating, raked from the parapet to the back.
    g.material = Material.Crowd;
    const sa = inset(fa, ba, 0.04);
    const sb = inset(fb, bb, 0.04);
    g.face(at(sa, yf), at(sb, yf), at(bb, yt), at(ba, yt), seats);
    // Stair aisles every ~12 m, a shade lighter, just above the seats.
    g.material = Material.Matte;
    const aisles = Math.max(1, Math.round(Math.hypot(fb[0] - fa[0], fb[2] - fa[2]) / 12));
    for (let m = 0; m <= aisles; m++) {
      const t0 = Math.max(0, m / aisles - 0.025);
      const t1 = Math.min(1, m / aisles + 0.025);
      const lift = 0.04;
      const p0 = inset(sa, sb, t0);
      const p1 = inset(sa, sb, t1);
      const q0 = inset(ba, bb, t0);
      const q1 = inset(ba, bb, t1);
      g.face(at(p0, yf + lift), at(p1, yf + lift), at(q1, yt + lift), at(q0, yt + lift), [0.7, 0.7, 0.68]);
    }
    // Back wall and the ends of the stand.
    g.solid([at(ba, y0), at(bb, y0), at(inset(bb, fb, -0.03), y0), at(inset(ba, fa, -0.03), y0), at(ba, yt + 1.3), at(bb, yt + 1.3), at(inset(bb, fb, -0.03), yt + 1.3), at(inset(ba, fa, -0.03), yt + 1.3)], CONCRETE);
    if (k === 0 || k === sections - 1) {
      const p = k === 0 ? fa : fb;
      const q = k === 0 ? ba : bb;
      g.face(at(p, y0), at(q, y0), at(q, yt + 1.3), at(p, yf + 0.9), shade(CONCRETE, 0.93));
    }
    if (st.roof) {
      // Columns at the back carrying a roof that reaches out over the front rows.
      const over = 0.18;
      const ra = inset(fa, ba, -over);
      const rb = inset(fb, bb, -over);
      for (const p of [ba, bb]) g.box(p[0] - 0.2, p[0] + 0.2, yt, yt + 6.2, p[2] - 0.2, p[2] + 0.2, STEEL);
      g.solid([at(ba, yt + 6.2), at(bb, yt + 6.2), at(rb, yt + 5.2), at(ra, yt + 5.2), at(ba, yt + 6.6), at(bb, yt + 6.6), at(rb, yt + 5.5), at(ra, yt + 5.5)], shade(ROOF, 0.8), ROOF);
    }
    const cx = (fa[0] + bb[0]) / 2;
    const cz = (fa[2] + bb[2]) / 2;
    const [tx, tz] = frame.tangentAt((a + b) / 2);
    occupancy.stamp(cx, cz, tx, tz, (per * frame.spacing) / 2 + 2, st.depth / 2 + 3, 3);
  }
}

/** Garages along the pit lane, an upper floor of glass, race control at the end, the paddock behind. */
function pitBuilding(sink: ChunkSink, frame: Frame, layout: Layout, seed: number, occupancy: Occupancy): void {
  const pit = layout.pit!;
  const sg = pit.sign;
  const lf = pit.laneOut + 0.3;
  const lb = pit.buildingOut;
  const depth = lb - lf;
  const garage = Math.min(8, depth * 0.6);
  const { bays, control } = garageBays(pit);
  const at = (p: P3, y: number): P3 => [p[0], y, p[2]];
  const team = (k: number) => AD_COLORS[(Math.floor(k / 2) * 3 + seed) % AD_COLORS.length];
  let base = Infinity;
  for (let m = bays[0][0]; m <= control[1]; m += 10) base = Math.min(base, frame.groundAt(frame.at(m), sg * lf)[1], frame.groundAt(frame.at(m), sg * lb)[1]);
  const y0 = base - 0.3;
  const yg = base + 5;
  const yu = base + 9.4;
  bays.forEach(([m0, m1], k) => {
    const s0 = frame.at(m0);
    const s1 = frame.at(m1);
    const f0 = frame.groundAt(s0, sg * lf);
    const f1 = frame.groundAt(s1, sg * lf);
    const i0 = frame.groundAt(s0, sg * (lf + garage));
    const i1 = frame.groundAt(s1, sg * (lf + garage));
    const b0 = frame.groundAt(s0, sg * lb);
    const b1 = frame.groundAt(s1, sg * lb);
    const g = sink.at(Layer.Caster, f0[0], f0[2], Material.Matte);
    const pillar = (s: number) => {
      const p = frame.groundAt(s, sg * lf);
      const q = frame.groundAt(s, sg * (lf + garage));
      const [tx, tz] = frame.tangentAt(s);
      g.solid([at(p, y0), [p[0] + tx * 0.6, y0, p[2] + tz * 0.6], [q[0] + tx * 0.6, y0, q[2] + tz * 0.6], at(q, y0), at(p, yg), [p[0] + tx * 0.6, yg, p[2] + tz * 0.6], [q[0] + tx * 0.6, yg, q[2] + tz * 0.6], at(q, yg)], [0.86, 0.86, 0.85]);
    };
    pillar(s0);
    if (k === bays.length - 1) pillar(s1 - 0.6 / frame.spacing);
    // The open garage: lit back wall, darker ceiling, the team's colour on the lintel.
    g.face(at(i0, y0 + 0.3), at(i1, y0 + 0.3), at(i1, yg - 0.5), at(i0, yg - 0.5), [0.9, 0.9, 0.92]);
    g.face(at(f0, yg - 0.5), at(f1, yg - 0.5), at(i1, yg - 0.5), at(i0, yg - 0.5), [0.35, 0.36, 0.38]);
    g.solid([at(f0, yg - 0.5), at(f1, yg - 0.5), at(inset(f1, b1, 0.03), yg - 0.5), at(inset(f0, b0, 0.03), yg - 0.5), at(f0, yg), at(f1, yg), at(inset(f1, b1, 0.03), yg), at(inset(f0, b0, 0.03), yg)], team(k));
    // Behind the garages: workshops, closed.
    g.solid([at(i0, y0), at(i1, y0), at(b1, y0), at(b0, y0), at(i0, yg), at(i1, yg), at(b1, yg), at(b0, yg)], [0.8, 0.8, 0.79]);
    // Upper floor: hospitality behind glass, with a balcony over the garage doors.
    const u0 = frame.groundAt(s0, sg * (lf - 1.4));
    const u1 = frame.groundAt(s1, sg * (lf - 1.4));
    g.solid([at(u0, yg), at(u1, yg), at(b1, yg), at(b0, yg), at(u0, yg + 0.35), at(u1, yg + 0.35), at(b1, yg + 0.35), at(b0, yg + 0.35)], [0.9, 0.9, 0.9]);
    g.material = Material.Glass;
    g.solid([at(f0, yg + 0.35), at(f1, yg + 0.35), at(b1, yg + 0.35), at(b0, yg + 0.35), at(f0, yu), at(f1, yu), at(b1, yu), at(b0, yu)], GLASS);
    g.material = Material.Matte;
    const r0 = frame.groundAt(s0, sg * (lf - 2.4));
    const r1 = frame.groundAt(s1, sg * (lf - 2.4));
    g.solid([at(r0, yu), at(r1, yu), at(b1, yu), at(b0, yu), at(r0, yu + 0.55), at(r1, yu + 0.55), at(b1, yu + 0.55), at(b0, yu + 0.55)], ROOF);
  });
  // Race control: a taller glass block at the end of the row.
  {
    const s0 = frame.at(control[0]);
    const s1 = frame.at(control[1]);
    const f0 = frame.groundAt(s0, sg * lf);
    const f1 = frame.groundAt(s1, sg * lf);
    const b0 = frame.groundAt(s0, sg * lb);
    const b1 = frame.groundAt(s1, sg * lb);
    const g = sink.at(Layer.Caster, f0[0], f0[2], Material.Facade);
    const top = base + 19;
    g.solid([at(f0, y0), at(f1, y0), at(b1, y0), at(b0, y0), at(f0, top), at(f1, top), at(b1, top), at(b0, top)], [0.86, 0.86, 0.84], ROOF);
    g.material = Material.Glass;
    const o0 = frame.groundAt(s0, sg * (lf - 0.6));
    const o1 = frame.groundAt(s1, sg * (lf - 0.6));
    g.solid([at(o0, top - 4.2), at(o1, top - 4.2), at(b1, top - 4.2), at(b0, top - 4.2), at(o0, top - 0.6), at(o1, top - 0.6), at(b1, top - 0.6), at(b0, top - 0.6)], GLASS);
  }
  // Paddock: motorhomes facing the garages, trucks behind them.
  const room = pit.paddockOut - pit.buildingOut;
  if (room >= 12) {
    const rows = room >= 26 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      const lat = pit.buildingOut + 5 + r * 11;
      for (let m = bays[0][0] + 4; m + 14 < control[1]; m += 17) {
        const s = frame.at(m + 7);
        const p = frame.groundAt(s, sg * lat);
        const [tx, tz] = frame.tangentAt(s);
        const g = sink.at(Layer.Caster, p[0], p[2], Material.Matte);
        const c = AD_COLORS[(Math.floor(m / 17) * 5 + seed + r) % AD_COLORS.length];
        if (r === 0) {
          g.orientedBox(p[0], p[2], tx, tz, 7, 2.6, p[1] - 0.2, p[1] + 3.2, [0.88, 0.88, 0.88], [0.7, 0.7, 0.7]);
          g.orientedBox(p[0], p[2], tx, tz, 7.02, 2.62, p[1] + 1.4, p[1] + 2.4, c);
          g.material = Material.Glass;
          g.orientedBox(p[0], p[2], tx, tz, 6.4, 2.64, p[1] + 3.2, p[1] + 6.4, GLASS, [0.75, 0.75, 0.75]);
        } else {
          g.orientedBox(p[0], p[2], tx, tz, 7.5, 1.3, p[1] - 0.2, p[1] + 4.0, c, [0.75, 0.75, 0.75]);
        }
      }
    }
  }
  // Keep trees and buildings out of the whole complex.
  for (let m = pit.from; m <= pit.to; m += 8) {
    const s = frame.at(m);
    const p = frame.groundAt(s, sg * ((pit.wallIn + pit.paddockOut) / 2));
    const [tx, tz] = frame.tangentAt(s);
    occupancy.stamp(p[0], p[2], tx, tz, 6, (pit.paddockOut - pit.wallIn) / 2 + 4, 0);
  }
}

function inset(p: P3, q: P3, t: number): P3 {
  return [p[0] + (q[0] - p[0]) * t, p[1], p[2] + (q[2] - p[2]) * t];
}

const CITY_WALLS: readonly RGB[] = [
  [0.93, 0.88, 0.78], [0.9, 0.82, 0.68], [0.95, 0.93, 0.88], [0.88, 0.72, 0.6], [0.86, 0.84, 0.8], [0.95, 0.86, 0.66], [0.8, 0.78, 0.74],
];

/**
 * A town: a row of buildings facing the track just behind the pavement, then blocks packed
 * behind it and climbing the slopes, oriented to the street (the track) close to it and to the
 * district further away.
 */
export function buildCity(sink: ChunkSink, frame: Frame, field: Field, layout: Layout, occupancy: Occupancy, radius: number): void {
  const random = new Random(seedOf(frame.track.id) + 5);

  /** Puts up a building if its footprint is clear of the road, the water and anything built. */
  const building = (x: number, z: number, dx: number, dz: number, half: number, deep: number, height: number): boolean => {
    if (field.isWater(x, z) || !occupancy.freeRect(x, z, dx, dz, half + 1, deep + 1)) return false;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1]]) {
      const px = x + dx * half * u - dz * deep * v;
      const pz = z + dz * half * u + dx * deep * v;
      const pn = field.nodeAt(px, pz);
      if (pn >= 0 && field.index[pn] >= 0) {
        const side = field.lat[pn] >= 0 ? layout.sides[0] : layout.sides[1];
        if (field.dist[pn] < side.barrier[field.index[pn]] + 3) return false;
      }
      if (field.isWater(px, pz)) return false;
    }
    let ground = Infinity;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) ground = Math.min(ground, field.heightAt(x + dx * half * u - dz * deep * v, z + dz * half * u + dx * deep * v));
    const wall = CITY_WALLS[Math.floor(random.next() * CITY_WALLS.length)];
    const roof: RGB = random.next() < 0.35 ? [0.66, 0.38, 0.28] : [0.55, 0.55, 0.54];
    const g = sink.at(Layer.Caster, x, z, Material.Facade);
    g.orientedBox(x, z, dx, dz, half, deep, ground - 1.5, ground + height, wall, roof);
    if (random.next() < 0.4) {
      // A setback storey or a rooftop plant room.
      g.material = Material.Matte;
      g.orientedBox(x, z, dx, dz, half * 0.6, deep * 0.6, ground + height, ground + height + 3, shade(wall, 0.92), roof);
    }
    occupancy.stamp(x, z, dx, dz, half, deep, 1);
    return true;
  };

  // The street front: one building every ~20 m, its face a pavement's width behind the barrier.
  const { cx, cy, tx, ty, n } = frame.track;
  for (const side of layout.sides) {
    for (let i = 0; i < n; i += 4) {
      if (side.busy[i]) continue;
      const deep = 5 + random.next() * 4;
      const front = side.barrier[i] + 3.5;
      if (side.room[i] < front + 2 * deep + 1) continue;
      const lat = side.sign * (front + deep);
      const tall = random.next();
      building(cx[i] + ty[i] * lat, cy[i] - tx[i] * lat, tx[i], ty[i], 7 + random.next() * 2.5, deep, 12 + tall * tall * 34);
    }
  }

  const spacing = 27;
  const x0 = field.centerX - radius;
  const z0 = field.centerZ - radius;
  for (let gz = 0; gz * spacing < radius * 2; gz++) {
    for (let gx = 0; gx * spacing < radius * 2; gx++) {
      const x = x0 + (gx + 0.5 + (random.next() - 0.5) * 0.5) * spacing;
      const z = z0 + (gz + 0.5 + (random.next() - 0.5) * 0.5) * spacing;
      const node = field.nodeAt(x, z);
      const near = node >= 0 && field.index[node] >= 0;
      const d = near ? field.dist[node] : Math.max(REACH, field.macroDistanceAt(x, z));
      if (d > radius) continue;
      let dx = 1;
      let dz = 0;
      if (near) {
        const i = field.index[node];
        dx = tx[i];
        dz = ty[i];
      } else {
        const a = Math.floor(valueNoise(x / 600, z / 600, 9) * 4) * (Math.PI / 8) + 0.3;
        dx = Math.cos(a);
        dz = Math.sin(a);
      }
      const tall = random.next();
      building(x, z, dx, dz, 6 + random.next() * 6, 5.5 + random.next() * 5, d < 400 ? 9 + tall * tall * 42 : 7 + tall * 20);
    }
  }
}
