/**
 * The golden race: one stored driver, alone on one circuit, and everything measured about it.
 * Pure (no Node, no DOM), so the test, the `golden` script and a browser page all run the same code.
 *
 * What it pins is the simulator, not the driver: tests/golden.test.ts runs the race again and wants
 * every step of it, and every built circuit, to come out with the very same bits. See
 * src/core/version.ts for what to do when they do not.
 */
import { defaultConfig } from '../src/core/config';
import { Episode, type CarStatus } from '../src/core/simulation';
import type { Track } from '../src/core/track';
import { circuits, trackById } from '../src/core/tracks';
import { BRAIN_VERSION } from '../src/core/version';

export const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const bytes = new DataView(new ArrayBuffer(8));

/**
 * FNV-1a (32 bits) of `hash` carried on over the eight bytes of `value`, least significant first.
 * It reads the double's bits, not its printed digits, so a change in the last bit shows.
 */
export function fnv1a(hash: number, value: number): number {
  bytes.setFloat64(0, value, true);
  for (let i = 0; i < 8; i++) hash = Math.imul(hash ^ bytes.getUint8(i), FNV_PRIME) >>> 0;
  return hash;
}

/** A hash as eight hexadecimal digits. */
export function hex(hash: number): string {
  return hash.toString(16).padStart(8, '0');
}

/** A genome stored as base64 of its float32 weights, least significant byte first. */
export function genomeFromBase64(text: string): Float32Array {
  const raw = atob(text);
  const view = new DataView(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) view.setUint8(i, raw.charCodeAt(i));
  return Float32Array.from({ length: raw.length / 4 }, (_, i) => view.getFloat32(4 * i, true));
}

export interface GoldenRun {
  status: CarStatus;
  steps: number;
  /** Distance covered, m. */
  distance: number;
  /** Lap times, s. */
  laps: number[];
  /** FNV-1a of the bits of x and y after every step. */
  hash: string;
}

export function goldenRun(genome: Float32Array, trackId: string): GoldenRun {
  const episode = new Episode(trackById(trackId), [genome], defaultConfig);
  const car = episode.cars[0];
  const laps: number[] = [];
  let hash = FNV_OFFSET;
  let steps = 0;
  while (!episode.done) {
    episode.step();
    steps++;
    // The position after every step, not only at the end: a difference that the race later
    // smooths out still shows.
    hash = fnv1a(fnv1a(hash, car.x), car.y);
    if (car.laps > laps.length) laps.push(car.lastLap);
  }
  return { status: car.status, steps, distance: car.progress, laps, hash: hex(hash) };
}

/** Everything the simulation reads from a built track. */
export function trackHash(track: Track): string {
  let hash = FNV_OFFSET;
  for (const value of [track.n, track.spacing, track.length, track.halfWidth]) hash = fnv1a(hash, value);
  for (const list of [track.cx, track.cy, track.cz, track.tx, track.ty, track.lx, track.ly, track.rx, track.ry, track.curvature, track.grade, track.bank, track.vcurv, track.drs]) {
    for (const value of list) hash = fnv1a(hash, value);
  }
  return hex(hash);
}

/**
 * The twelve circuits and one procedural track. The golden race only goes round one circuit; the
 * others would change unseen without their own hash.
 */
export const GOLDEN_TRACKS: string[] = [...circuits.map((circuit) => circuit.id), 'seed-1'];

export interface GoldenFixture {
  brainVersion: string;
  trackId: string;
  /** Where the driver came from. */
  origin: string;
  steps: number;
  distance: number;
  laps: number[];
  hash: string;
  /** trackHash of every one of GOLDEN_TRACKS, by id. */
  tracks: Record<string, string>;
  /** The driver, as genomeFromBase64 reads it. */
  genome: string;
}

/** Runs the golden race today. Only a driver that finishes it pins the whole race. */
export function measureFixture(genome: string, trackId: string, origin: string): GoldenFixture {
  const run = goldenRun(genomeFromBase64(genome), trackId);
  if (run.status !== 'finished') throw new Error(`the golden driver must finish the race: ${run.status} after ${run.steps} steps`);
  const tracks = Object.fromEntries(GOLDEN_TRACKS.map((id) => [id, trackHash(trackById(id))]));
  return { brainVersion: BRAIN_VERSION, trackId, origin, steps: run.steps, distance: run.distance, laps: run.laps, hash: run.hash, tracks, genome };
}

/** What `--write` may store: a changed race or circuit only together with a new BRAIN_VERSION. */
export function nextFixture(previous: GoldenFixture | null, measured: GoldenFixture): GoldenFixture {
  if (!previous) return measured;
  // The description is the only thing that may change on its own; everything else is the race.
  const same = JSON.stringify({ ...previous, origin: '' }) === JSON.stringify({ ...measured, origin: '' });
  if (same) return previous;
  if (previous.brainVersion === measured.brainVersion) {
    throw new Error(`the race or a circuit changed but BRAIN_VERSION is still '${measured.brainVersion}': change it in src/core/version.ts, then record again`);
  }
  return measured;
}
