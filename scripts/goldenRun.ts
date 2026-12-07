/**
 * The golden race: one stored driver, alone on one circuit, and everything measured about it.
 * Pure (no Node, no DOM), so the test, the `golden` script and a browser page all run the same code.
 *
 * What it pins is the simulator, not the driver: tests/golden.test.ts runs the race again and wants
 * every step of it, and every built circuit, to come out with the very same bits, and
 * tests/golden-reference.test.ts wants the same of the reference driver's laps. See
 * src/core/version.ts for what to do when they do not.
 */
import { defaultConfig } from '../src/core/config';
import { referenceDrive } from '../src/core/referenceDriver';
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

/** A NaN's bits may differ from one engine to another, so every NaN is hashed as this one value. */
const NAN_STAND_IN = -2;

/**
 * `hash` carried on over every number reachable from `value`: plain objects by sorted key, arrays
 * and typed arrays in order, null as −1, booleans as 0 or 1; strings are skipped.
 */
function hashAll(hash: number, value: unknown): number {
  if (value === null) return fnv1a(hash, -1);
  if (typeof value === 'number') return fnv1a(hash, value === value ? value : NAN_STAND_IN);
  if (typeof value === 'boolean') return fnv1a(hash, value ? 1 : 0);
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    const list = value as ArrayLike<unknown>;
    for (let i = 0; i < list.length; i++) hash = hashAll(hash, list[i]);
    return hash;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record).sort()) hash = hashAll(hash, record[key]);
  }
  return hash;
}

/**
 * The reference driver's three laps on a circuit, hashed down to every bit of how they end, the car
 * included. The golden driver never reaches top gear or hot tyres on its one circuit; this one
 * drives all twelve near the limit. Sorted keys take in a field added later on their own, as they
 * should: more car state is a change in the physics.
 */
export function referenceHash(trackId: string): string {
  return hex(hashAll(FNV_OFFSET, referenceDrive(trackById(trackId), defaultConfig, 3)));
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
  /** referenceHash of every circuit, by id. */
  reference: Record<string, string>;
  /** The driver, as genomeFromBase64 reads it. */
  genome: string;
}

/** Runs the golden race today. Only a driver that finishes it pins the whole race. */
export function measureFixture(genome: string, trackId: string, origin: string): GoldenFixture {
  const run = goldenRun(genomeFromBase64(genome), trackId);
  if (run.status !== 'finished') {
    throw new Error(`the golden driver must finish the race: ${run.status} after ${run.steps} steps; record one that finishes both laps alone with npm run golden -- --write --genome <file>`);
  }
  const tracks = Object.fromEntries(GOLDEN_TRACKS.map((id) => [id, trackHash(trackById(id))]));
  const reference = Object.fromEntries(circuits.map((circuit) => [circuit.id, referenceHash(circuit.id)]));
  return { brainVersion: BRAIN_VERSION, trackId, origin, steps: run.steps, distance: run.distance, laps: run.laps, hash: run.hash, tracks, reference, genome };
}

/** Whether two fixtures record the same race: everything but the description counts. */
export function sameFixture(a: GoldenFixture, b: GoldenFixture): boolean {
  return JSON.stringify({ ...a, origin: '' }) === JSON.stringify({ ...b, origin: '' });
}

/** What `--write` may store: a changed race, circuit or reference lap only together with a new BRAIN_VERSION. */
export function nextFixture(previous: GoldenFixture | null, measured: GoldenFixture): GoldenFixture {
  if (!previous) return measured;
  // Only the description may differ without a new version, and even then the stored one is kept:
  // everything else is the race.
  if (sameFixture(previous, measured)) return previous;
  if (previous.brainVersion === measured.brainVersion) {
    throw new Error(`the race, a circuit or the reference laps changed but BRAIN_VERSION is still '${measured.brainVersion}': change it in src/core/version.ts, then record again`);
  }
  return measured;
}
