import { Material, type MaterialId } from '../mesh';
import { smooth } from './field';
import type { Frame } from './frame';
import { Layer, mix, shade, type ChunkSink, type P3, type RGB } from './geometry';
import { garageBays, Runoff, type Layout, type Pit, type Side } from './layout';
import { hash2 } from './noise';
import type { Theme } from './themes';

export const ASPHALT: RGB = [0.25, 0.26, 0.28];
const RUNOFF_ASPHALT: RGB = [0.34, 0.35, 0.37];
const PIT_ASPHALT: RGB = [0.29, 0.3, 0.32];
const CONCRETE: RGB = [0.62, 0.62, 0.6];
/** Pavement behind the barriers of a street circuit. */
const PAVEMENT: RGB = [0.47, 0.47, 0.46];
const PADDOCK: RGB = [0.36, 0.37, 0.38];
export const WHITE: RGB = [0.93, 0.93, 0.9];
const KERB_RED: RGB = [0.78, 0.12, 0.1];
const KERB_WHITE: RGB = [0.93, 0.93, 0.9];
const YELLOW: RGB = [0.92, 0.74, 0.12];

/**
 * The road and everything painted on or laid beside it: asphalt with its rubbered racing line,
 * edge lines, kerbs, the grid and the line, the pit lane, and the strips on either side (verge,
 * gravel or asphalt run-off, pit apron, paddock) out to a little behind the barriers.
 */
export function buildRoad(sink: ChunkSink, frame: Frame, layout: Layout, theme: Theme): void {
  const { n, hw } = frame;

  // ---------- Asphalt ----------
  const lanes = 8;
  for (let i = 0; i < n; i++) {
    const mid = frame.road(i, 0);
    const g = sink.at(Layer.Flat, mid[0], mid[2], Material.Asphalt);
    const first = g.vertexCount;
    for (const k of [i, i + 1]) {
      const kk = frame.wrap(k);
      const nrm = frame.normal(kk);
      // Patches of newer and older surface, a darker band where the cars run, darker still
      // where they brake, and dusty edges nobody drives on.
      const patch = 1 + 0.07 * (hash2(Math.floor(kk / 9), 0, 5) - 0.5) + 0.03 * (hash2(kk, 1, 5) - 0.5);
      for (let l = 0; l <= lanes; l++) {
        const lat = hw - (2 * hw * l) / lanes;
        const line = Math.exp(-(((lat - layout.racingLine[kk]) / 1.7) ** 2));
        const rubber = 1 - line * (0.13 + 0.12 * layout.braking[kk]) - 0.03;
        const dust = 1 + 0.08 * smooth(hw - 1.6, hw, Math.abs(lat));
        const p = frame.road(kk, lat);
        g.vertex(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], shade(ASPHALT, patch * rubber * dust));
      }
    }
    for (let l = 0; l < lanes; l++) g.quad(first + l, first + l + 1, first + lanes + 2 + l, first + lanes + 1 + l);
  }

  // ---------- Edge lines ----------
  for (const sign of [1, -1]) strip(sink, frame, () => [sign * (hw - 0.62), sign * (hw - 0.42)], () => WHITE, Material.Kerb, 0.02);

  // ---------- Kerbs ----------
  for (const side of layout.sides) buildKerbs(sink, frame, side);

  // ---------- Start/finish line and the grid ----------
  {
    const squares = Math.round((2 * hw) / 1.0);
    const w = (2 * hw) / squares;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < squares; col++) {
        const c = (row + col) & 1 ? WHITE : [0.08, 0.08, 0.09] as RGB;
        const s0 = frame.at(-1 + row);
        const s1 = frame.at(row);
        const a = hw - col * w;
        const b = a - w;
        paint(sink, frame, s0, s1, a, b, c, 0.021);
      }
    }
    // Twenty grid slots, staggered, the pole on the side of the racing line into the first corner.
    const first = layout.corners.find((c) => c.start > 0) ?? layout.corners[0];
    const pole = first ? first.sign : 1;
    for (let k = 0; k < 20; k++) {
      const sign = k % 2 === 0 ? pole : -pole;
      const lat = sign * hw * 0.45;
      const front = -10 - 8 * k;
      paint(sink, frame, frame.at(front - 0.25), frame.at(front), lat + 1.2, lat - 1.2, WHITE, 0.021);
      paint(sink, frame, frame.at(front - 1.6), frame.at(front - 0.25), lat + 1.2, lat + 1.05, WHITE, 0.021);
      paint(sink, frame, frame.at(front - 1.6), frame.at(front - 0.25), lat - 1.05, lat - 1.2, WHITE, 0.021);
    }
  }

  // ---------- Beside the road ----------
  for (const side of layout.sides) buildSideStrips(sink, frame, layout, theme, side);
  if (layout.pit) buildPitMarkings(sink, frame, layout.pit);
}

/** A quad painted on the road between two fractional samples and two lateral offsets. */
export function paint(sink: ChunkSink, frame: Frame, s0: number, s1: number, a: number, b: number, c: RGB, lift: number, onGround = false): void {
  const p = (s: number, lat: number) => (onGround ? frame.groundAt(s, lat, lift) : frame.roadAt(s, lat, lift));
  const p0 = p(s0, a);
  const g = sink.at(Layer.Flat, p0[0], p0[2], Material.Kerb);
  g.face(p0, p(s1, a), p(s1, b), p(s0, b), c);
}

/** A strip along the whole lap between two lateral offsets; `color` returns null to leave a gap. */
function strip(sink: ChunkSink, frame: Frame, lats: (i: number) => [number, number], color: (i: number) => RGB | null, material: MaterialId, lift: number): void {
  for (let i = 0; i < frame.n; i++) {
    const c = color(i);
    if (!c) continue;
    const [a0, b0] = lats(i);
    const [a1, b1] = lats(i + 1);
    const p0 = frame.road(i, a0, lift);
    const g = sink.at(Layer.Flat, p0[0], p0[2], material);
    const n0 = frame.normal(i);
    const n1 = frame.normal(i + 1);
    const p1 = frame.road(i, b0, lift);
    const p2 = frame.road(i + 1, b1, lift);
    const p3 = frame.road(i + 1, a1, lift);
    const v0 = g.vertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], c);
    const v1 = g.vertex(p1[0], p1[1], p1[2], n0[0], n0[1], n0[2], c);
    const v2 = g.vertex(p2[0], p2[1], p2[2], n1[0], n1[1], n1[2], c);
    const v3 = g.vertex(p3[0], p3[1], p3[2], n1[0], n1[1], n1[2], c);
    g.quad(v0, v1, v2, v3);
  }
}

/**
 * Kerbs: red and white blocks about 1.2 m long, raised a few centimetres with a rounded inner
 * edge, overlapping the last half metre of asphalt and running out over the verge, with angled
 * ends where they start and stop.
 */
function buildKerbs(sink: ChunkSink, frame: Frame, side: Side): void {
  const { n, hw } = frame;
  const sg = side.sign;
  const stripes = 4;
  for (let i = 0; i < n; i++) {
    const w0 = side.kerb[i];
    const w1 = side.kerb[frame.wrap(i + 1)];
    if (w0 <= 0 && w1 <= 0) continue;
    // A kerb that starts or stops in this segment does so half-way, with an angled end.
    const widthAt = (t: number): number => {
      if (w0 > 0 && w1 > 0) return w0 + (w1 - w0) * t;
      if (w0 > 0) return t <= 0.25 ? w0 : w0 + (0.1 - w0) * Math.min(1, (t - 0.25) / 0.25);
      return t >= 0.75 ? w1 : 0.1 + (w1 - 0.1) * Math.max(0, (t - 0.5) / 0.25);
    };
    for (let k = 0; k < stripes; k++) {
      const ta = k / stripes;
      const tb = (k + 1) / stripes;
      if ((w0 <= 0 && tb <= 0.5) || (w1 <= 0 && ta >= 0.5)) continue;
      const s0 = i + ta;
      const s1 = i + tb;
      const wa = widthAt(ta);
      const wb = widthAt(tb);
      const c = ((i * stripes + k) & 1) === 0 ? KERB_RED : KERB_WHITE;
      const inner = hw - 0.42;
      const p0 = frame.groundAt(s0, sg * inner);
      const g = sink.at(Layer.Flat, p0[0], p0[2], Material.Kerb);
      // Cross-section: inner edge flush, rounded up to the flat top, then a short drop at the back.
      const section = (s: number, w: number): P3[] => [
        frame.groundAt(s, sg * inner, 0.012),
        frame.groundAt(s, sg * (inner + Math.min(0.3, w * 0.3)), 0.055),
        frame.groundAt(s, sg * (inner + w), 0.055),
        frame.groundAt(s, sg * (inner + w + 0.06), -0.05),
      ];
      const a = section(s0, wa);
      const b = section(s1, wb);
      for (let q = 0; q < 3; q++) g.face(a[q], a[q + 1], b[q + 1], b[q], q === 2 ? shade(c, 0.8) : c);
    }
  }
}

interface Band {
  /** Outer lateral edge (from the centreline) of this band at sample i. */
  edge: (i: number) => number;
  style: (i: number) => [MaterialId, RGB] | null;
}

/**
 * Strips beside the road on one side, each from the previous one's outer edge to its own:
 * shoulder, inner verge, run-off, pit lane, garage apron, paddock, outer verge out to the
 * barrier, and a strip behind the barrier that fades into the land.
 */
function buildSideStrips(sink: ChunkSink, frame: Frame, layout: Layout, theme: Theme, side: Side): void {
  const { n, hw, spacing } = frame;
  const sg = side.sign;
  const pit = layout.pit && layout.pit.sign === sg ? layout.pit : null;
  /** Where sample i is along the pit lane: 0 outside, the lane's opening fraction inside (0 … 1). */
  const pitOpen = (i: number): number => {
    if (!pit) return 0;
    let m = frame.wrap(i) * spacing;
    if (m > frame.track.length / 2) m -= frame.track.length;
    if (m < pit.from || m > pit.to) return 0;
    const open = Math.min(smooth(pit.from, pit.wallFrom, m), 1 - smooth(pit.wallTo, pit.to, m));
    return Math.max(0.02, open);
  };
  const inPit = (i: number) => pitOpen(i) > 0;
  const walled = (i: number) => {
    if (!pit) return false;
    let m = frame.wrap(i) * spacing;
    if (m > frame.track.length / 2) m -= frame.track.length;
    return m >= pit.wallFrom && m <= pit.wallTo;
  };
  const grass = theme.sandy ? Material.Sand : Material.Grass;
  const stripe = (i: number): RGB => shade(theme.verge, (Math.floor(frame.wrap(i) / 2) & 1) === 0 ? 1.05 : 0.95);
  const bands: Band[] = [
    { edge: () => hw + 0.45, style: () => [Material.Asphalt, shade(ASPHALT, 1.06)] },
    {
      edge: (i) => (inPit(i) ? (walled(i) ? pit!.wallOut : hw + 0.45) : side.runoffFrom[frame.wrap(i)]),
      style: (i) => (inPit(i) ? [Material.Asphalt, CONCRETE] : [grass, theme.id === 'city' ? PAVEMENT : stripe(i)]),
    },
    {
      edge: (i) => (inPit(i) ? hw + 0.45 : side.runoffTo[frame.wrap(i)]),
      style: (i) => {
        const t = side.runoffType[frame.wrap(i)] || side.runoffType[frame.wrap(i + 1)];
        return t === Runoff.Gravel ? [Material.Gravel, theme.gravel] : t === Runoff.Asphalt ? [Material.Asphalt, RUNOFF_ASPHALT] : null;
      },
    },
    {
      edge: (i) => (inPit(i) ? hw + 0.45 + (pit!.laneOut - hw - 0.45) * pitOpen(i) : 0),
      style: () => [Material.Asphalt, PIT_ASPHALT],
    },
    {
      edge: (i) => (inPit(i) && walled(i) ? pit!.buildingOut : 0),
      style: () => [Material.Asphalt, CONCRETE],
    },
    {
      edge: (i) => (inPit(i) && walled(i) ? pit!.paddockOut : 0),
      style: () => [Material.Asphalt, PADDOCK],
    },
    {
      edge: (i) => side.barrier[frame.wrap(i)],
      style: (i) => [grass, theme.id === 'city' ? PAVEMENT : stripe(i)],
    },
    {
      edge: (i) => Math.min(side.room[frame.wrap(i)], side.barrier[frame.wrap(i)] + 6),
      style: () => [grass, theme.id === 'city' ? PAVEMENT : theme.verge],
    },
  ];
  const field = frame.field;
  for (let i = 0; i < n; i++) {
    let inner0 = hw;
    let inner1 = hw;
    for (const band of bands) {
      const outer0 = Math.max(inner0, band.edge(i));
      const outer1 = Math.max(inner1, band.edge(i + 1));
      const style = band.style(i);
      if (style && (outer0 - inner0 > 0.03 || outer1 - inner1 > 0.03)) {
        const [material, color] = style;
        const a = frame.ground(i, sg * inner0);
        const b = frame.ground(i, sg * outer0);
        const c = frame.ground(i + 1, sg * outer1);
        const d = frame.ground(i + 1, sg * inner1);
        if (!field.isWater(b[0], b[2]) && !field.isWater(c[0], c[2])) {
          const g = sink.at(Layer.Flat, a[0], a[2], material);
          // Outer edge of the last strip takes the land's colour, so it fades into the terrain.
          const fade = band === bands[bands.length - 1] ? mix(color, theme.sandy ? theme.sand : theme.land, 0.6) : color;
          const na = surfaceNormal(a, b, c, d);
          const v0 = g.vertex(a[0], a[1], a[2], na[0], na[1], na[2], color);
          const v1 = g.vertex(b[0], b[1], b[2], na[0], na[1], na[2], fade);
          const v2 = g.vertex(c[0], c[1], c[2], na[0], na[1], na[2], fade);
          const v3 = g.vertex(d[0], d[1], d[2], na[0], na[1], na[2], color);
          g.quad(v0, v1, v2, v3);
        }
      }
      inner0 = outer0;
      inner1 = outer1;
    }
    side.cover[frame.wrap(i)] = Math.max(side.cover[frame.wrap(i)], inner0);
    side.cover[frame.wrap(i + 1)] = Math.max(side.cover[frame.wrap(i + 1)], inner1);
  }
}

/**
 * Upward normal of a quad from its diagonals, which stays defined when one end of a strip has
 * no width (a band that starts or ends there).
 */
function surfaceNormal(a: P3, b: P3, c: P3, d: P3): P3 {
  const ux = c[0] - a[0];
  const uy = c[1] - a[1];
  const uz = c[2] - a[2];
  const vx = d[0] - b[0];
  const vy = d[1] - b[1];
  const vz = d[2] - b[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-9 ? [nx / l, ny / l, nz / l] : [0, 1, 0];
}

/** Lines of the pit lane: fast lane and working lane, and a box in front of every garage. */
function buildPitMarkings(sink: ChunkSink, frame: Frame, pit: Pit): void {
  const sg = pit.sign;
  const lane = pit.laneOut - pit.wallOut;
  const working = Math.min(5.5, lane * 0.45);
  const split = pit.laneOut - working;
  const s0 = frame.at(pit.wallFrom);
  const s1 = frame.at(pit.wallTo);
  for (let s = s0; s < s1; s += 1) paint(sink, frame, s, Math.min(s1, s + 1), sg * split, sg * (split + 0.15), WHITE, 0.025, true);
  const { bays } = garageBays(pit);
  for (const [a, b] of bays) {
    const m0 = frame.at((a + b) / 2 - 2.6);
    const m1 = frame.at((a + b) / 2 + 2.6);
    const inner = split + 0.6;
    const outer = pit.laneOut - 0.4;
    paint(sink, frame, m0, m1, sg * inner, sg * (inner + 0.15), YELLOW, 0.025, true);
    paint(sink, frame, m0, m1, sg * (outer - 0.15), sg * outer, YELLOW, 0.025, true);
    paint(sink, frame, m0, frame.at((a + b) / 2 - 2.45), sg * inner, sg * outer, YELLOW, 0.025, true);
    paint(sink, frame, frame.at((a + b) / 2 + 2.45), m1, sg * inner, sg * outer, YELLOW, 0.025, true);
  }
  // The white line that keeps cars leaving the pits off the racing line.
  const exit0 = frame.at(pit.wallTo);
  const exit1 = frame.at(pit.to);
  for (let s = exit0; s < exit1; s += 1) paint(sink, frame, s, Math.min(exit1, s + 1), sg * (frame.hw + 0.3), sg * (frame.hw + 0.45), WHITE, 0.025, true);
}
