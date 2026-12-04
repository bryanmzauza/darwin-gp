/**
 * Geometry is built on the CPU into plain arrays, then uploaded once into one interleaved
 * buffer. Every vertex carries 28 bytes:
 *
 *   location 0  position   3 × float32
 *   location 1  normal     3 × int16, normalised (+ 2 bytes of padding)
 *   location 2  colour     4 × uint8, normalised: rgb is the colour as it should look on screen
 *                          (sRGB; the shader linearises it); alpha is the paint slot (see
 *                          `Paint`) stored as a small integer (the shader reads a × 255), not
 *                          as transparency
 *   location 3  material   4 × uint8: [material id (see `Material`), part id (see `Part`), 0, 0]
 *
 * Builders stamp `material` and `part` on every vertex they add, so a block of scenery only has to
 * set `mesh.material` once before it is built.
 */
export type RGBA = readonly [number, number, number, number];
export type Point = readonly [number, number, number];

/** Which colour a vertex takes. Only cars use the livery slots; scenery always uses `Fixed`. */
export const Paint = {
  /** The vertex colour itself. */
  Fixed: 0,
  /** The car's livery colours. */
  Primary: 1,
  Secondary: 2,
  Detail: 3,
  /** Bodywork: each livery's pattern picks primary, secondary, detail or bare carbon per pixel. */
  Body: 4,
  /** Parts whose colour each livery chooses (bare carbon or one of its three colours). */
  Wing: 5,
  Endplate: 6,
  Accent: 7,
  /** Tyre sidewall band: the compound colour of the wheel being drawn. */
  Compound: 8,
} as const;

/**
 * How a surface reacts to light. The fragment shader keeps one branch per id, so adding a
 * material means adding a constant here and its case in `shaders.ts`.
 */
export const Material = {
  /** Painted or bare scenery: rough, a faint specular. */
  Matte: 0,
  /** Terrain: grass with procedural colour variation. */
  Grass: 1,
  /** Road surface: procedural aggregate grain, rough. */
  Asphalt: 2,
  Gravel: 3,
  /** Painted kerbs and lines: smoother than asphalt. */
  Kerb: 4,
  /** Tree crowns: soft wrap-around light. */
  Foliage: 5,
  /** Grandstand seating: a procedural crowd, one spectator per seat. */
  Crowd: 6,
  /** Sea and harbours: rippled, reflecting the sky. */
  Water: 7,
  /** Car paint: clear coat with Fresnel reflections of the sky. */
  Paint: 8,
  /** Bare carbon fibre: dark, semi-gloss, a fine weave. */
  Carbon: 9,
  /** Tyre rubber: very rough. */
  Rubber: 10,
  Metal: 11,
  /** Visors and mirrors: dark, glossy. */
  Glass: 12,
  /** Self-lit: the rain light and the leader marker. */
  Light: 13,
  /** Wheel face: procedural spokes; the gaps show the brake disc, which glows when hot. */
  Rim: 14,
  /** Building walls: a procedural grid of windows. */
  Facade: 15,
  /** Chain-link debris fence: see-through (alpha to coverage). */
  Fence: 16,
  /** Woodland seen from afar: clumps of tree crowns on the terrain. */
  Canopy: 17,
  /** Sand: dunes, beaches, desert. */
  Sand: 18,
} as const;

/** Vertices that move relative to the rest of their mesh, animated in the vertex shader. */
export const Part = {
  Rigid: 0,
  /** The upper rear-wing flap, which opens with DRS. */
  DrsFlap: 1,
} as const;

export type MaterialId = (typeof Material)[keyof typeof Material];
export type PartId = (typeof Part)[keyof typeof Part];

export const VERTEX_BYTES = 28;

export class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  /** Material id and part id, two per vertex. */
  readonly materials: number[] = [];
  readonly indices: number[] = [];
  /** Stamped on every vertex added from now on. */
  material: MaterialId = Material.Matte;
  part: PartId = Part.Rigid;

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(p: Point, n: Point, color: RGBA): number {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.colors.push(color[0], color[1], color[2], color[3]);
    this.materials.push(this.material, this.part);
    return this.vertexCount - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  /** A flat-shaded quad from four corners (in order around the edge). */
  face(p0: Point, p1: Point, p2: Point, p3: Point, color: RGBA): void {
    const n = faceNormal(p0, p1, p3);
    const a = this.vertex(p0, n, color);
    const b = this.vertex(p1, n, color);
    const c = this.vertex(p2, n, color);
    const d = this.vertex(p3, n, color);
    this.quad(a, b, c, d);
  }

  /**
   * A six-sided solid from its eight corners: bottom ring then top ring, each going around the
   * same way. Covers axis-aligned boxes and boxes bent along the track alike.
   */
  solid(corners: readonly Point[], color: RGBA, top: RGBA = color): void {
    const [b0, b1, b2, b3, t0, t1, t2, t3] = corners;
    this.face(t0, t1, t2, t3, top);
    this.face(b3, b2, b1, b0, color);
    this.face(b0, b1, t1, t0, color);
    this.face(b1, b2, t2, t1, color);
    this.face(b2, b3, t3, t2, color);
    this.face(b3, b0, t0, t3, color);
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGBA, top: RGBA = color): void {
    this.solid(
      [
        [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
        [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
      ],
      color,
      top,
    );
  }

  /** An upright cone (tree crown), smooth-shaded. */
  cone(cx: number, cy: number, cz: number, radius: number, height: number, segments: number, color: RGBA): void {
    const apex = this.vertex([cx, cy + height, cz], [0, 1, 0], color);
    const ring: number[] = [];
    const slope = radius / height;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const len = Math.hypot(nx, slope, nz);
      ring.push(this.vertex([cx + nx * radius, cy, cz + nz * radius], [nx / len, slope / len, nz / len], color));
    }
    for (let i = 0; i < segments; i++) this.triangle(apex, ring[i], ring[(i + 1) % segments]);
  }

  /**
   * A smooth surface from a grid of points: `rows` rings of `cols` points each, row-major. Normals
   * come from the grid itself (central differences), so any lofted shape shades smoothly. `wrap`
   * closes each ring; `inside` gives a point inside each ring, used to orient the normals.
   */
  grid(points: readonly Point[], rows: number, cols: number, wrap: boolean, color: (row: number, col: number) => RGBA, inside: (row: number) => Point): void {
    const first = this.vertexCount;
    const at = (r: number, c: number): Point => points[r * cols + c];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cPrev = wrap ? (c - 1 + cols) % cols : Math.max(0, c - 1);
        const cNext = wrap ? (c + 1) % cols : Math.min(cols - 1, c + 1);
        const rPrev = Math.max(0, r - 1);
        const rNext = Math.min(rows - 1, r + 1);
        const u = sub(at(r, cNext), at(r, cPrev));
        let v = sub(at(rNext, c), at(rPrev, c));
        // A ring that collapses to a point (nose tip, wing tip) has no length along the rows.
        if (Math.hypot(v[0], v[1], v[2]) < 1e-6) v = [1e-3, 0, 0];
        let n = normalize(cross(u, v));
        const p = at(r, c);
        const o = inside(r);
        if (n[0] * (p[0] - o[0]) + n[1] * (p[1] - o[1]) + n[2] * (p[2] - o[2]) < 0) n = [-n[0], -n[1], -n[2]];
        this.vertex(p, n, color(r, c));
      }
    }
    const span = wrap ? cols : cols - 1;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < span; c++) {
        const c1 = (c + 1) % cols;
        this.quad(first + r * cols + c, first + r * cols + c1, first + (r + 1) * cols + c1, first + (r + 1) * cols + c);
      }
    }
  }

  /** Closes a ring of points with a flat fan (caps of lofted parts). */
  cap(ring: readonly Point[], normal: Point, color: RGBA): void {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of ring) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const center = this.vertex([cx / ring.length, cy / ring.length, cz / ring.length], normal, color);
    const first = this.vertexCount;
    for (const p of ring) this.vertex(p, normal, color);
    for (let i = 0; i < ring.length; i++) this.triangle(center, first + i, first + ((i + 1) % ring.length));
  }

  /** Appends another mesh, transformed by `map` (positions) and `mapNormal`. */
  append(other: MeshBuilder, map: (p: Point) => Point, mapNormal: (n: Point) => Point): void {
    const offset = this.vertexCount;
    for (let i = 0; i < other.vertexCount; i++) {
      const p = map([other.positions[i * 3], other.positions[i * 3 + 1], other.positions[i * 3 + 2]]);
      const n = mapNormal([other.normals[i * 3], other.normals[i * 3 + 1], other.normals[i * 3 + 2]]);
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0], n[1], n[2]);
      this.colors.push(other.colors[i * 4], other.colors[i * 4 + 1], other.colors[i * 4 + 2], other.colors[i * 4 + 3]);
      this.materials.push(other.materials[i * 2], other.materials[i * 2 + 1]);
    }
    for (const index of other.indices) this.indices.push(index + offset);
  }
}

function sub(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(a: Point): Point {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function faceNormal(a: Point, b: Point, c: Point): Point {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  // Lighting is two-sided anyway; keep normals pointing to the sky where it is ambiguous.
  return ny < -0.999 ? [-nx, -ny, -nz] : [nx, ny, nz];
}

export interface GpuMesh {
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  count: number;
}

/** Packs a mesh into the interleaved layout described at the top of this file. */
function interleave(mesh: MeshBuilder): ArrayBuffer {
  const count = mesh.vertexCount;
  const data = new ArrayBuffer(count * VERTEX_BYTES);
  const f32 = new Float32Array(data);
  const i16 = new Int16Array(data);
  const u8 = new Uint8Array(data);
  const unit = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  for (let i = 0; i < count; i++) {
    const base = i * VERTEX_BYTES;
    f32[base / 4] = mesh.positions[i * 3];
    f32[base / 4 + 1] = mesh.positions[i * 3 + 1];
    f32[base / 4 + 2] = mesh.positions[i * 3 + 2];
    i16[(base + 12) / 2] = unit(mesh.normals[i * 3]);
    i16[(base + 12) / 2 + 1] = unit(mesh.normals[i * 3 + 1]);
    i16[(base + 12) / 2 + 2] = unit(mesh.normals[i * 3 + 2]);
    for (let k = 0; k < 3; k++) u8[base + 20 + k] = Math.round(Math.max(0, Math.min(1, mesh.colors[i * 4 + k])) * 255);
    u8[base + 23] = mesh.colors[i * 4 + 3];
    u8[base + 24] = mesh.materials[i * 2];
    u8[base + 25] = mesh.materials[i * 2 + 1];
  }
  return data;
}

/** Binds the per-vertex attributes (locations 0 to 3) of the currently bound array buffer. */
export function vertexLayout(gl: WebGL2RenderingContext): void {
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.SHORT, true, VERTEX_BYTES, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 20);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 24);
}

export function upload(gl: WebGL2RenderingContext, mesh: MeshBuilder): GpuMesh {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const vertices = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, interleave(mesh), gl.STATIC_DRAW);
  vertexLayout(gl);

  const index = gl.createBuffer()!;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(mesh.indices), gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, buffers: [vertices, index], count: mesh.indices.length };
}

/**
 * Per-instance attributes: a model matrix (locations 4 to 7) and one vec4 of per-instance state
 * (location 8), read from `buffer` at `INSTANCE_FLOATS` floats per instance.
 */
export const INSTANCE_FLOATS = 20;

/** A second vertex array over the same geometry, fed per instance from `instances`. */
export function instanced(gl: WebGL2RenderingContext, mesh: GpuMesh, instances: WebGLBuffer): GpuMesh {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]);
  vertexLayout(gl);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.buffers[1]);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  const stride = INSTANCE_FLOATS * 4;
  for (let k = 0; k < 5; k++) {
    gl.enableVertexAttribArray(4 + k);
    gl.vertexAttribPointer(4 + k, 4, gl.FLOAT, false, stride, k * 16);
    gl.vertexAttribDivisor(4 + k, 1);
  }
  gl.bindVertexArray(null);
  // Shares the geometry buffers: releasing this view only deletes its own vertex array.
  return { vao, buffers: [], count: mesh.count };
}

export function release(gl: WebGL2RenderingContext, mesh: GpuMesh): void {
  gl.deleteVertexArray(mesh.vao);
  for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
}
