import type { SimConfig } from '../core/config';
import { recordLap, type GhostLap, type GhostPose } from '../core/ghost';
import type { Car, EpisodeOptions } from '../core/simulation';
import type { Track } from '../core/track';

/** Drives a lap again and records it, or returns null when the lap cannot be found. */
export type Recorder = (track: Track, genome: Float32Array, cfg: SimConfig, lapTime: number, options: EpisodeOptions) => GhostLap | null;

/** The ghost where it stands this frame, with the id of the car that set the lap, for its livery. */
export interface ShownGhost {
  pose: GhostPose;
  carId: number;
}

/** What a race that has just ended tells the keeper: its circuit, its options and each car's best lap. */
export interface FinishedRace {
  readonly track: Track;
  readonly options: Readonly<EpisodeOptions>;
  readonly cars: ReadonlyArray<Pick<Car, 'id' | 'genome' | 'bestLap'>>;
}

/** A record lap waiting to be recorded. */
interface Offer {
  track: Track;
  genome: Float32Array;
  lapTime: number;
  options: EpisodeOptions;
}

/**
 * The ghost car: the fastest lap so far, recorded on the circuit it was set on. Recording drives
 * the car again from the start up to that lap, tens of milliseconds of work, so it happens at most
 * once every `INTERVAL_MS`, and only for the latest record offered: at full speed a burst of new
 * records costs one recording, not one each.
 */
export class GhostKeeper {
  static readonly INTERVAL_MS = 2000;

  private pending: Offer | null = null;
  private ghost: { readonly trackId: string; readonly lap: GhostLap; readonly carId: number } | null = null;
  private lastRecording = -Infinity;

  constructor(private readonly record: Recorder = recordLap) {}

  /**
   * Offers a new record lap, replacing any offer not recorded yet. The genome is copied: the
   * optimiser may reuse its vectors for the next generation before the lap is recorded. The car
   * that set the lap is `options.carIdOffset`, the id it raced under.
   */
  offer(track: Track, genome: Float32Array, lapTime: number, options: EpisodeOptions): void {
    this.pending = { track, genome: genome.slice(), lapTime, options: { ...options } };
  }

  /**
   * Offers the lap of `race` that has just beaten the record, if it set one. `lapTime` is the
   * race's fastest lap, null when no car completed one; `previous` is the record before the race,
   * null before any lap. The lap belongs to the car whose best lap it is, bit for bit: raced alone
   * under its own id, with the race's options, that car drives every lap exactly as it did among
   * the others, in its own livery.
   */
  offerRecord(race: FinishedRace, lapTime: number | null, previous: number | null): void {
    if (lapTime === null || (previous !== null && lapTime >= previous)) return;
    const car = race.cars.find((candidate) => Object.is(candidate.bestLap, lapTime));
    if (car) this.offer(race.track, car.genome, car.bestLap, { ...race.options, carIdOffset: car.id });
  }

  /** Records the pending offer if the last recording is `INTERVAL_MS` old; true when a new ghost was made. */
  update(now: number, cfg: SimConfig): boolean {
    const offer = this.pending;
    if (!offer || now - this.lastRecording < GhostKeeper.INTERVAL_MS) return false;
    // Taken before recording, so a recording that fails is never tried again frame after frame.
    this.pending = null;
    this.lastRecording = now;
    const lap = this.record(offer.track, offer.genome, cfg, offer.lapTime, offer.options);
    // A lap that cannot be found again leaves the previous ghost, still a real lap of this circuit.
    if (!lap) return false;
    this.ghost = { trackId: offer.track.id, lap, carId: offer.options.carIdOffset ?? 0 };
    return true;
  }

  /** The ghost to show on circuit `trackId`, with the id of the car that set the lap; null if there is none. */
  current(trackId: string): { lap: GhostLap; carId: number } | null {
    // Asked every frame: the stored record is handed out as it is, nothing is allocated.
    const ghost = this.ghost;
    return ghost && ghost.trackId === trackId ? ghost : null;
  }

  /** Forgets the ghost and any offer not recorded yet. The pace of recordings is kept. */
  clear(): void {
    this.pending = null;
    this.ghost = null;
  }
}
