/**
 * Eigen-decomposition of a symmetric matrix: Householder reduction to a tridiagonal matrix, then
 * the implicit QL algorithm (the classic tred2/tql2 pair of EISPACK). Plain arithmetic in a fixed
 * order, so the result is the same on every run.
 *
 * `matrix` is n × n and symmetric. On return, `values[c]` is an eigenvalue and its unit eigenvector
 * is `vectors[c·n … c·n + n)`. The vectors are stored one after another (column-major), which is
 * also what makes every inner loop below walk memory in order.
 */
export function symmetricEigen(n: number, matrix: Float64Array, vectors: Float64Array, values: Float64Array): void {
  const V = vectors;
  const d = values;
  const e = new Float64Array(n);
  V.set(matrix.subarray(0, n * n));
  // In the comments, V[r][c] is row r of column c, stored at V[c * n + r].

  // Householder reduction to tridiagonal form.
  for (let j = 0; j < n; j++) d[j] = V[j * n + n - 1];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0;
    let h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) {
        d[j] = V[j * n + i - 1];
        V[j * n + i] = 0;
        V[i * n + j] = 0;
      }
    } else {
      for (let k = 0; k < i; k++) {
        d[k] /= scale;
        h += d[k] * d[k];
      }
      let f = d[i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g;
      h -= f * g;
      d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        const col = j * n;
        f = d[j];
        V[i * n + j] = f;
        g = e[j] + V[col + j] * f;
        for (let k = j + 1; k <= i - 1; k++) {
          g += V[col + k] * d[k];
          e[k] += V[col + k] * f;
        }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) {
        e[j] /= h;
        f += e[j] * d[j];
      }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        const col = j * n;
        f = d[j];
        g = e[j];
        for (let k = j; k <= i - 1; k++) V[col + k] -= f * e[k] + g * d[k];
        d[j] = V[col + i - 1];
        V[col + i] = 0;
      }
    }
    d[i] = h;
  }

  // Accumulate the transformations.
  for (let i = 0; i < n - 1; i++) {
    const next = (i + 1) * n;
    V[i * n + n - 1] = V[i * n + i];
    V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = V[next + k] / h;
      for (let j = 0; j <= i; j++) {
        const col = j * n;
        let g = 0;
        for (let k = 0; k <= i; k++) g += V[next + k] * V[col + k];
        for (let k = 0; k <= i; k++) V[col + k] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[next + k] = 0;
  }
  for (let j = 0; j < n; j++) {
    d[j] = V[j * n + n - 1];
    V[j * n + n - 1] = 0;
  }
  V[n * n - 1] = 1;
  e[0] = 0;

  // Implicit QL on the tridiagonal matrix (diagonal d, sub-diagonal e).
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0;
  let tst1 = 0;
  const eps = 2 ** -52;
  for (let l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n - 1 && Math.abs(e[m]) > eps * tst1) m++;
    // A bounded number of sweeps: on a matrix that refuses to converge the result is a little
    // less accurate, which beats freezing the page.
    for (let iteration = 0; m > l && iteration < 100; iteration++) {
      let g = d[l];
      let p = (d[l + 1] - g) / (2 * e[l]);
      let r = Math.sqrt(p * p + 1);
      if (p < 0) r = -r;
      d[l] = e[l] / (p + r);
      d[l + 1] = e[l] * (p + r);
      const dl1 = d[l + 1];
      let h = g - d[l];
      for (let i = l + 2; i < n; i++) d[i] -= h;
      f += h;

      p = d[m];
      let c = 1;
      let c2 = 1;
      let c3 = 1;
      const el1 = e[l + 1];
      let s = 0;
      let s2 = 0;
      for (let i = m - 1; i >= l; i--) {
        c3 = c2;
        c2 = c;
        s2 = s;
        g = c * e[i];
        h = c * p;
        r = Math.sqrt(p * p + e[i] * e[i]);
        e[i + 1] = s * r;
        s = e[i] / r;
        c = p / r;
        p = c * d[i] - s * g;
        d[i + 1] = h + s * (c * g + s * d[i]);
        const a = i * n;
        const b = a + n;
        for (let k = 0; k < n; k++) {
          const t = V[b + k];
          V[b + k] = s * V[a + k] + c * t;
          V[a + k] = c * V[a + k] - s * t;
        }
      }
      p = (-s * s2 * c3 * el1 * e[l]) / dl1;
      e[l] = s * p;
      d[l] = c * p;
      if (Math.abs(e[l]) <= eps * tst1) break;
    }
    d[l] += f;
    e[l] = 0;
  }
}
