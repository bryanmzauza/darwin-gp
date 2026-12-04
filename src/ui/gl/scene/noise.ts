/**
 * Deterministic noise for laying out the landscape: the same circuit always gets the same hills,
 * trees and buildings, so captures and screenshots are reproducible.
 */

/** Integer lattice hash in [0, 1). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1). */
export function valueNoise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Fractal noise in about [-1, 1]: `octaves` layers, each twice as fine and half as strong. */
export function fbm(x: number, y: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += (valueNoise(x, y, seed + o * 31) * 2 - 1) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    // Rotate each octave a little so the lattice does not show.
    const nx = x * 1.6 + y * 1.2;
    y = -x * 1.2 + y * 1.6;
    x = nx;
  }
  return sum / norm;
}

/** Ridged noise in [0, 1]: sharp crests, as mountain ranges have. */
export function ridged(x: number, y: number, octaves: number, seed = 0): number {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    let r = 1 - Math.abs(valueNoise(x, y, seed + o * 17) * 2 - 1);
    r *= r * weight;
    weight = Math.min(1, r * 1.6);
    sum += r * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    const nx = x * 1.6 + y * 1.2;
    y = -x * 1.2 + y * 1.6;
    x = nx;
  }
  return sum / norm;
}

/** A small deterministic generator for placing things one after another. */
export class Random {
  private state: number;
  constructor(seed: number) {
    this.state = (seed ^ 0x6d2b79f5) >>> 0 || 1;
  }
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }
}

/** Seed from a string (the circuit id), so each circuit has its own layout. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
