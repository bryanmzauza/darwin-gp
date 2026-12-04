import { Material } from '../mesh';
import type { Frame } from './frame';
import { Layer, shade, type ChunkSink, type Geometry, type P3, type RGB } from './geometry';
import { Barrier, garageBays, type Layout, type Side, type Spot } from './layout';
import { hash2, seedOf } from './noise';
import type { Occupancy } from './occupancy';
import type { Theme } from './themes';

const STEEL: RGB = [0.62, 0.64, 0.66];
const POST: RGB = [0.42, 0.43, 0.45];
const CONCRETE: RGB = [0.8, 0.8, 0.78];
const RUBBER: RGB = [0.07, 0.07, 0.08];
const BLACK: RGB = [0.05, 0.05, 0.06];
const WHITE: RGB = [0.93, 0.93, 0.91];
const ORANGE: RGB = [0.95, 0.46, 0.1];

/** Advertising is only blocks of colour: no names, no logos. */
export const AD_COLORS: readonly RGB[] = [
  [0.86, 0.1, 0.1], [0.96, 0.8, 0.1], [0.1, 0.3, 0.76], [0.08, 0.52, 0.3], [0.95, 0.95, 0.95],
  [0.08, 0.08, 0.1], [0.96, 0.46, 0.05], [0.5, 0.12, 0.55], [0.08, 0.62, 0.74], [0.75, 0.05, 0.2],
];

/** Tyre-wall belt and barrier-block colour pairs; each circuit gets one. */
const BELTS: ReadonlyArray<readonly [RGB, RGB]> = [
  [[0.1, 0.28, 0.72], [0.93, 0.93, 0.93]],
  [[0.82, 0.1, 0.1], [0.93, 0.93, 0.93]],
  [[0.1, 0.28, 0.72], [0.82, 0.1, 0.1]],
  [[0.1, 0.45, 0.25], [0.93, 0.93, 0.93]],
];

/**
 * Pixel letters for the few signs a circuit has: distance boards before the braking zones and
 * the DRS boards. 5 × 7, one string per row.
 */
const GLYPHS: Record<string, readonly string[]> = {
  '0': [' ### ', '#   #', '#  ##', '# # #', '##  #', '#   #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', '  #  ', '  #  ', ' ### '],
  '5': ['#####', '#    ', '#### ', '    #', '    #', '#   #', ' ### '],
  D: ['#### ', '#   #', '#   #', '#   #', '#   #', '#   #', '#### '],
  R: ['#### ', '#   #', '#   #', '#### ', '# #  ', '#  # ', '#   #'],
  S: [' ####', '#    ', '#    ', ' ### ', '    #', '    #', '#### '],
};

/**
 * Writes `text` on a vertical plane: `origin` is the centre of the text, (rx, rz) the plan
 * direction of the text's x axis, `size` the height of a letter.
 */
export function letters(g: Geometry, text: string, origin: P3, rx: number, rz: number, size: number, c: RGB): void {
  const px = size / 7;
  const width = (text.length * 6 - 1) * px;
  const x0 = -width / 2;
  for (let k = 0; k < text.length; k++) {
    const glyph = GLYPHS[text[k]];
    if (!glyph) continue;
    for (let row = 0; row < 7; row++) {
      const line = glyph[row];
      for (let col = 0; col < 5; ) {
        if (line[col] !== '#') {
          col++;
          continue;
        }
        let end = col;
        while (end < 5 && line[end] === '#') end++;
        const a = x0 + (k * 6 + col) * px;
        const b = x0 + (k * 6 + end) * px;
        const top = size / 2 - row * px;
        const p = (u: number, v: number): P3 => [origin[0] + rx * u, origin[1] + v, origin[2] + rz * u];
        g.face(p(a, top - px), p(b, top - px), p(b, top), p(a, top), c);
        col = end;
      }
    }
  }
}

/**
 * Everything that stands along the track: barriers of every kind with their debris fences and
 * advertising, the pit wall, the start gantry and its lights, distance and DRS boards, marshal
 * posts, camera towers, a bridge over a straight and, under the desert sky, floodlights.
 */
export function buildTrackside(sink: ChunkSink, frame: Frame, layout: Layout, theme: Theme, occupancy: Occupancy): void {
  const seed = seedOf(frame.track.id);
  const belt = BELTS[seed % BELTS.length];
  for (const side of layout.sides) buildBarriers(sink, frame, side, belt, seed);
  if (layout.pit) buildPitWall(sink, frame, layout, seed);
  buildGantry(sink, frame, layout);
  for (const b of layout.boards) board(sink, frame, b, String(b.metres), 1.0, 1.25);
  for (const b of layout.drsBoards) board(sink, frame, b, 'DRS', 1.7, 0.9);
  for (const m of layout.marshals) marshalPost(sink, frame, m, occupancy);
  for (const spot of layout.tvSpots) if (spot.tower) cameraTower(sink, frame, spot, occupancy);
  for (const i of layout.bridges) bridge(sink, frame, layout, i, seed, occupancy);
  if (theme.id === 'desert') floodlights(sink, frame, layout, occupancy);
}

function buildBarriers(sink: ChunkSink, frame: Frame, side: Side, belt: readonly [RGB, RGB], seed: number): void {
  const sg = side.sign;
  for (let i = 0; i < frame.n; i++) {
    const t = side.barrierType[i];
    if (t === Barrier.None) continue;
    const j = frame.wrap(i + 1);
    const b0 = side.barrier[i];
    const b1 = side.barrier[j];
    const a = frame.ground(i, sg * b0);
    const b = frame.ground(i + 1, sg * b1);
    const g = sink.at(Layer.Caster, a[0], a[2], Material.Matte);
    const out = (p: P3, k: number, d: number, y: number): P3 => {
      const q = frame.ground(k, sg * ((k === i ? b0 : b1) + d));
      return [q[0], p[1] + y, q[2]];
    };
    let top = 1.05;
    if (t === Barrier.Armco) {
      // Double guard-rail: two W-beams with a gap between them, on posts every 2.5 m.
      g.material = Material.Metal;
      for (const [y0, y1] of [[0.42, 0.72], [0.8, 1.1]]) {
        g.face(out(a, i, 0, y0), out(b, i + 1, 0, y0), out(b, i + 1, 0, y1), out(a, i, 0, y1), STEEL);
        g.face(out(a, i, 0, y1), out(b, i + 1, 0, y1), out(b, i + 1, 0.08, y1), out(a, i, 0.08, y1), shade(STEEL, 0.85));
      }
      g.material = Material.Matte;
      for (const u of [0, 0.5]) {
        const p = lerpP(out(a, i, 0.16, 0), out(b, i + 1, 0.16, 0), u);
        g.box(p[0] - 0.06, p[0] + 0.06, p[1] - 0.3, p[1] + 1.05, p[2] - 0.06, p[2] + 0.06, POST);
      }
    } else if (t === Barrier.Tyres) {
      // Tyres stacked four high behind a belt; the belt colours change every three segments.
      const c = Math.floor(i / 3) % 2 === 0 ? belt[0] : belt[1];
      g.solid([out(a, i, 0, -0.3), out(b, i + 1, 0, -0.3), out(b, i + 1, 1.3, -0.3), out(a, i, 1.3, -0.3), out(a, i, 0, 1.0), out(b, i + 1, 0, 1.0), out(b, i + 1, 1.3, 1.0), out(a, i, 1.3, 1.0)], c, RUBBER);
      top = 1.0;
    } else if (t === Barrier.Blocks) {
      // Interlocking blocks, about 1.5 m each, in alternating colours.
      for (let k = 0; k < 3; k++) {
        const p0 = lerpP(a, b, k / 3 + 0.01);
        const p1 = lerpP(a, b, (k + 1) / 3 - 0.01);
        const lat0 = b0 + (b1 - b0) * (k / 3);
        const lat1 = b0 + (b1 - b0) * ((k + 1) / 3);
        const q0 = frame.groundAt(i + k / 3 + 0.01, sg * (lat0 + 0.9));
        const q1 = frame.groundAt(i + (k + 1) / 3 - 0.01, sg * (lat1 + 0.9));
        const c = (i * 3 + k) % 2 === 0 ? belt[0] : WHITE;
        g.solid([[p0[0], p0[1] - 0.2, p0[2]], [p1[0], p1[1] - 0.2, p1[2]], [q1[0], p1[1] - 0.2, q1[2]], [q0[0], p0[1] - 0.2, q0[2]], [p0[0], p0[1] + 1.15, p0[2]], [p1[0], p1[1] + 1.15, p1[2]], [q1[0], p1[1] + 1.15, q1[2]], [q0[0], p0[1] + 1.15, q0[2]]], c, shade(c, 0.85));
      }
      top = 1.15;
    } else {
      g.solid([out(a, i, 0, -0.3), out(b, i + 1, 0, -0.3), out(b, i + 1, 0.45, -0.3), out(a, i, 0.45, -0.3), out(a, i, 0, 1.1), out(b, i + 1, 0, 1.1), out(b, i + 1, 0.45, 1.1), out(a, i, 0.45, 1.1)], CONCRETE, shade(CONCRETE, 0.92));
      top = 1.1;
      // Advertising on the face of walls: boards of two colour blocks, now and then a gap.
      const h = hash2(Math.floor(i / 2), sg, seed);
      if (h < 0.7) {
        const c1 = AD_COLORS[Math.floor(h * 97) % AD_COLORS.length];
        const c2 = AD_COLORS[Math.floor(h * 331) % AD_COLORS.length];
        const mid = lerpP(out(a, i, -0.02, 0), out(b, i + 1, -0.02, 0), 0.62);
        g.face(out(a, i, -0.02, 0.12), mid.map((v, k) => (k === 1 ? v + 0.12 : v)) as unknown as P3, [mid[0], mid[1] + 0.98, mid[2]], out(a, i, -0.02, 0.98), c1);
        g.face([mid[0], mid[1] + 0.12, mid[2]], out(b, i + 1, -0.02, 0.12), out(b, i + 1, -0.02, 0.98), [mid[0], mid[1] + 0.98, mid[2]], c2);
      }
    }
    if (side.fence[i]) {
      // Debris fence: posts, a top rail and the mesh, which is drawn see-through.
      const p = out(a, i, 0.15, top);
      g.box(p[0] - 0.05, p[0] + 0.05, p[1] - 0.2, p[1] + 3.3, p[2] - 0.05, p[2] + 0.05, POST);
      const f = sink.at(Layer.Fence, a[0], a[2], Material.Fence);
      f.face(out(a, i, 0.15, top), out(b, i + 1, 0.15, top), out(b, i + 1, 0.15, top + 3.2), out(a, i, 0.15, top + 3.2), [0.6, 0.62, 0.63]);
      g.face(out(a, i, 0.15, top + 3.2), out(b, i + 1, 0.15, top + 3.2), out(b, i + 1, 0.15, top + 3.3), out(a, i, 0.15, top + 3.3), POST);
    }
  }
}

function lerpP(a: P3, b: P3, t: number): P3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** The pit wall: concrete with a high fence, and the teams' little roofed stands behind it. */
function buildPitWall(sink: ChunkSink, frame: Frame, layout: Layout, seed: number): void {
  const pit = layout.pit!;
  const sg = pit.sign;
  const s0 = frame.at(pit.wallFrom);
  const s1 = frame.at(pit.wallTo);
  for (let s = Math.floor(s0); s < s1; s++) {
    const a0 = frame.groundAt(Math.max(s, s0), sg * pit.wallIn);
    const b0 = frame.groundAt(Math.min(s + 1, s1), sg * pit.wallIn);
    const a1 = frame.groundAt(Math.max(s, s0), sg * pit.wallOut);
    const b1 = frame.groundAt(Math.min(s + 1, s1), sg * pit.wallOut);
    const g = sink.at(Layer.Caster, a0[0], a0[2], Material.Matte);
    const up = (p: P3, y: number): P3 => [p[0], p[1] + y, p[2]];
    g.solid([up(a0, -0.3), up(b0, -0.3), up(b1, -0.3), up(a1, -0.3), up(a0, 1.05), up(b0, 1.05), up(b1, 1.05), up(a1, 1.05)], CONCRETE, shade(CONCRETE, 0.9));
    const mid = lerpP(a0, a1, 0.5);
    g.box(mid[0] - 0.06, mid[0] + 0.06, mid[1] + 1, mid[1] + 4.6, mid[2] - 0.06, mid[2] + 0.06, POST);
    const bm = lerpP(b0, b1, 0.5);
    const f = sink.at(Layer.Fence, a0[0], a0[2], Material.Fence);
    f.face(up(mid, 1.05), up(bm, 1.05), up(bm, 4.5), up(mid, 4.5), [0.6, 0.62, 0.63]);
    g.face(up(mid, 4.5), up(bm, 4.5), up(bm, 4.62), up(mid, 4.62), POST);
    // Advertising along the track side of the wall.
    const c = AD_COLORS[Math.floor(hash2(Math.floor(s / 2), 7, seed) * AD_COLORS.length)];
    const o0 = frame.groundAt(Math.max(s, s0), sg * (pit.wallIn - 0.02));
    const o1 = frame.groundAt(Math.min(s + 1, s1), sg * (pit.wallIn - 0.02));
    g.face(up(o0, 0.15), up(o1, 0.15), up(o1, 0.95), up(o0, 0.95), c);
  }
  // Team stands on the pit-lane side of the wall, one per pair of garages.
  const { bays } = garageBays(pit);
  for (let k = 0; k < bays.length; k += 2) {
    const m = frame.at((bays[k][0] + bays[k][1]) / 2);
    const [dx, dz] = frame.tangentAt(m);
    const p = frame.groundAt(m, sg * (pit.wallOut + 1.5));
    const g = sink.at(Layer.Caster, p[0], p[2], Material.Matte);
    const team = AD_COLORS[(k * 3 + seed) % AD_COLORS.length];
    g.orientedBox(p[0], p[2], dx, dz, 2.2, 0.9, p[1], p[1] + 1.15, [0.18, 0.19, 0.21], team);
    for (const u of [-2, 2]) g.box(p[0] + dx * u - 0.05, p[0] + dx * u + 0.05, p[1], p[1] + 3.2, p[2] + dz * u - 0.05, p[2] + dz * u + 0.05, POST);
    g.orientedBox(p[0], p[2], dx, dz, 2.5, 1.2, p[1] + 3.2, p[1] + 3.35, [0.2, 0.21, 0.23], [0.24, 0.25, 0.27]);
  }
}

/** Start gantry over the line: two posts, a truss, five pairs of light units facing the grid. */
function buildGantry(sink: ChunkSink, frame: Frame, layout: Layout): void {
  const [left, right] = layout.sides;
  const pitSign = layout.pit?.sign ?? 0;
  const latOf = (side: Side) => (pitSign === side.sign ? layout.pit!.wallIn + 0.55 : side.barrier[0] + 0.9);
  const pl = frame.ground(0, latOf(left));
  const pr = frame.ground(0, -latOf(right));
  const g = sink.at(Layer.Caster, pl[0], pl[2], Material.Matte);
  const [tx, tz] = frame.tangentAt(0);
  const base = frame.road(0, 0)[1];
  const y0 = base + 6.2;
  const y1 = base + 7.5;
  for (const p of [pl, pr]) g.orientedBox(p[0], p[2], tx, tz, 0.4, 0.4, p[1] - 0.4, y1 + 0.3, [0.22, 0.23, 0.25]);
  // The beam: a box from post to post, 1 m deep along the track.
  const corner = (p: P3, along: number, y: number): P3 => [p[0] + tx * along, y, p[2] + tz * along];
  g.solid([corner(pl, -0.5, y0), corner(pl, 0.5, y0), corner(pr, 0.5, y0), corner(pr, -0.5, y0), corner(pl, -0.5, y1), corner(pl, 0.5, y1), corner(pr, 0.5, y1), corner(pr, -0.5, y1)], [0.2, 0.21, 0.23], [0.3, 0.31, 0.33]);
  // Five light units across the middle of the road, facing the cars on the grid.
  const width = Math.hypot(pr[0] - pl[0], pr[2] - pl[2]);
  const rx = (pr[0] - pl[0]) / width;
  const rz = (pr[2] - pl[2]) / width;
  const centre = width / 2;
  for (let u = 0; u < 5; u++) {
    const off = centre + (u - 2) * 1.0;
    const cx = pl[0] + rx * off - tx * 0.62;
    const cz = pl[2] + rz * off - tz * 0.62;
    g.material = Material.Matte;
    g.orientedBox(cx, cz, tx, tz, 0.12, 0.36, y0 - 0.15, y1 - 0.1, BLACK);
    g.material = Material.Glass;
    for (let k = 0; k < 4; k++) {
      const y = y1 - 0.38 - k * 0.3;
      for (const side of [-0.15, 0.15]) {
        const lx = cx + rx * side - tx * 0.13;
        const lz = cz + rz * side - tz * 0.13;
        g.face([lx - rx * 0.1, y - 0.1, lz - rz * 0.1], [lx + rx * 0.1, y - 0.1, lz + rz * 0.1], [lx + rx * 0.1, y + 0.1, lz + rz * 0.1], [lx - rx * 0.1, y + 0.1, lz - rz * 0.1], k < 2 ? [0.32, 0.03, 0.03] : [0.05, 0.05, 0.05]);
      }
    }
  }
}

/** A sign on two legs, facing the cars that come towards it. */
function board(sink: ChunkSink, frame: Frame, spot: Spot, text: string, width: number, height: number): void {
  const p = frame.ground(spot.i, spot.sign * spot.lat);
  const [tx, tz] = frame.tangentAt(spot.i);
  const g = sink.at(Layer.Caster, p[0], p[2], Material.Matte);
  const bottom = p[1] + 0.55;
  for (const u of [-width * 0.35, width * 0.35]) {
    const x = p[0] + tz * u;
    const z = p[2] - tx * u;
    g.box(x - 0.04, x + 0.04, p[1] - 0.2, bottom + 0.2, z - 0.04, z + 0.04, POST);
  }
  g.orientedBox(p[0], p[2], tx, tz, 0.04, width / 2, bottom, bottom + height, WHITE);
  // Text on the face the drivers see: its x axis runs to their right.
  g.material = Material.Kerb;
  letters(g, text, [p[0] - tx * 0.045, bottom + height / 2, p[2] - tz * 0.045], -tz, tx, height * 0.62, BLACK);
}

/** Marshal post: a small hut with an orange roof and a light panel by the barrier. */
function marshalPost(sink: ChunkSink, frame: Frame, spot: Spot, occupancy: Occupancy): void {
  const p = frame.ground(spot.i, spot.sign * spot.lat);
  const [tx, tz] = frame.tangentAt(spot.i);
  const g = sink.at(Layer.Caster, p[0], p[2], Material.Matte);
  g.orientedBox(p[0], p[2], tx, tz, 1.3, 1.1, p[1] - 0.3, p[1] + 2.4, [0.88, 0.88, 0.86]);
  g.orientedBox(p[0], p[2], tx, tz, 1.6, 1.4, p[1] + 2.4, p[1] + 2.6, ORANGE);
  // Dark windows facing the track.
  const fx = p[0] - tz * spot.sign * 1.12;
  const fz = p[2] + tx * spot.sign * 1.12;
  g.material = Material.Glass;
  g.orientedBox(fx, fz, tx, tz, 0.9, 0.02, p[1] + 1.2, p[1] + 2.0, [0.12, 0.14, 0.16]);
  g.material = Material.Matte;
  const q = frame.groundAt(spot.i + 0.4, spot.sign * (spot.lat - 1.9));
  g.box(q[0] - 0.05, q[0] + 0.05, q[1] - 0.2, q[1] + 2.0, q[2] - 0.05, q[2] + 0.05, POST);
  g.orientedBox(q[0], q[2], -tz * spot.sign, tx * spot.sign, 0.05, 0.55, q[1] + 1.5, q[1] + 2.3, BLACK);
  occupancy.stamp(p[0], p[2], tx, tz, 1.6, 1.4, 4);
}

/** Scaffold tower for a trackside TV camera; the camera itself is the viewer's eye above it. */
function cameraTower(sink: ChunkSink, frame: Frame, spot: Spot, occupancy: Occupancy): void {
  const p = frame.ground(spot.i, spot.sign * spot.lat);
  const g = sink.at(Layer.Caster, p[0], p[2], Material.Matte);
  // The lens is 12 m up; the platform stays well below it, out of the shot.
  const h = 8.6;
  const r = 0.9;
  for (const [u, v] of [[-r, -r], [r, -r], [r, r], [-r, r]]) g.box(p[0] + u - 0.05, p[0] + u + 0.05, p[1] - 0.3, p[1] + h, p[2] + v - 0.05, p[2] + v + 0.05, POST);
  for (const y of [3, 6, h - 0.1]) {
    g.box(p[0] - r, p[0] + r, p[1] + y - 0.04, p[1] + y + 0.04, p[2] - r - 0.04, p[2] - r + 0.04, POST);
    g.box(p[0] - r, p[0] + r, p[1] + y - 0.04, p[1] + y + 0.04, p[2] + r - 0.04, p[2] + r + 0.04, POST);
    g.box(p[0] - r - 0.04, p[0] - r + 0.04, p[1] + y - 0.04, p[1] + y + 0.04, p[2] - r, p[2] + r, POST);
    g.box(p[0] + r - 0.04, p[0] + r + 0.04, p[1] + y - 0.04, p[1] + y + 0.04, p[2] - r, p[2] + r, POST);
  }
  g.box(p[0] - r - 0.1, p[0] + r + 0.1, p[1] + h - 0.12, p[1] + h, p[2] - r - 0.1, p[2] + r + 0.1, [0.35, 0.36, 0.38]);
  // Keep the trees away from the tower and out of its view of the track.
  occupancy.stampDisk(p[0], p[2], 20);
  for (const ahead of [-70, -35, 35, 70]) {
    const q = frame.groundAt(spot.i + ahead / frame.spacing, spot.sign * spot.lat * 0.6);
    occupancy.stamp((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, (q[0] - p[0]) / Math.hypot(q[0] - p[0], q[2] - p[2]), (q[2] - p[2]) / Math.hypot(q[0] - p[0], q[2] - p[2]), Math.hypot(q[0] - p[0], q[2] - p[2]) / 2, 9);
  }
}

/** A footbridge over a long straight, its sides covered in advertising. */
function bridge(sink: ChunkSink, frame: Frame, layout: Layout, i: number, seed: number, occupancy: Occupancy): void {
  const [tx, tz] = frame.tangentAt(i);
  const ends = layout.sides.map((side) => frame.ground(i, side.sign * (side.barrier[i] + 3)));
  const deck = Math.max(ends[0][1], ends[1][1], frame.road(i, 0)[1]) + 6.6;
  const g = sink.at(Layer.Caster, ends[0][0], ends[0][2], Material.Matte);
  for (const p of ends) {
    g.orientedBox(p[0], p[2], tx, tz, 1.6, 1.4, p[1] - 0.3, deck + 2.4, [0.72, 0.72, 0.7]);
    occupancy.stamp(p[0], p[2], tx, tz, 1.6, 1.4, 5);
  }
  const corner = (p: P3, along: number, y: number): P3 => [p[0] + tx * along, y, p[2] + tz * along];
  const [a, b] = ends;
  g.solid([corner(a, -1.4, deck), corner(a, 1.4, deck), corner(b, 1.4, deck), corner(b, -1.4, deck), corner(a, -1.4, deck + 1.8), corner(a, 1.4, deck + 1.8), corner(b, 1.4, deck + 1.8), corner(b, -1.4, deck + 1.8)], [0.85, 0.85, 0.84]);
  // Advertising panels on both faces, in blocks across the span.
  const span = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const blocks = Math.max(2, Math.round(span / 8));
  for (const face of [-1.42, 1.42]) {
    for (let k = 0; k < blocks; k++) {
      const c = AD_COLORS[Math.floor(hash2(k, face > 0 ? 1 : 2, seed) * AD_COLORS.length)];
      const u0 = k / blocks;
      const u1 = (k + 1) / blocks;
      const p0 = lerpP(a, b, u0);
      const p1 = lerpP(a, b, u1);
      g.face(corner(p0, face, deck + 0.15), corner(p1, face, deck + 0.15), corner(p1, face, deck + 1.65), corner(p0, face, deck + 1.65), c);
    }
  }
}

/** The floodlight poles that ring a desert circuit for its night races. */
function floodlights(sink: ChunkSink, frame: Frame, layout: Layout, occupancy: Occupancy): void {
  const every = Math.round(75 / frame.spacing);
  for (const side of layout.sides) {
    for (let i = side.sign > 0 ? 0 : Math.floor(every / 2); i < frame.n; i += every) {
      const lat = side.barrier[i] + 5;
      if (side.busy[i] || side.room[i] < lat + 3) continue;
      const p = frame.ground(i, side.sign * lat);
      if (!occupancy.free(p[0], p[2])) continue;
      const g = sink.at(Layer.Caster, p[0], p[2], Material.Metal);
      g.prism(p[0], p[1] - 0.5, p[2], 0.28, p[1] + 26, 0.16, 6, [0.62, 0.63, 0.64]);
      const [tx, tz] = frame.tangentAt(i);
      g.material = Material.Matte;
      g.orientedBox(p[0] + tz * side.sign * 0.5, p[2] - tx * side.sign * 0.5, tx, tz, 1.8, 0.4, p[1] + 25.2, p[1] + 27.2, [0.3, 0.31, 0.33]);
      occupancy.stampDisk(p[0], p[2], 3);
    }
  }
}
