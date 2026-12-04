/**
 * The little linear algebra the 3D view needs. Matrices are column-major Float32Arrays, as
 * WebGL expects.
 *
 * World axes: X = map x (east), Y = up (elevation), Z = map y (south). With the map's y axis
 * pointing down the screen this is a right-handed system, so nothing is mirrored.
 */
export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

export function mat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function perspective(out: Mat4, fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

export function ortho(out: Mat4, left: number, right: number, bottom: number, top: number, near: number, far: number): Mat4 {
  out.fill(0);
  out[0] = 2 / (right - left);
  out[5] = 2 / (top - bottom);
  out[10] = -2 / (far - near);
  out[12] = -(right + left) / (right - left);
  out[13] = -(top + bottom) / (top - bottom);
  out[14] = -(far + near) / (far - near);
  out[15] = 1;
  return out;
}

export function lookAt(out: Mat4, eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): Mat4 {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xy /= len;
  xz /= len;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

export function multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4];
    const b1 = b[c * 4 + 1];
    const b2 = b[c * 4 + 2];
    const b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

/**
 * Places a car: local +X is forward, +Y up, +Z the car's right side.
 * `heading` is the map angle, `pitch` the road slope (nose up when climbing) and `roll` the
 * road's sideways tilt (positive = left side higher).
 */
export function carMatrix(
  out: Mat4,
  mapX: number,
  mapY: number,
  height: number,
  heading: number,
  pitch: number,
  roll: number,
): Mat4 {
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  // Forward, tilted by the slope.
  const fx = ch * cp;
  const fy = sp;
  const fz = sh * cp;
  // Right side, lowered when the left side is higher.
  let rx = -sh * cr;
  let ry = -sr;
  let rz = ch * cr;
  // Up = right × forward, then re-orthogonalise right = forward × up.
  let ux = ry * fz - rz * fy;
  let uy = rz * fx - rx * fz;
  let uz = rx * fy - ry * fx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  rx = fy * uz - fz * uy;
  ry = fz * ux - fx * uz;
  rz = fx * uy - fy * ux;

  out[0] = fx;
  out[1] = fy;
  out[2] = fz;
  out[3] = 0;
  out[4] = ux;
  out[5] = uy;
  out[6] = uz;
  out[7] = 0;
  out[8] = rx;
  out[9] = ry;
  out[10] = rz;
  out[11] = 0;
  out[12] = mapX;
  out[13] = height;
  out[14] = mapY;
  out[15] = 1;
  return out;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Transforms a point by an affine matrix (no perspective divide). */
export function transformPoint(m: Mat4, x: number, y: number, z: number, out: Vec3): Vec3 {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  return out;
}

/** The six planes of a view-projection frustum (a, b, c, d per plane, normals pointing inwards). */
export function frustumPlanes(vp: Mat4, out: Float32Array): Float32Array {
  for (let p = 0; p < 6; p++) {
    const row = p >> 1;
    const sign = p & 1 ? -1 : 1;
    let a = vp[3] + sign * vp[row];
    let b = vp[7] + sign * vp[4 + row];
    let c = vp[11] + sign * vp[8 + row];
    let d = vp[15] + sign * vp[12 + row];
    const len = Math.hypot(a, b, c) || 1;
    a /= len;
    b /= len;
    c /= len;
    d /= len;
    out[p * 4] = a;
    out[p * 4 + 1] = b;
    out[p * 4 + 2] = c;
    out[p * 4 + 3] = d;
  }
  return out;
}

export function sphereVisible(planes: Float32Array, x: number, y: number, z: number, radius: number): boolean {
  for (let p = 0; p < 6; p++) {
    if (planes[p * 4] * x + planes[p * 4 + 1] * y + planes[p * 4 + 2] * z + planes[p * 4 + 3] < -radius) return false;
  }
  return true;
}
