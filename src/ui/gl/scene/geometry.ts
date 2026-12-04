import { Material, Paint, VERTEX_BYTES, type MaterialId } from '../mesh';

/** A colour as it should look on screen (sRGB, 0 … 1). */
export type RGB = readonly [number, number, number];
export type P3 = readonly [number, number, number];

const FLOATS = VERTEX_BYTES / 4;
const SHORTS = VERTEX_BYTES / 2;

/**
 * Vertices and triangles written straight into the GPU's interleaved layout (see mesh.ts), in
 * typed arrays that grow by doubling. A circuit's scenery runs to a few hundred thousand
 * vertices; plain number arrays and a packing pass would cost more than building the geometry.
 */
export class Geometry {
  private bytes = new ArrayBuffer(VERTEX_BYTES * 64);
  private f32 = new Float32Array(this.bytes);
  private i16 = new Int16Array(this.bytes);
  private u8 = new Uint8Array(this.bytes);
  vertexCount = 0;
  indices = new Uint32Array(192);
  indexCount = 0;
  /** Stamped on every vertex added from now on. */
  material: MaterialId = Material.Matte;
  minX = Infinity;
  minY = Infinity;
  minZ = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  maxZ = -Infinity;

  get vertexBytes(): Uint8Array {
    return new Uint8Array(this.bytes, 0, this.vertexCount * VERTEX_BYTES);
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: RGB): number {
    if ((this.vertexCount + 1) * VERTEX_BYTES > this.bytes.byteLength) this.growVertices();
    const v = this.vertexCount++;
    const f = v * FLOATS;
    this.f32[f] = x;
    this.f32[f + 1] = y;
    this.f32[f + 2] = z;
    const s = v * SHORTS + 6;
    this.i16[s] = unit(nx);
    this.i16[s + 1] = unit(ny);
    this.i16[s + 2] = unit(nz);
    const b = v * VERTEX_BYTES + 20;
    this.u8[b] = byte(c[0]);
    this.u8[b + 1] = byte(c[1]);
    this.u8[b + 2] = byte(c[2]);
    this.u8[b + 3] = Paint.Fixed;
    this.u8[b + 4] = this.material;
    this.u8[b + 5] = 0;
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    if (z < this.minZ) this.minZ = z;
    if (z > this.maxZ) this.maxZ = z;
    return v;
  }

  tri(a: number, b: number, c: number): void {
    if (this.indexCount + 3 > this.indices.length) this.growIndices();
    const i = this.indices;
    const k = this.indexCount;
    i[k] = a;
    i[k + 1] = b;
    i[k + 2] = c;
    this.indexCount = k + 3;
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /**
   * A flat-shaded quad from four corners in order around its edge. The normal comes from the
   * diagonals, so it stays defined when two corners meet (tapered ends).
   */
  face(p0: P3, p1: P3, p2: P3, p3: P3, c: RGB): void {
    const n = normalOf([0, 0, 0], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]], [p3[0] - p1[0], p3[1] - p1[1], p3[2] - p1[2]]);
    const a = this.vertex(p0[0], p0[1], p0[2], n[0], n[1], n[2], c);
    const b = this.vertex(p1[0], p1[1], p1[2], n[0], n[1], n[2], c);
    const d = this.vertex(p2[0], p2[1], p2[2], n[0], n[1], n[2], c);
    const e = this.vertex(p3[0], p3[1], p3[2], n[0], n[1], n[2], c);
    this.quad(a, b, d, e);
  }

  /** A flat-shaded triangle. */
  triangle(p0: P3, p1: P3, p2: P3, c: RGB): void {
    const n = normalOf(p0, p1, p2);
    const a = this.vertex(p0[0], p0[1], p0[2], n[0], n[1], n[2], c);
    const b = this.vertex(p1[0], p1[1], p1[2], n[0], n[1], n[2], c);
    const d = this.vertex(p2[0], p2[1], p2[2], n[0], n[1], n[2], c);
    this.tri(a, b, d);
  }

  /** Six-sided solid from its bottom ring and top ring of corners (same winding). */
  solid(c: readonly P3[], side: RGB, top: RGB = side, bottom = false): void {
    const [b0, b1, b2, b3, t0, t1, t2, t3] = c;
    this.face(t0, t1, t2, t3, top);
    if (bottom) this.face(b3, b2, b1, b0, side);
    this.face(b0, b1, t1, t0, side);
    this.face(b1, b2, t2, t1, side);
    this.face(b2, b3, t3, t2, side);
    this.face(b3, b0, t0, t3, side);
  }

  /** Box aligned with the plan direction (dx, dz): centre (x, z), half length along, half width across. */
  orientedBox(x: number, z: number, dx: number, dz: number, along: number, across: number, y0: number, y1: number, side: RGB, top: RGB = side): void {
    const ax = dx * along;
    const az = dz * along;
    const cx = -dz * across;
    const cz = dx * across;
    this.solid(
      [
        [x - ax - cx, y0, z - az - cz], [x + ax - cx, y0, z + az - cz], [x + ax + cx, y0, z + az + cz], [x - ax + cx, y0, z - az + cz],
        [x - ax - cx, y1, z - az - cz], [x + ax - cx, y1, z + az - cz], [x + ax + cx, y1, z + az + cz], [x - ax + cx, y1, z - az + cz],
      ],
      side,
      top,
    );
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, side: RGB, top: RGB = side): void {
    this.orientedBox((x0 + x1) / 2, (z0 + z1) / 2, 1, 0, (x1 - x0) / 2, (z1 - z0) / 2, y0, y1, side, top);
  }

  /** Upright smooth-sided prism or truncated cone (posts, trunks, poles); `cap` closes the top. */
  prism(x: number, y0: number, z: number, r0: number, y1: number, r1: number, sides: number, c: RGB, cap = false): void {
    const slope = (r0 - r1) / Math.max(1e-6, y1 - y0);
    const first = this.vertexCount;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const l = Math.hypot(1, slope);
      this.vertex(x + ca * r0, y0, z + sa * r0, ca / l, slope / l, sa / l, c);
      this.vertex(x + ca * r1, y1, z + sa * r1, ca / l, slope / l, sa / l, c);
    }
    for (let k = 0; k < sides; k++) {
      const a = first + k * 2;
      const b = first + ((k + 1) % sides) * 2;
      this.quad(a, b, b + 1, a + 1);
    }
    if (cap && r1 > 0) {
      const centre = this.vertex(x, y1, z, 0, 1, 0, c);
      const ring = this.vertexCount;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        this.vertex(x + Math.cos(a) * r1, y1, z + Math.sin(a) * r1, 0, 1, 0, c);
      }
      for (let k = 0; k < sides; k++) this.tri(centre, ring + ((k + 1) % sides), ring + k);
    }
  }

  /** Upright cone with smooth sides (conifer crowns). */
  cone(x: number, y: number, z: number, radius: number, height: number, sides: number, c: RGB, skirt = 0, underside = true): void {
    const slope = radius / height;
    const l = Math.hypot(1, slope);
    const apex = this.vertex(x, y + height, z, 0, 1, 0, c);
    const ring = this.vertexCount;
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2 + skirt;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      this.vertex(x + ca * radius, y, z + sa * radius, ca / l, slope / l, sa / l, c);
    }
    for (let k = 0; k < sides; k++) this.tri(apex, ring + ((k + 1) % sides), ring + k);
    if (!underside) return;
    // Underside, so a crown seen from below is not hollow.
    const under = this.vertex(x, y + height * 0.12, z, 0, -1, 0, c);
    for (let k = 0; k < sides; k++) this.tri(under, ring + k, ring + ((k + 1) % sides));
  }

  /**
   * Low-poly ellipsoid (broadleaf crowns, rocks, shrubs). `lumpy` displaces each vertex by a
   * fixed pseudo-random amount, so crowns read as clusters of foliage rather than balls.
   */
  ellipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number, segments: number, rings: number, c: RGB, lumpy = 0, seed = 0): void {
    const first = this.vertexCount;
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const phi = v * Math.PI;
      const sy = Math.cos(phi);
      const sr = Math.sin(phi);
      for (let k = 0; k < segments; k++) {
        const a = (k / segments) * Math.PI * 2 + (r & 1 ? Math.PI / segments : 0);
        let nx = Math.cos(a) * sr;
        let ny = sy;
        let nz = Math.sin(a) * sr;
        const bump = r === 0 || r === rings ? 1 : 1 + lumpy * (hashUnit(k * 7 + r * 13 + seed) - 0.5) * 2;
        const px = x + nx * rx * bump;
        const py = y + ny * ry * bump;
        const pz = z + nz * rz * bump;
        // Normal of the ellipsoid, slightly flattened towards the vertical (light from the sky).
        nx /= rx;
        ny /= ry;
        nz /= rz;
        const l = Math.hypot(nx, ny, nz) || 1;
        this.vertex(px, py, pz, nx / l, ny / l, nz / l, c);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let k = 0; k < segments; k++) {
        const a = first + r * segments + k;
        const b = first + r * segments + ((k + 1) % segments);
        const cc = first + (r + 1) * segments + ((k + 1) % segments);
        const d = first + (r + 1) * segments + k;
        this.quad(a, d, cc, b);
      }
    }
  }

  private growVertices(): void {
    const next = new ArrayBuffer(this.bytes.byteLength * 2);
    new Uint8Array(next).set(new Uint8Array(this.bytes));
    this.bytes = next;
    this.f32 = new Float32Array(next);
    this.i16 = new Int16Array(next);
    this.u8 = new Uint8Array(next);
  }

  private growIndices(): void {
    const next = new Uint32Array(this.indices.length * 2);
    next.set(this.indices);
    this.indices = next;
  }
}

function unit(v: number): number {
  return Math.round(Math.max(-1, Math.min(1, v)) * 32767);
}

function byte(v: number): number {
  return Math.round(Math.max(0, Math.min(1, v)) * 255);
}

export function normalOf(a: P3, b: P3, c: P3): P3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-12) return [0, 1, 0];
  nx /= l;
  ny /= l;
  nz /= l;
  // Lighting is two-sided; keep normals of flat things pointing to the sky.
  return ny < -0.999 ? [-nx, -ny, -nz] : [nx, ny, nz];
}

function hashUnit(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function shade(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * How a chunk's geometry is drawn. Ground and flat layers never cast shadows (they only
 * receive them), which keeps the shadow pass down to the things standing on the ground.
 */
export const Layer = {
  /** Terrain: drawn pushed back in depth, so anything laid on it wins. */
  Ground: 0,
  /** Road, run-off, verges, paint: lies on the ground, casts nothing. */
  Flat: 1,
  /** Everything that stands up: barriers, buildings, stands, posts. */
  Caster: 2,
  /** See-through mesh fences: alpha-to-coverage, no shadow. */
  Fence: 3,
} as const;
export type LayerId = (typeof Layer)[keyof typeof Layer];
export const LAYERS = 4;

/**
 * Scenery is cut into square chunks so the renderer can skip what the camera (or the sun's
 * shadow square) cannot see. Builders ask for the geometry of the chunk under a point; anything
 * beyond the grid goes to one last "far" chunk, drawn whenever its bounds are in view.
 */
export class ChunkSink {
  readonly count: number;
  readonly geometries: Array<Geometry | null>;

  constructor(
    readonly originX: number,
    readonly originZ: number,
    readonly size: number,
    readonly nx: number,
    readonly nz: number,
  ) {
    this.count = nx * nz + 1;
    this.geometries = new Array(this.count * LAYERS).fill(null);
  }

  chunkAt(x: number, z: number): number {
    const ix = Math.floor((x - this.originX) / this.size);
    const iz = Math.floor((z - this.originZ) / this.size);
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return this.count - 1;
    return iz * this.nx + ix;
  }

  /** The geometry of `layer` in the chunk under (x, z), with its material set. */
  at(layer: LayerId, x: number, z: number, material: MaterialId): Geometry {
    return this.of(layer, this.chunkAt(x, z), material);
  }

  of(layer: LayerId, chunk: number, material: MaterialId): Geometry {
    const k = layer * this.count + chunk;
    let g = this.geometries[k];
    if (!g) this.geometries[k] = g = new Geometry();
    g.material = material;
    return g;
  }
}

/** All chunks packed into one vertex buffer and one index buffer, layer by layer. */
export interface PackedScene {
  vertices: Uint8Array;
  indices: Uint32Array;
  chunks: number;
  /** Per layer and chunk: first index and index count ([layer * chunks + chunk] × 2). */
  ranges: Uint32Array;
  /** Per chunk: bounding sphere x, y, z, radius. */
  bounds: Float32Array;
}

export function pack(sink: ChunkSink): PackedScene {
  let vertexCount = 0;
  let indexCount = 0;
  for (const g of sink.geometries) {
    if (!g) continue;
    vertexCount += g.vertexCount;
    indexCount += g.indexCount;
  }
  const vertices = new Uint8Array(vertexCount * VERTEX_BYTES);
  const indices = new Uint32Array(indexCount);
  const ranges = new Uint32Array(LAYERS * sink.count * 2);
  const box = new Float64Array(sink.count * 6).fill(NaN);
  let v = 0;
  let k = 0;
  // Layer-major order: neighbouring visible chunks of a layer form one contiguous index run.
  for (let layer = 0; layer < LAYERS; layer++) {
    for (let c = 0; c < sink.count; c++) {
      const slot = layer * sink.count + c;
      const g = sink.geometries[slot];
      ranges[slot * 2] = k;
      if (!g || g.indexCount === 0) continue;
      vertices.set(g.vertexBytes, v * VERTEX_BYTES);
      for (let i = 0; i < g.indexCount; i++) indices[k + i] = g.indices[i] + v;
      ranges[slot * 2 + 1] = g.indexCount;
      v += g.vertexCount;
      k += g.indexCount;
      const b = c * 6;
      box[b] = Number.isNaN(box[b]) ? g.minX : Math.min(box[b], g.minX);
      box[b + 1] = Number.isNaN(box[b + 1]) ? g.minY : Math.min(box[b + 1], g.minY);
      box[b + 2] = Number.isNaN(box[b + 2]) ? g.minZ : Math.min(box[b + 2], g.minZ);
      box[b + 3] = Number.isNaN(box[b + 3]) ? g.maxX : Math.max(box[b + 3], g.maxX);
      box[b + 4] = Number.isNaN(box[b + 4]) ? g.maxY : Math.max(box[b + 4], g.maxY);
      box[b + 5] = Number.isNaN(box[b + 5]) ? g.maxZ : Math.max(box[b + 5], g.maxZ);
    }
  }
  const bounds = new Float32Array(sink.count * 4);
  for (let c = 0; c < sink.count; c++) {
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
  return { vertices, indices, chunks: sink.count, ranges, bounds };
}
