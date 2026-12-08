/**
 * Checked times: a driver races alone on each of the real circuits, from a standstill, and the lap
 * that counts is its last one, a flying lap. Pure (no Node, no DOM), so the page that keeps drivers
 * and a server that ranks them time a driver alike, to the bit.
 */
import type { SimConfig } from './config';
import { Episode } from './simulation';
import { circuits, trackById } from './tracks';

/** How one driver did on one circuit. */
export interface CircuitResult {
  trackId: string;
  /** Whether it drove every lap without leaving the track, spinning, stopping or running out of time. */
  completed: boolean;
  /** Its last lap, s, bit for bit as the race measured it; null unless completed. */
  lapTime: number | null;
  /** How far it got along the race, m; a car that drove backwards from the line got nowhere. */
  distance: number;
}

/**
 * One driver's race on one circuit, run a few steps at a time, so the page can spread it over its
 * frames. The car races alone, as car 0, the way the golden script races it: cars never touch, so
 * the time depends only on the genome, the circuit and the config.
 */
export class CircuitCheck {
  private readonly episode: Episode;
  private result: CircuitResult | null = null;

  constructor(genome: Float32Array, cfg: SimConfig, readonly trackId: string) {
    this.episode = new Episode(trackById(trackId), [genome], cfg);
  }

  /**
   * Drives up to `maxSteps` more control steps. Returns the result once the race is over, the same
   * object on every later call, and null until then.
   */
  advance(maxSteps: number): CircuitResult | null {
    const episode = this.episode;
    for (let i = 0; i < maxSteps && !episode.done; i++) episode.step();
    if (episode.done && !this.result) {
      const car = episode.cars[0];
      const completed = car.status === 'finished';
      // A car finishes on the step that ends its last lap, so lastLap is that lap. From a standing
      // start lap 1 includes getting off the line; every later lap begins at speed.
      this.result = {
        trackId: this.trackId,
        completed,
        lapTime: completed ? car.lastLap : null,
        distance: Math.max(0, car.progress),
      };
    }
    return this.result;
  }
}

/** One driver's race on one circuit, start to finish. Every race ends: at worst the time runs out. */
export function evaluateCircuit(genome: Float32Array, cfg: SimConfig, trackId: string): CircuitResult {
  return new CircuitCheck(genome, cfg, trackId).advance(Infinity)!;
}

/** The circuits a driver is checked on: the real ones, in the order the menus list them. */
export const CHECK_TRACK_IDS: readonly string[] = circuits.map((circuit) => circuit.id);

/** One driver's result on each circuit, in the order given. */
export function evaluatePilot(genome: Float32Array, cfg: SimConfig, trackIds: readonly string[] = CHECK_TRACK_IDS): CircuitResult[] {
  return trackIds.map((trackId) => evaluateCircuit(genome, cfg, trackId));
}

/** Each real circuit's pole reference lap, s, by id. */
export function poleTimes(): Record<string, number> {
  return Object.fromEntries(circuits.map((circuit) => [circuit.id, circuit.poleReference]));
}

/** A driver over every circuit: how many it completed, and how far off pole it was on those. */
export interface Overall {
  completed: number;
  /** Mean of lapTime / pole − 1 over the completed circuits; null when there are none. */
  meanGap: number | null;
}

/**
 * Laps are compared with each circuit's pole rather than added up, so a slow circuit weighs no more
 * than a quick one.
 */
export function overallOf(results: readonly CircuitResult[], poles: Record<string, number>): Overall {
  let completed = 0;
  let gaps = 0;
  for (const result of results) {
    // A result read back from storage could say completed without a time: it has nothing to compare.
    if (!result.completed || result.lapTime === null) continue;
    completed++;
    gaps += result.lapTime / poles[result.trackId] - 1;
  }
  return { completed, meanGap: completed > 0 ? gaps / completed : null };
}

/**
 * Order of the overall ranking, for Array.prototype.sort: more circuits completed first, then the
 * smaller gap to pole, and a driver with no gap at all last.
 */
export function compareOverall(a: Overall, b: Overall): number {
  if (a.completed !== b.completed) return b.completed - a.completed;
  if (a.meanGap === b.meanGap) return 0;
  if (a.meanGap === null) return 1;
  if (b.meanGap === null) return -1;
  return a.meanGap < b.meanGap ? -1 : 1;
}
