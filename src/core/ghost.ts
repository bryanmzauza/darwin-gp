import type { SimConfig } from './config';
import { Episode, type EpisodeOptions } from './simulation';
import type { Track } from './track';

/**
 * One lap of one car, sampled every control step from the moment it crossed the line to the moment
 * it crossed it again, both included, so it can be replayed as a ghost next to a live race.
 */
export interface GhostLap {
  /** The lap time, s, bit for bit as the race measured it. */
  lapTime: number;
  /** Time between samples, s: the control step. */
  dt: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  heading: Float32Array;
  pitch: Float32Array;
  roll: Float32Array;
  steer: Float32Array;
  vx: Float32Array;
}

/** Where the ghost is at one moment, as the views draw a car. */
export interface GhostPose {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  steer: number;
  vx: number;
}

/** The fields a ghost keeps, listed once so that recording and replay cannot disagree. */
const CHANNELS = ['x', 'y', 'z', 'heading', 'pitch', 'roll', 'steer', 'vx'] as const;
type Channel = (typeof CHANNELS)[number];

/**
 * Drives `genome` alone through the race it ran in and records the first lap that took `lapTime`,
 * or null if the car leaves the track or the race ends before driving it. Cars in a race never
 * touch each other, so alone, with the same options, the car drives every lap exactly as it did
 * among the others, and the lap is found by its time compared bit for bit.
 */
export function recordLap(track: Track, genome: Float32Array, cfg: SimConfig, lapTime: number, options?: EpisodeOptions): GhostLap | null {
  const episode = new Episode(track, [genome], cfg, options);
  const car = episode.cars[0];
  // Plain arrays, because how many steps a lap takes is only known once the car crosses the line.
  const samples = {} as Record<Channel, number[]>;
  for (const key of CHANNELS) samples[key] = [car[key]];
  let laps = car.laps;
  while (!episode.done) {
    episode.step();
    for (const key of CHANNELS) samples[key].push(car[key]);
    if (car.laps === laps) continue;
    laps = car.laps;
    if (Object.is(car.lastLap, lapTime)) {
      const take = (key: Channel) => Float32Array.from(samples[key]);
      return {
        lapTime: car.lastLap,
        dt: cfg.dt,
        x: take('x'),
        y: take('y'),
        z: take('z'),
        heading: take('heading'),
        pitch: take('pitch'),
        roll: take('roll'),
        steer: take('steer'),
        vx: take('vx'),
      };
    }
    // Not this lap: the next one starts from the pose this one ended on, and only one lap is kept.
    for (const key of CHANNELS) samples[key].splice(0, samples[key].length - 1);
  }
  return null;
}

/**
 * Writes into `out` the ghost's pose `t` seconds into its lap, interpolated between the two samples
 * around it, and returns true; returns false, leaving `out` alone, before the lap starts, after it
 * ends, or for a NaN time. The heading is interpolated as it is: the simulator never wraps it, so
 * two samples in a row never sit a full turn apart.
 */
export function ghostPose(ghost: GhostLap, t: number, out: GhostPose): boolean {
  const last = ghost.x.length - 1;
  // Written this way round so that a NaN time fails too.
  if (!(t >= 0 && t <= last * ghost.dt)) return false;
  const position = t / ghost.dt;
  // At the very end, t / dt may round to a hair past the last sample.
  const i = Math.min(Math.floor(position), last);
  const j = i < last ? i + 1 : last;
  const w = position - i;
  for (const key of CHANNELS) {
    const values = ghost[key];
    out[key] = values[i] + (values[j] - values[i]) * w;
  }
  return true;
}
