import { Material, MeshBuilder, Paint, Part, type Point, type RGBA } from './mesh';

/**
 * A current Formula 1 car, built procedurally at its real size: 5.6 m long, 2.0 m wide over the
 * rear tyres, 0.95 m to the top of the airbox, 3.6 m wheelbase, 18-inch wheels with 0.72 m tyres
 * (0.305 m wide in front, 0.405 m at the rear).
 *
 * Local frame: +X forward, +Y up, +Z to the car's right; the origin is on the ground under the
 * centre of mass, which sits a little behind the middle of the wheelbase. The body is lofted from
 * interpolated cross-sections; the wheels are separate meshes so they can spin and steer.
 */
export const FRONT_AXLE_X = 1.95;
export const REAR_AXLE_X = -1.65;
export const TYRE_RADIUS = 0.36;
export const FRONT_TYRE_WIDTH = 0.305;
export const REAR_TYRE_WIDTH = 0.405;
/** Lateral position of each tyre's centre plane. */
export const FRONT_TRACK_HALF = 0.8;
export const REAR_TRACK_HALF = 0.7975;

/** The DRS flap turns about this point (x, y) by up to this angle (rad) when fully open. */
export const DRS_PIVOT: readonly [number, number] = [-2.443, 0.915];
export const DRS_ANGLE = 0.42;

/** The cockpit opening, which the livery pattern paints black inside. */
export const COCKPIT = { rear: 0.14, front: 0.92, halfWidth: 0.215, rim: 0.645 } as const;

/** Where the onboard camera sits: on top of the airbox, just behind the roll hoop. */
export const ONBOARD_EYE: Point = [-0.3, 1.15, 0];

/**
 * Tessellation of one level of detail. Close up the car needs smooth curves; a car a few dozen
 * pixels tall needs a fraction of the triangles, and drawing them all would waste the GPU on
 * triangles smaller than a pixel.
 */
export interface Detail {
  /** Points round the monocoque, and round each sidepod. */
  body: number;
  pod: number;
  /** Sections interpolated between the listed stations. */
  steps: number;
  /** Points along each aerofoil surface, and span divisions per metre. */
  chord: number;
  span: number;
  /** Segments round tubes and spheres, and round the wheels. */
  round: number;
  wheel: number;
}

export const HIGH_DETAIL: Detail = { body: 64, pod: 40, steps: 4, chord: 9, span: 12.5, round: 10, wheel: 48 };
export const LOW_DETAIL: Detail = { body: 20, pod: 12, steps: 1, chord: 4, span: 2.5, round: 5, wheel: 14 };

const CARBON: RGBA = [0.06, 0.06, 0.07, Paint.Fixed];
const BLACK: RGBA = [0.025, 0.025, 0.03, Paint.Fixed];
const BODY: RGBA = [1, 1, 1, Paint.Body];

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Smoothly resamples a table of stations (rows of numbers), `steps` samples per interval. */
function resample(table: readonly (readonly number[])[], steps: number): number[][] {
  const out: number[][] = [];
  const last = table.length - 1;
  for (let i = 0; i < last; i++) {
    const a = table[Math.max(0, i - 1)];
    const b = table[i];
    const c = table[i + 1];
    const d = table[Math.min(last, i + 2)];
    for (let s = 0; s < steps; s++) out.push(b.map((_, k) => catmullRom(a[k], b[k], c[k], d[k], s / steps)));
  }
  out.push([...table[last]]);
  return out;
}

const pow = (v: number, e: number) => Math.pow(Math.abs(v), e);

/**
 * One cross-section: a superellipse split at the "belt" (the widest line) into an upper half,
 * which can narrow towards the top (`topWidth`, the tent shape of an engine cover), and a lower
 * half, whose outer side can be pulled in (`undercut`, the scooped sidepod bottom). The inner
 * side can be a different width, so a sidepod can reach into the chassis.
 */
interface Section {
  x: number;
  /** Lateral centre and half-widths outboard (+z side) and inboard. */
  zc: number;
  wOut: number;
  wIn: number;
  top: number;
  bottom: number;
  belt: number;
  nTop: number;
  nBottom: number;
  topWidth: number;
  undercut: number;
}

function sectionRing(s: Section, count: number, deform?: (p: [number, number, number]) => void): Point[] {
  const ring: Point[] = [];
  for (let k = 0; k < count; k++) {
    // Start at the top centre and go round towards +z.
    const a = (k / count) * Math.PI * 2;
    const u = Math.cos(a);
    const v = Math.sin(a);
    const w = v >= 0 ? s.wOut : s.wIn;
    let y: number;
    let z: number;
    if (u >= 0) {
      const h = pow(u, 2 / s.nTop);
      y = s.belt + (s.top - s.belt) * h;
      z = Math.sign(v) * w * pow(v, 2 / s.nTop) * (1 - (1 - s.topWidth) * h);
    } else {
      const h = pow(u, 2 / s.nBottom);
      y = s.belt - (s.belt - s.bottom) * h;
      z = Math.sign(v) * w * pow(v, 2 / s.nBottom) - (v > 0 ? s.undercut * h : 0);
    }
    const p: [number, number, number] = [s.x, y, s.zc + z];
    deform?.(p);
    ring.push(p);
  }
  return ring;
}

/** Lofts a list of sections into a smooth closed surface, capping both ends. */
function loft(m: MeshBuilder, sections: Section[], count: number, color: RGBA, deform?: (p: [number, number, number]) => void, frontCap: RGBA = color, backCap: RGBA = color): void {
  const points: Point[] = [];
  for (const s of sections) points.push(...sectionRing(s, count, deform));
  const centers = sections.map((s): Point => [s.x, (s.top + s.bottom) / 2, s.zc]);
  m.grid(points, sections.length, count, true, () => color, (row) => centers[row]);
  const first = points.slice(0, count);
  const last = points.slice(points.length - count);
  m.cap(first, [Math.sign(sections[0].x - sections[1].x), 0, 0], frontCap);
  m.cap(last, [Math.sign(sections[sections.length - 1].x - sections[sections.length - 2].x), 0, 0], backCap);
}

/**
 * A tube along a path (halo, suspension arms, mirror stalks), with an elliptical section:
 * `rx` across the path in the horizontal plane, `ry` in the vertical one.
 */
function tube(m: MeshBuilder, path: readonly Point[], rx: number, ry: number, segments: number, color: RGBA): void {
  const points: Point[] = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    let tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    // Side vector: horizontal and perpendicular to the path (or along x for vertical paths).
    let sx = -tz;
    let sz = tx;
    let sl = Math.hypot(sx, sz);
    if (sl < 1e-3) {
      sx = 0;
      sz = 1;
      sl = 1;
    }
    sx /= sl;
    sz /= sl;
    // Up vector = tangent × side.
    const ux = ty * sz;
    const uy = tz * sx - tx * sz;
    const uz = -ty * sx;
    for (let k = 0; k < segments; k++) {
      const phi = (k / segments) * Math.PI * 2;
      const c = Math.cos(phi) * rx;
      const s = Math.sin(phi) * ry;
      points.push([path[i][0] + sx * c + ux * s, path[i][1] + uy * s, path[i][2] + sz * c + uz * s]);
    }
  }
  m.grid(points, path.length, segments, true, () => color, (row) => path[row]);
}

/** Catmull-Rom smoothing of a 3D control polygon (open), `steps` samples per span. */
function smoothPath(control: readonly Point[], steps: number): Point[] {
  const rows = resample(control as unknown as number[][], steps);
  return rows.map((r): Point => [r[0], r[1], r[2]]);
}

/**
 * A thin flat plate in the x-y plane at lateral position z (endplates, fins, pylons). `top` and
 * `bottom` run from front to back with the same number of points.
 */
function plate(m: MeshBuilder, top: readonly (readonly [number, number])[], bottom: readonly (readonly [number, number])[], z: number, thickness: number, color: RGBA): void {
  for (const side of [-1, 1]) {
    const zz = z + (side * thickness) / 2;
    const n: Point = [0, 0, side];
    const first = m.vertexCount;
    for (let i = 0; i < top.length; i++) {
      m.vertex([top[i][0], top[i][1], zz], n, color);
      m.vertex([bottom[i][0], bottom[i][1], zz], n, color);
    }
    for (let i = 0; i < top.length - 1; i++) m.quad(first + i * 2, first + i * 2 + 2, first + i * 2 + 3, first + i * 2 + 1);
  }
  // Rim all the way round.
  const outline = [...top, ...[...bottom].reverse()];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    m.face([a[0], a[1], z - thickness / 2], [b[0], b[1], z - thickness / 2], [b[0], b[1], z + thickness / 2], [a[0], a[1], z + thickness / 2], color);
  }
}

function ellipsoid(m: MeshBuilder, c: Point, r: Point, rings: number, segments: number, color: (n: Point) => RGBA): void {
  const first = m.vertexCount;
  for (let i = 0; i <= rings; i++) {
    const theta = (i / rings) * Math.PI;
    for (let k = 0; k <= segments; k++) {
      const phi = (k / segments) * Math.PI * 2;
      const ux = Math.sin(theta) * Math.cos(phi);
      const uy = Math.cos(theta);
      const uz = Math.sin(theta) * Math.sin(phi);
      const nx = ux / r[0];
      const ny = uy / r[1];
      const nz = uz / r[2];
      const nl = Math.hypot(nx, ny, nz) || 1;
      const n: Point = [nx / nl, ny / nl, nz / nl];
      m.vertex([c[0] + ux * r[0], c[1] + uy * r[1], c[2] + uz * r[2]], n, color(n));
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < segments; k++) {
      const a = first + i * (segments + 1) + k;
      m.quad(a, a + 1, a + segments + 2, a + segments + 1);
    }
  }
}

/**
 * A wing element: an inverted, cambered aerofoil swept across the span. At each spanwise
 * station `shape(z)` gives the leading edge (x, y), the chord and the angle (rad, trailing edge
 * up). The section is closed and both span ends are capped.
 */
interface Aerofoil {
  x: number;
  y: number;
  chord: number;
  angle: number;
}

function wingElement(m: MeshBuilder, d: Detail, z0: number, z1: number, shape: (z: number) => Aerofoil, color: RGBA, thickness = 0.09, camber = 0.05): void {
  const chordSteps = d.chord;
  const spanSteps = Math.max(2, Math.round(Math.abs(z1 - z0) * d.span));
  const count = chordSteps * 2;
  const points: Point[] = [];
  const centers: Point[] = [];
  for (let j = 0; j <= spanSteps; j++) {
    const z = z0 + ((z1 - z0) * j) / spanSteps;
    const f = shape(z);
    const dx = -Math.cos(f.angle);
    const dy = Math.sin(f.angle);
    const mx = Math.sin(f.angle);
    const my = Math.cos(f.angle);
    const at = (xi: number, side: number): Point => {
      const t = thickness * 5 * (0.2969 * Math.sqrt(xi) - 0.126 * xi - 0.3516 * xi * xi + 0.2843 * xi ** 3 - 0.1036 * xi ** 4);
      // Inverted wing: the camber line bows downwards, towards the suction side.
      const yc = -camber * 4 * xi * (1 - xi);
      const off = (yc + side * t) * f.chord;
      return [f.x + dx * xi * f.chord + mx * off, f.y + dy * xi * f.chord + my * off, z];
    };
    for (let k = 0; k < chordSteps; k++) {
      const xi = 0.5 - 0.5 * Math.cos((Math.PI * (chordSteps - k)) / chordSteps);
      points.push(at(xi, 1));
    }
    for (let k = 0; k < chordSteps; k++) {
      const xi = 0.5 - 0.5 * Math.cos((Math.PI * k) / chordSteps);
      points.push(at(xi, -1));
    }
    centers.push([f.x + dx * 0.4 * f.chord, f.y + dy * 0.4 * f.chord - camber * f.chord, z]);
  }
  m.grid(points, spanSteps + 1, count, true, () => color, (row) => centers[row]);
  m.cap(points.slice(0, count), [Math.sign(z0 - z1), 0, 0], color);
  m.cap(points.slice(points.length - count), [Math.sign(z1 - z0), 0, 0], color);
}

/**
 * Surface of revolution around the z axis (wheels): `profile` is a list of (radius, z) points,
 * `interior` a point inside the solid (in the same plane) that orients the normals.
 */
function lathe(m: MeshBuilder, profile: readonly (readonly [number, number])[], interior: readonly [number, number], segments: number, color: RGBA): void {
  const first = m.vertexCount;
  for (let j = 0; j < profile.length; j++) {
    const prev = profile[Math.max(0, j - 1)];
    const next = profile[Math.min(profile.length - 1, j + 1)];
    let nr = next[1] - prev[1];
    let nz = -(next[0] - prev[0]);
    const len = Math.hypot(nr, nz) || 1;
    nr /= len;
    nz /= len;
    if (nr * (profile[j][0] - interior[0]) + nz * (profile[j][1] - interior[1]) < 0) {
      nr = -nr;
      nz = -nz;
    }
    for (let k = 0; k <= segments; k++) {
      const a = (k / segments) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      m.vertex([profile[j][0] * c, profile[j][0] * s, profile[j][1]], [nr * c, nr * s, nz], color);
    }
  }
  for (let j = 0; j < profile.length - 1; j++) {
    for (let k = 0; k < segments; k++) {
      const a = first + j * (segments + 1) + k;
      m.quad(a, a + 1, a + segments + 2, a + segments + 1);
    }
  }
}

/** Builds a part for the right-hand side and mirrors it to the left. */
function mirrored(m: MeshBuilder, build: (side: MeshBuilder) => void): void {
  const half = new MeshBuilder();
  half.material = m.material;
  half.part = m.part;
  build(half);
  m.append(half, (p) => p, (n) => n);
  m.append(half, (p) => [p[0], p[1], -p[2]], (n) => [n[0], n[1], -n[2]]);
}

const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Monocoque, nose and engine cover, front to back:
 * x, half-width, top, bottom, belt height, top and bottom roundness, width left at the top.
 */
const MAIN_BODY: readonly (readonly number[])[] = [
  [3.05, 0.03, 0.2, 0.12, 0.16, 2.2, 2.2, 1.0],
  [3.0, 0.07, 0.232, 0.103, 0.165, 2.5, 2.8, 0.9],
  [2.85, 0.1, 0.275, 0.1, 0.18, 2.6, 3.0, 0.85],
  [2.6, 0.12, 0.335, 0.105, 0.2, 2.6, 3.0, 0.85],
  [2.3, 0.135, 0.405, 0.115, 0.23, 2.7, 3.0, 0.85],
  [2.0, 0.15, 0.47, 0.125, 0.26, 2.8, 3.2, 0.85],
  [1.7, 0.175, 0.535, 0.12, 0.29, 3.0, 3.5, 0.85],
  [1.4, 0.215, 0.59, 0.09, 0.31, 3.0, 4.0, 0.85],
  [1.1, 0.25, 0.63, 0.065, 0.32, 3.2, 5.0, 0.85],
  [0.8, 0.28, 0.66, 0.06, 0.33, 3.4, 6.0, 0.85],
  [0.5, 0.295, 0.675, 0.06, 0.34, 3.4, 6.0, 0.85],
  [0.2, 0.3, 0.69, 0.06, 0.34, 3.4, 6.0, 0.85],
  [0.05, 0.3, 0.8, 0.06, 0.36, 2.6, 6.0, 0.55],
  [-0.1, 0.295, 0.95, 0.06, 0.36, 2.2, 6.0, 0.4],
  [-0.3, 0.285, 0.945, 0.06, 0.35, 2.2, 6.0, 0.4],
  [-0.55, 0.27, 0.86, 0.06, 0.34, 2.3, 6.0, 0.42],
  [-0.9, 0.245, 0.745, 0.07, 0.33, 2.4, 5.0, 0.45],
  [-1.25, 0.21, 0.625, 0.085, 0.32, 2.6, 4.0, 0.5],
  [-1.55, 0.17, 0.53, 0.11, 0.32, 2.8, 3.5, 0.55],
  [-1.85, 0.12, 0.45, 0.16, 0.33, 3.0, 3.0, 0.65],
  [-2.1, 0.09, 0.41, 0.22, 0.32, 3.0, 3.0, 0.75],
  [-2.4, 0.07, 0.38, 0.26, 0.32, 3.0, 3.0, 0.8],
];

/**
 * Right sidepod, front to back: x, lateral centre, half-width outboard, top, bottom, belt,
 * roundness top and bottom, undercut. The inboard side always reaches into the chassis.
 */
const SIDEPOD: readonly (readonly number[])[] = [
  [0.8, 0.555, 0.14, 0.575, 0.33, 0.47, 2.6, 2.6, 0.0],
  [0.74, 0.56, 0.165, 0.6, 0.27, 0.47, 3.0, 2.6, 0.03],
  [0.55, 0.555, 0.175, 0.61, 0.18, 0.45, 3.2, 2.4, 0.08],
  [0.25, 0.545, 0.18, 0.6, 0.13, 0.43, 3.2, 2.2, 0.11],
  [-0.1, 0.52, 0.175, 0.57, 0.11, 0.4, 3.0, 2.2, 0.11],
  [-0.45, 0.475, 0.16, 0.52, 0.1, 0.37, 2.8, 2.2, 0.09],
  [-0.8, 0.41, 0.135, 0.46, 0.09, 0.34, 2.6, 2.4, 0.07],
  [-1.1, 0.35, 0.11, 0.4, 0.085, 0.31, 2.6, 2.6, 0.05],
  [-1.35, 0.27, 0.06, 0.35, 0.085, 0.29, 2.6, 2.6, 0.02],
  [-1.5, 0.22, 0.03, 0.32, 0.09, 0.28, 2.6, 2.6, 0.0],
];

/** The trough the driver sits in, pressed into the top of the monocoque. */
function cockpitOpening(p: [number, number, number]): void {
  const along = smooth01(COCKPIT.rear, COCKPIT.rear + 0.08, p[0]) * (1 - smooth01(COCKPIT.front - 0.1, COCKPIT.front, p[0]));
  if (along <= 0 || p[1] < 0.45) return;
  const across = 1 - smooth01(COCKPIT.halfWidth - 0.045, COCKPIT.halfWidth, Math.abs(p[2]));
  p[1] += (Math.min(p[1], 0.42) - p[1]) * along * across;
}

function bodywork(m: MeshBuilder, d: Detail): void {
  m.material = Material.Paint;
  const main = resample(MAIN_BODY, d.steps).map(
    ([x, w, top, bottom, belt, nTop, nBottom, topWidth]): Section => ({ x, zc: 0, wOut: w, wIn: w, top, bottom, belt, nTop, nBottom, topWidth, undercut: 0 }),
  );
  loft(m, main, d.body, BODY, cockpitOpening);

  // Sidepods, with a dark inlet at the front.
  mirrored(m, (side) => {
    const sections = resample(SIDEPOD, Math.max(1, d.steps - 1)).map(
      ([x, zc, w, top, bottom, belt, nTop, nBottom, undercut]): Section => ({ x, zc, wOut: w, wIn: zc - 0.16, top, bottom, belt, nTop, nBottom, topWidth: 0.85, undercut }),
    );
    loft(side, sections, d.pod, BODY, undefined, BLACK);
  });

  // Airbox intake above the driver's head, on the sloping front of the roll hoop.
  m.material = Material.Matte;
  const inlet: Point[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const along = Math.sin(a) * 0.055;
    inlet.push([0.0 - along * 0.7, 0.87 + along * 0.7, Math.cos(a) * 0.075]);
  }
  m.cap(inlet, [0.71, 0.71, 0], BLACK);

  // Engine-cover fin.
  m.material = Material.Paint;
  plate(
    m,
    [[-0.3, 0.965], [-0.6, 0.935], [-1.0, 0.855], [-1.3, 0.755]],
    [[-0.3, 0.9], [-0.55, 0.82], [-0.9, 0.7], [-1.3, 0.58]],
    0,
    0.008,
    [1, 1, 1, Paint.Accent],
  );

  // Onboard camera pod on top of the airbox, just under the onboard view's eye point.
  m.box(-0.4, -0.26, 0.93, 0.975, -0.034, 0.034, [1, 1, 1, Paint.Detail]);
}

function floorAndDiffuser(m: MeshBuilder): void {
  m.material = Material.Carbon;
  const plan = [
    [1.58, 0.36], [1.45, 0.58], [1.25, 0.74], [1.0, 0.8], [0.5, 0.82], [-0.5, 0.82], [-0.9, 0.78], [-1.15, 0.7], [-1.3, 0.6],
  ];
  const top = 0.058;
  const bottom = 0.035;
  for (let i = 0; i < plan.length - 1; i++) {
    const [x0, h0] = plan[i];
    const [x1, h1] = plan[i + 1];
    m.face([x0, top, -h0], [x1, top, -h1], [x1, top, h1], [x0, top, h0], CARBON);
    m.face([x0, bottom, -h0], [x1, bottom, -h1], [x1, bottom, h1], [x0, bottom, h0], BLACK);
    for (const s of [-1, 1]) {
      m.face([x0, bottom, s * h0], [x1, bottom, s * h1], [x1, top, s * h1], [x0, top, s * h0], CARBON);
      // Upturned floor edge along the flanks.
      if (x0 <= 1.0 && x1 >= -1.15) m.face([x0, top, s * h0], [x1, top, s * h1], [x1, top + 0.05, s * (h1 - 0.01)], [x0, top + 0.05, s * (h0 - 0.01)], CARBON);
    }
  }
  m.face([plan[0][0], bottom, -plan[0][1]], [plan[0][0], bottom, plan[0][1]], [plan[0][0], top, plan[0][1]], [plan[0][0], top, -plan[0][1]], CARBON);

  // Fences under the front of the floor.
  for (const z of [-0.5, -0.36, 0.36, 0.5]) {
    plate(m, [[1.56, 0.2], [1.2, 0.13], [0.95, 0.08]], [[1.56, 0.05], [1.2, 0.05], [0.95, 0.05]], z, 0.01, CARBON);
  }

  // Diffuser: a ramp rising behind the rear axle, with side walls and strakes.
  const exitX = -2.12;
  m.face([-1.3, top, -0.56], [exitX, 0.3, -0.56], [exitX, 0.3, 0.56], [-1.3, top, 0.56], CARBON);
  for (const z of [-0.56, -0.2, 0, 0.2, 0.56]) {
    const wall = Math.abs(z) > 0.5 ? 0.32 : 0.29;
    plate(m, [[-1.3, top + 0.01], [exitX, wall]], [[-1.3, bottom], [exitX, 0.1]], z, 0.01, CARBON);
  }
}

function frontWing(m: MeshBuilder, d: Detail): void {
  // Main plane: one piece under the nose, carbon.
  m.material = Material.Carbon;
  const span = 0.955;
  wingElement(m, d, -span, span, (z) => {
    const s = Math.abs(z) / span;
    return { x: 3.03 - 0.03 * s * s, y: 0.075 + 0.014 * smooth01(0.6, 1, s), chord: 0.3 * (1 - 0.1 * s), angle: 0.05 + 0.08 * s };
  }, CARBON, 0.08, 0.04);

  // Three flaps each side, painted, curling up towards the endplates.
  m.material = Material.Paint;
  const wing: RGBA = [1, 1, 1, Paint.Wing];
  const flaps = [
    { x: 2.8, y: 0.128, chord: 0.2, angle: 0.26, rise: 0.035 },
    { x: 2.66, y: 0.178, chord: 0.16, angle: 0.44, rise: 0.04 },
    { x: 2.545, y: 0.233, chord: 0.13, angle: 0.61, rise: 0.045 },
  ];
  mirrored(m, (side) => {
    for (const f of flaps) {
      wingElement(side, d, 0.11, span, (z) => {
        const s = (z - 0.11) / (span - 0.11);
        return { x: f.x - 0.04 * s * s, y: f.y + f.rise * smooth01(0.5, 1, s), chord: f.chord * (1 - 0.1 * s), angle: f.angle + 0.12 * s };
      }, wing);
    }
    plate(
      side,
      [[3.04, 0.16], [2.92, 0.25], [2.74, 0.31], [2.56, 0.335], [2.4, 0.31]],
      [[3.05, 0.065], [2.92, 0.06], [2.74, 0.06], [2.56, 0.065], [2.4, 0.13]],
      0.962,
      0.012,
      [1, 1, 1, Paint.Endplate],
    );
  });
}

function rearWing(m: MeshBuilder, d: Detail): void {
  const span = 0.494;
  m.material = Material.Paint;
  const wing: RGBA = [1, 1, 1, Paint.Wing];
  wingElement(m, d, -span, span, (z) => {
    const s = Math.abs(z) / span;
    return { x: -2.04, y: 0.745 + 0.02 * s * s, chord: 0.27, angle: 0.17 };
  }, wing);

  // The DRS flap is its own part: the vertex shader turns it about DRS_PIVOT.
  m.part = Part.DrsFlap;
  wingElement(m, d, -span, span, (z) => {
    const s = Math.abs(z) / span;
    return { x: -2.27, y: 0.815 + 0.015 * s * s, chord: 0.25, angle: 0.52 };
  }, wing);
  m.part = Part.Rigid;

  mirrored(m, (side) => {
    plate(
      side,
      [[-1.98, 0.86], [-2.1, 0.93], [-2.3, 0.948], [-2.5, 0.94], [-2.56, 0.89]],
      [[-1.96, 0.5], [-2.1, 0.47], [-2.3, 0.46], [-2.5, 0.5], [-2.56, 0.58]],
      0.5,
      0.012,
      [1, 1, 1, Paint.Endplate],
    );
  });

  m.material = Material.Carbon;
  wingElement(m, d, -0.4, 0.4, () => ({ x: -2.03, y: 0.4, chord: 0.17, angle: 0.2 }), CARBON);
  plate(m, [[-2.1, 0.765], [-2.22, 0.8]], [[-2.0, 0.38], [-2.2, 0.38]], 0, 0.018, CARBON);

  // Rain light on the back of the crash structure.
  m.material = Material.Light;
  m.box(-2.418, -2.39, 0.285, 0.345, -0.04, 0.04, [1, 0.06, 0.04, Paint.Fixed]);
}

function cockpitParts(m: MeshBuilder, d: Detail): void {
  // Halo: a hoop round the driver's head on a single front pillar.
  m.material = Material.Paint;
  const accent: RGBA = [1, 1, 1, Paint.Accent];
  const right: Point[] = [[0.12, 0.655, 0.285], [0.17, 0.745, 0.285], [0.3, 0.79, 0.275], [0.48, 0.81, 0.245], [0.66, 0.815, 0.18], [0.8, 0.815, 0.09], [0.845, 0.815, 0]];
  const hoop = [...right.slice(0, -1), ...[...right].reverse().map((p): Point => [p[0], p[1], -p[2]])];
  tube(m, smoothPath(hoop, d.steps), 0.026, 0.02, d.round, accent);
  tube(m, smoothPath([[0.99, 0.64, 0], [0.93, 0.74, 0], [0.85, 0.805, 0]], d.steps), 0.03, 0.022, d.round, accent);

  // Driver's helmet, with a dark visor.
  helmet(m, d);

  // Mirrors on stalks.
  mirrored(m, (side) => {
    side.material = Material.Paint;
    ellipsoid(side, [0.66, 0.705, 0.46], [0.05, 0.034, 0.085], Math.ceil(d.round * 0.6), Math.round(d.round * 1.2), () => accent);
    side.material = Material.Glass;
    side.box(0.605, 0.612, 0.68, 0.73, 0.39, 0.53, BLACK);
    side.material = Material.Carbon;
    tube(side, [[0.68, 0.6, 0.36], [0.67, 0.685, 0.44]], 0.012, 0.012, Math.ceil(d.round * 0.6), CARBON);
  });
}

const HELMET_CENTER: Point = [0.33, 0.735, 0];
const HELMET_RADII: Point = [0.15, 0.13, 0.12];

/**
 * A patch of an ellipsoid slightly larger than the helmet, laid over it: the visor and the
 * stripe have their own vertices, so their edges stay sharp. `direction(u, v)` maps the patch's
 * unit square to a unit vector from the helmet's centre.
 */
function helmetPatch(m: MeshBuilder, rows: number, cols: number, direction: (u: number, v: number) => Point, color: RGBA): void {
  const r = HELMET_RADII.map((v) => v * 1.02) as unknown as Point;
  const c = HELMET_CENTER;
  const first = m.vertexCount;
  for (let i = 0; i <= rows; i++) {
    for (let k = 0; k <= cols; k++) {
      const [ux, uy, uz] = direction(i / rows, k / cols);
      const n: Point = [ux / r[0], uy / r[1], uz / r[2]];
      const nl = Math.hypot(n[0], n[1], n[2]);
      m.vertex([c[0] + ux * r[0], c[1] + uy * r[1], c[2] + uz * r[2]], [n[0] / nl, n[1] / nl, n[2] / nl], color);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < cols; k++) {
      const a = first + i * (cols + 1) + k;
      m.quad(a, a + 1, a + cols + 2, a + cols + 1);
    }
  }
}

function helmet(m: MeshBuilder, d: Detail): void {
  const deg = Math.PI / 180;
  m.material = Material.Paint;
  ellipsoid(m, HELMET_CENTER, HELMET_RADII, Math.round(d.round * 1.2), d.round * 2, () => [1, 1, 1, Paint.Detail]);
  // A stripe from the brow over the crown to the back, in the livery's primary colour.
  helmetPatch(m, 2, d.round * 2, (u, v) => {
    const a = (78 + u * 24) * deg;
    const b = (35 + v * 165) * deg;
    return [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)];
  }, [1, 1, 1, Paint.Primary]);
  m.material = Material.Glass;
  helmetPatch(m, Math.ceil(d.round * 0.4), d.round, (u, v) => {
    const theta = (62 + u * 34) * deg;
    const phi = (-58 + v * 116) * deg;
    return [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
  }, BLACK);
}

function suspension(m: MeshBuilder, d: Detail): void {
  m.material = Material.Carbon;
  const sides = Math.max(3, Math.round(d.round * 0.6));
  const arm = (side: MeshBuilder, a: Point, b: Point, r = 0.02) => tube(side, [a, b], r, r * 0.45, sides, CARBON);
  mirrored(m, (side) => {
    const fx = FRONT_AXLE_X;
    arm(side, [fx + 0.17, 0.5, 0.16], [fx + 0.02, 0.52, 0.6]);
    arm(side, [fx - 0.17, 0.48, 0.2], [fx + 0.02, 0.52, 0.6]);
    arm(side, [fx + 0.25, 0.22, 0.12], [fx, 0.19, 0.62]);
    arm(side, [fx - 0.23, 0.2, 0.16], [fx, 0.19, 0.62]);
    arm(side, [fx + 0.13, 0.36, 0.14], [fx + 0.11, 0.34, 0.62], 0.014);
    arm(side, [fx, 0.21, 0.58], [fx - 0.05, 0.52, 0.18], 0.014);

    const rx = REAR_AXLE_X;
    arm(side, [rx + 0.2, 0.48, 0.12], [rx, 0.5, 0.58]);
    arm(side, [rx - 0.2, 0.46, 0.1], [rx, 0.5, 0.58]);
    arm(side, [rx + 0.25, 0.19, 0.18], [rx - 0.01, 0.17, 0.58]);
    arm(side, [rx - 0.25, 0.18, 0.12], [rx - 0.01, 0.17, 0.58]);
    arm(side, [rx - 0.3, 0.3, 0.1], [rx - 0.15, 0.3, 0.58], 0.014);
    tube(side, [[rx, 0.36, 0.08], [rx, 0.36, 0.6]], 0.03, 0.03, sides + 2, CARBON);
  });
}

export function buildCarBody(d: Detail): MeshBuilder {
  const m = new MeshBuilder();
  bodywork(m, d);
  floorAndDiffuser(m);
  frontWing(m, d);
  rearWing(m, d);
  cockpitParts(m, d);
  suspension(m, d);
  return m;
}

/**
 * One wheel around its own centre, axle along z, outer face towards +z: the tyre with a
 * compound band on each sidewall, the wheel face (spokes are drawn by the shader, so they can
 * blur with speed and show the brake disc glowing between them) and the brake drum behind it.
 */
export function buildWheel(width: number, d: Detail): MeshBuilder {
  const m = new MeshBuilder();
  const h = width / 2;
  const r = TYRE_RADIUS;
  const bead = 0.236;
  const segments = d.wheel;

  m.material = Material.Rubber;
  lathe(
    m,
    [
      [bead, -h + 0.012], [0.255, -h + 0.002], [0.29, -h], [0.325, -h + 0.004], [0.347, -h + 0.016], [0.357, -h + 0.035], [r, -h + 0.06],
      [r, h - 0.06], [0.357, h - 0.035], [0.347, h - 0.016], [0.325, h - 0.004], [0.29, h], [0.255, h - 0.002], [bead, h - 0.012],
    ],
    [0.3, 0],
    segments,
    [0.075, 0.075, 0.08, Paint.Fixed],
  );
  m.material = Material.Matte;
  for (const s of [-1, 1]) {
    lathe(m, [[0.297, s * (h + 0.0012)], [0.313, s * (h - 0.0006)]], [0.3, 0], segments, [1, 1, 1, Paint.Compound]);
  }

  m.material = Material.Rim;
  const rim: RGBA = [0.13, 0.13, 0.14, Paint.Fixed];
  lathe(m, [[0, h - 0.03], [0.05, h - 0.028], [0.2, h - 0.018], [bead, h - 0.012]], [0.1, 0], segments, rim);
  lathe(m, [[bead, -h + 0.012], [0.15, -h + 0.02]], [0.1, 0], segments, rim);

  m.material = Material.Carbon;
  lathe(m, [[0.15, -h + 0.02], [0.15, -h - 0.07], [0, -h - 0.07]], [0.05, -h], Math.ceil(segments / 2), CARBON);
  m.material = Material.Metal;
  lathe(m, [[0.04, h - 0.03], [0.04, h - 0.006], [0, h - 0.006]], [0, h - 0.03], Math.ceil(segments / 3), [0.62, 0.63, 0.66, Paint.Fixed]);
  return m;
}
