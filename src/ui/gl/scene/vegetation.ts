import { Material } from '../mesh';
import { REACH, smooth, type Field } from './field';
import { Geometry, type ChunkSink, type RGB } from './geometry';
import type { Layout } from './layout';
import { hash2, Random, seedOf } from './noise';
import type { Occupancy } from './occupancy';
import { woodland } from './terrain';
import { polygonDistance, type Species, type Theme } from './themes';

/** Floats per instance: x, y, z, yaw, width scale, height scale, brightness, warmth. */
export const PROP_FLOATS = 8;

/** One kind of instanced prop: a mesh at two levels of detail. */
export interface PropKind {
  lods: [Geometry, Geometry];
  /** Beyond this distance from the camera the simple mesh is used (m). */
  lodDistance: number;
}

/** Side of the square cells props are culled by (m): a few hundred trees each at most. */
const CELL = 80;

/** Instanced props, sorted by kind and cell so a cell's trees are one contiguous range. */
export interface PackedProps {
  kinds: PropKind[];
  data: Float32Array;
  cells: number;
  /** First instance and count per [kind * cells + cell]. */
  ranges: Uint32Array;
  /** Bounding sphere of each cell's props: x, y, z, radius (−1 when empty). */
  bounds: Float32Array;
  count: number;
}

export class PropSink {
  readonly kinds: PropKind[] = [];
  private readonly ids = new Map<string, number>();
  private data = new Float32Array(PROP_FLOATS * 1024);
  private chunk = new Uint32Array(1024);
  private kind = new Uint16Array(1024);
  private readonly nx: number;
  private readonly nz: number;
  private readonly cells: number;
  count = 0;

  constructor(private readonly sink: ChunkSink) {
    this.nx = Math.ceil((sink.nx * sink.size) / CELL);
    this.nz = Math.ceil((sink.nz * sink.size) / CELL);
    this.cells = this.nx * this.nz + 1;
  }

  private cellAt(x: number, z: number): number {
    const ix = Math.floor((x - this.sink.originX) / CELL);
    const iz = Math.floor((z - this.sink.originZ) / CELL);
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return this.cells - 1;
    return iz * this.nx + ix;
  }

  kindOf(name: string, make: () => PropKind): number {
    let id = this.ids.get(name);
    if (id === undefined) {
      id = this.kinds.length;
      this.kinds.push(make());
      this.ids.set(name, id);
    }
    return id;
  }

  add(kind: number, x: number, y: number, z: number, yaw: number, width: number, height: number, bright: number, warm: number): void {
    if (this.count === this.chunk.length) {
      const data = new Float32Array(this.data.length * 2);
      data.set(this.data);
      this.data = data;
      const chunk = new Uint32Array(this.chunk.length * 2);
      chunk.set(this.chunk);
      this.chunk = chunk;
      const kinds = new Uint16Array(this.kind.length * 2);
      kinds.set(this.kind);
      this.kind = kinds;
    }
    const o = this.count * PROP_FLOATS;
    this.data.set([x, y, z, yaw, width, height, bright, warm], o);
    this.chunk[this.count] = this.cellAt(x, z);
    this.kind[this.count] = kind;
    this.count++;
  }

  pack(): PackedProps {
    const chunks = this.cells;
    const slots = this.kinds.length * chunks;
    const ranges = new Uint32Array(slots * 2);
    for (let i = 0; i < this.count; i++) ranges[(this.kind[i] * chunks + this.chunk[i]) * 2 + 1]++;
    let first = 0;
    for (let s = 0; s < slots; s++) {
      ranges[s * 2] = first;
      first += ranges[s * 2 + 1];
    }
    const fill = new Uint32Array(slots);
    const data = new Float32Array(this.count * PROP_FLOATS);
    for (let i = 0; i < this.count; i++) {
      const s = this.kind[i] * chunks + this.chunk[i];
      const at = ranges[s * 2] + fill[s]++;
      data.set(this.data.subarray(i * PROP_FLOATS, (i + 1) * PROP_FLOATS), at * PROP_FLOATS);
    }
    // Bounds per cell: the props' feet, raised by the tallest of them.
    const box = new Float64Array(chunks * 6).fill(NaN);
    for (let i = 0; i < this.count; i++) {
      const c = this.chunk[i] * 6;
      const o = i * PROP_FLOATS;
      const x = this.data[o];
      const y = this.data[o + 1];
      const z = this.data[o + 2];
      const reach = Math.max(this.data[o + 4], this.data[o + 5]) * 0.6;
      const top = y + this.data[o + 5];
      box[c] = Number.isNaN(box[c]) ? x - reach : Math.min(box[c], x - reach);
      box[c + 1] = Number.isNaN(box[c + 1]) ? y : Math.min(box[c + 1], y);
      box[c + 2] = Number.isNaN(box[c + 2]) ? z - reach : Math.min(box[c + 2], z - reach);
      box[c + 3] = Number.isNaN(box[c + 3]) ? x + reach : Math.max(box[c + 3], x + reach);
      box[c + 4] = Number.isNaN(box[c + 4]) ? top : Math.max(box[c + 4], top);
      box[c + 5] = Number.isNaN(box[c + 5]) ? z + reach : Math.max(box[c + 5], z + reach);
    }
    const bounds = new Float32Array(chunks * 4);
    for (let c = 0; c < chunks; c++) {
      const b = c * 6;
      if (Number.isNaN(box[b])) {
        bounds[c * 4 + 3] = -1;
        continue;
      }
      bounds[c * 4] = (box[b] + box[b + 3]) / 2;
      bounds[c * 4 + 1] = (box[b + 1] + box[b + 4]) / 2;
      bounds[c * 4 + 2] = (box[b + 2] + box[b + 5]) / 2;
      bounds[c * 4 + 3] = Math.hypot(box[b + 3] - box[b], box[b + 4] - box[b + 1], box[b + 5] - box[b + 2]) / 2;
    }
    return { kinds: this.kinds, data, cells: chunks, ranges, bounds, count: this.count };
  }
}

const TRUNK: RGB = [0.34, 0.26, 0.19];
const BARK_PALM: RGB = [0.5, 0.42, 0.32];

/**
 * Tree meshes in unit size: 1 tall, origin at the foot of the trunk. Instances scale them to
 * their real height and spread; the detailed mesh is for the nearest few hundred metres.
 */
function treeMesh(species: Species, detailed: boolean): Geometry {
  const g = new Geometry();
  const crown = (c: RGB) => {
    g.material = Material.Foliage;
    return c;
  };
  const trunk = (top: number, r: number, c: RGB = TRUNK) => {
    g.material = Material.Matte;
    if (detailed) g.prism(0, -0.02, 0, r, top, r * 0.6, 5, c);
  };
  switch (species) {
    case 'spruce': {
      trunk(0.3, 0.022);
      const c = crown([0.13, 0.26, 0.15]);
      if (detailed) {
        g.cone(0, 0.08, 0, 0.27, 0.44, 7, c);
        g.cone(0, 0.34, 0, 0.2, 0.4, 6, c, 0.4, false);
        g.cone(0, 0.6, 0, 0.12, 0.4, 5, c, 0.8, false);
      } else g.cone(0, 0.06, 0, 0.26, 0.94, 5, c);
      break;
    }
    case 'pine': {
      trunk(0.72, 0.028, [0.45, 0.3, 0.2]);
      const c = crown([0.19, 0.31, 0.17]);
      if (detailed) {
        g.ellipsoid(0, 0.8, 0, 0.24, 0.15, 0.22, 8, 4, c, 0.25, 3);
        g.ellipsoid(0.08, 0.68, 0.05, 0.16, 0.1, 0.15, 6, 3, c, 0.25, 9);
      } else g.ellipsoid(0, 0.78, 0, 0.24, 0.17, 0.22, 5, 3, c);
      if (!detailed) {
        g.material = Material.Matte;
        g.prism(0, 0, 0, 0.03, 0.66, 0.02, 3, [0.45, 0.3, 0.2]);
      }
      break;
    }
    case 'broadleaf': {
      trunk(0.42, 0.04);
      const c = crown([0.23, 0.39, 0.17]);
      if (detailed) {
        g.ellipsoid(0, 0.66, 0, 0.32, 0.27, 0.3, 8, 4, c, 0.22, 1);
        g.ellipsoid(0.16, 0.52, 0.1, 0.22, 0.19, 0.21, 6, 4, c, 0.22, 5);
        g.ellipsoid(-0.15, 0.55, -0.1, 0.23, 0.2, 0.22, 6, 4, c, 0.22, 7);
      } else {
        g.ellipsoid(0, 0.62, 0, 0.36, 0.33, 0.34, 6, 4, c);
        g.material = Material.Matte;
        g.prism(0, 0, 0, 0.04, 0.35, 0.03, 3, TRUNK);
      }
      break;
    }
    case 'poplar': {
      trunk(0.3, 0.025);
      const c = crown([0.26, 0.41, 0.18]);
      g.ellipsoid(0, 0.56, 0, 0.12, 0.44, 0.12, detailed ? 8 : 5, detailed ? 6 : 3, c, detailed ? 0.15 : 0, 2);
      break;
    }
    case 'umbrella': {
      trunk(0.72, 0.035, [0.42, 0.3, 0.22]);
      const c = crown([0.2, 0.33, 0.16]);
      g.ellipsoid(0, 0.84, 0, 0.5, 0.14, 0.46, detailed ? 10 : 6, detailed ? 4 : 3, c, detailed ? 0.2 : 0, 4);
      if (!detailed) {
        g.material = Material.Matte;
        g.prism(0, 0, 0, 0.035, 0.72, 0.025, 3, [0.42, 0.3, 0.22]);
      }
      break;
    }
    case 'palm': {
      // A gently leaning trunk and drooping fronds.
      g.material = Material.Matte;
      const rings = detailed ? 4 : 2;
      for (let k = 0; k < rings; k++) {
        const y0 = (k / rings) * 0.86;
        const y1 = ((k + 1) / rings) * 0.86;
        const x0 = 0.06 * (k / rings) ** 2;
        g.prism(x0, y0, 0, 0.035 - k * 0.003, y1, 0.032 - k * 0.003, detailed ? 6 : 4, BARK_PALM);
      }
      g.material = Material.Foliage;
      const c: RGB = [0.3, 0.45, 0.17];
      const fronds = detailed ? 9 : 5;
      for (let k = 0; k < fronds; k++) {
        const a = (k / fronds) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const top: [number, number, number] = [0.06, 0.88, 0];
        const mid: [number, number, number] = [0.06 + ca * 0.2, 0.93, sa * 0.2];
        const tip: [number, number, number] = [0.06 + ca * 0.38, 0.74, sa * 0.38];
        const w = 0.07;
        g.triangle(top, [mid[0] - sa * w, mid[1], mid[2] + ca * w], [mid[0] + sa * w, mid[1], mid[2] - ca * w], c);
        g.triangle([mid[0] - sa * w, mid[1], mid[2] + ca * w], tip, [mid[0] + sa * w, mid[1], mid[2] - ca * w], c);
      }
      break;
    }
    case 'shrub': {
      const c = crown([0.29, 0.39, 0.2]);
      g.ellipsoid(0, 0.42, 0, 0.55, 0.45, 0.5, detailed ? 8 : 5, detailed ? 4 : 3, c, detailed ? 0.25 : 0, 6);
      break;
    }
  }
  return g;
}

/** A moored motor yacht, 1 m long in unit size (instances scale it to 15–45 m). */
function yachtMesh(detailed: boolean): Geometry {
  const g = new Geometry();
  g.material = Material.Paint;
  const hull: RGB = [0.93, 0.93, 0.92];
  // Hull: a tapered box, pointed at the bow (+x).
  const w = 0.12;
  const pts = (y: number, s: number): Array<[number, number, number]> => [
    [-0.5, y, -w * s], [0.32, y, -w * s], [0.5, y, 0], [0.32, y, w * s], [-0.5, y, w * s],
  ];
  const lo = pts(-0.03, 0.8);
  const hi = pts(0.09, 1);
  for (let k = 0; k < lo.length; k++) {
    const j = (k + 1) % lo.length;
    g.face(lo[k], lo[j], hi[j], hi[k], k === 4 ? shade3(hull, 0.9) : hull);
  }
  g.face(hi[0], hi[1], hi[3], hi[4], [0.88, 0.88, 0.86]);
  g.triangle(hi[1], hi[2], hi[3], [0.88, 0.88, 0.86]);
  // Superstructure: one deck, then a smaller one with dark windows.
  g.material = Material.Paint;
  g.box(-0.4, 0.14, 0.09, 0.16, -0.085, 0.085, hull);
  g.material = Material.Glass;
  g.box(-0.3, 0.08, 0.16, 0.21, -0.07, 0.07, [0.12, 0.15, 0.2]);
  if (detailed) {
    g.material = Material.Paint;
    g.box(-0.25, 0.02, 0.21, 0.235, -0.06, 0.06, hull);
  }
  return g;
}

function shade3(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function rockMesh(detailed: boolean): Geometry {
  const g = new Geometry();
  g.material = Material.Gravel;
  g.ellipsoid(0, 0.35, 0, 0.6, 0.55, 0.5, detailed ? 7 : 5, detailed ? 4 : 3, [0.6, 0.52, 0.42], 0.35, 21);
  return g;
}

const HEIGHTS: Record<Species, [number, number]> = {
  spruce: [15, 28],
  pine: [12, 20],
  broadleaf: [10, 19],
  poplar: [16, 25],
  umbrella: [9, 14],
  palm: [8, 14],
  shrub: [1.2, 2.6],
};

/**
 * Trees: woods (where the theme's woodland noise says so) modelled one by one out to the theme's
 * band from the track, with the canopy on the terrain beyond; lone trees and bushes scattered on
 * open land; palms and pines along the streets in town. Nothing is planted on the road side of
 * the barriers, on built ground or in the water. Also boats in a harbour.
 */
export function plant(props: PropSink, field: Field, layout: Layout, theme: Theme, occupancy: Occupancy, extent: number): void {
  const random = new Random(seedOf(field.track.id) + 77);
  const kinds = new Map<Species, number>();
  const kindOf = (s: Species) => {
    let k = kinds.get(s);
    if (k === undefined) {
      k = props.kindOf(s, () => ({ lods: [treeMesh(s, true), treeMesh(s, false)], lodDistance: s === 'shrub' ? 120 : 260 }));
      kinds.set(s, k);
    }
    return k;
  };
  const total = theme.species.reduce((sum, [, w]) => sum + w, 0);
  const pick = (r: number): Species => {
    let acc = 0;
    for (const [s, w] of theme.species) {
      acc += w / total;
      if (r <= acc) return s;
    }
    return theme.species[theme.species.length - 1][0];
  };
  const tree = (x: number, z: number, species: Species) => {
    const [lo, hi] = HEIGHTS[species];
    const h = lo + (hi - lo) * random.next();
    const width = h * (0.85 + random.next() * 0.35);
    const ground = field.heightAt(x, z);
    props.add(kindOf(species), x, ground - 0.15, z, random.next() * Math.PI * 2, width, h, 0.78 + random.next() * 0.4, random.next() * 2 - 1);
  };

  /** Clearance from the road, the barriers and anything built: 0 where nothing may grow. */
  const clearance = (x: number, z: number): { d: number; clear: number } => {
    const node = field.nodeAt(x, z);
    if (node >= 0 && field.index[node] >= 0) {
      const d = field.dist[node];
      const i = field.index[node];
      const side = field.lat[node] >= 0 ? layout.sides[0] : layout.sides[1];
      return { d, clear: smooth(side.barrier[i] + 5, side.barrier[i] + 14, d) * (d > side.platform[i] - 4 || theme.id === 'city' ? 1 : 0.15) };
    }
    return { d: Math.max(REACH, field.macroDistanceAt(x, z)), clear: 1 };
  };

  const band = theme.treeBand;
  const spacing = theme.treeSpacing;
  const x0 = field.centerX - extent;
  const z0 = field.centerZ - extent;
  const cells = Math.ceil((2 * extent) / spacing);
  const scatterChance = (theme.scattered * spacing * spacing) / 10000;
  for (let gz = 0; gz < cells; gz++) {
    for (let gx = 0; gx < cells; gx++) {
      const x = x0 + (gx + random.next()) * spacing;
      const z = z0 + (gz + random.next()) * spacing;
      const { d, clear } = clearance(x, z);
      if (clear <= 0.01 || d > band + 40) continue;
      if (field.isWater(x, z) || !occupancy.free(x, z)) continue;
      const wood = woodland(theme, x, z, clear);
      // Woods thin out towards the edge of the band, where the canopy takes over.
      const keep = wood * (d < band ? 1 : 1 - (d - band) / 40);
      if (random.next() < keep) {
        tree(x, z, pick(random.next()));
      } else if (random.next() < scatterChance * clear) {
        // Lone trees and bushes on open ground, more often in small groups.
        const species = theme.id === 'coast' ? (random.next() < 0.7 ? 'shrub' : 'pine') : pick(random.next());
        tree(x, z, species);
        if (hash2(gx, gz, 3) < 0.4) tree(x + random.range(-6, 6), z + random.range(-6, 6), species);
      }
    }
  }

  // Town: palms and stone pines along the streets just behind the barriers.
  if (theme.id === 'city' || theme.id === 'desert') {
    const species: Species = theme.id === 'city' ? 'palm' : 'palm';
    for (const side of layout.sides) {
      for (let i = 0; i < field.track.n; i += 4) {
        if (side.busy[i]) continue;
        const lat = side.barrier[i] + (theme.id === 'city' ? 2.2 : 7);
        if (lat > side.room[i] - 2 || random.next() < (theme.id === 'city' ? 0.25 : 0.75)) continue;
        const { cx, cy, tx, ty } = field.track;
        const x = cx[i] + ty[i] * lat * side.sign;
        const z = cy[i] - tx[i] * lat * side.sign;
        if (field.isWater(x, z) || !occupancy.free(x, z)) continue;
        tree(x, z, species);
      }
    }
  }

  // Harbour: yachts moored stern-to along the quays, bigger ones at anchor further out.
  const water = field.water;
  if (water?.boats) {
    const yacht = props.kindOf('yacht', () => ({ lods: [yachtMesh(true), yachtMesh(false)], lodDistance: 300 }));
    const step = 9;
    const r = 700;
    for (let gz = -r; gz < r; gz += step) {
      for (let gx = -r; gx < r; gx += step) {
        const x = field.centerX + gx + random.range(-1.5, 1.5);
        const z = field.centerZ + gz + random.range(-1.5, 1.5);
        if (!field.isWater(x, z)) continue;
        const shore = polygonDistance(water.polygon, x, z);
        const moored = shore > 8 && shore < 34 && hash2(Math.floor(gx / step), Math.floor(gz / step), 31) < 0.45;
        const anchored = shore > 120 && shore < 500 && hash2(Math.floor(gx / step), Math.floor(gz / step), 37) < 0.0025;
        if (!moored && !anchored) continue;
        // Bow pointing away from the nearest quay.
        const e = 2;
        const ax = polygonDistance(water.polygon, x + e, z) - polygonDistance(water.polygon, x - e, z);
        const az = polygonDistance(water.polygon, x, z + e) - polygonDistance(water.polygon, x, z - e);
        const yaw = Math.atan2(az, ax);
        const length = anchored ? random.range(30, 60) : random.range(12, 28);
        props.add(yacht, x, water.level + 0.05, z, yaw, length, length * 0.9, 0.95 + random.next() * 0.1, 0);
      }
    }
  }

  // Rocks on the desert's table hills and scattered over the sand.
  if (theme.id === 'desert') {
    const rock = props.kindOf('rock', () => ({ lods: [rockMesh(true), rockMesh(false)], lodDistance: 200 }));
    for (let k = 0; k < 900; k++) {
      const x = field.centerX + random.range(-extent, extent);
      const z = field.centerZ + random.range(-extent, extent);
      const { d, clear } = clearance(x, z);
      if (clear < 1 || d < 60 || !occupancy.free(x, z)) continue;
      const s = random.range(1.5, 6);
      props.add(rock, x, field.heightAt(x, z) - s * 0.2, z, random.next() * 6.28, s, s * random.range(0.5, 1), 0.85 + random.next() * 0.3, random.next());
    }
  }
}
