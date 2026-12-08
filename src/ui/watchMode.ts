/**
 * Watching a saved driver: it races alone on the page's circuit, again and again, while the
 * training waits. No DOM here, so the tests run it under Node; main.ts shows it.
 */
import type { SimConfig } from '../core/config';
import { Episode } from '../core/simulation';
import type { Track } from '../core/track';

/** How long a finished race stays on screen before the driver starts again from the line, ms. */
export const WATCH_RESTART_MS = 3000;

/**
 * The most steps a frame gives the watched driver. A car alone at the top speed of the training
 * would drive both laps in three frames: at 16 per frame the race can still be followed.
 */
export const WATCH_MAX_STEPS = 16;

export class WatchRun {
  /** The race on screen; a new one, from the line, after every finish and on every new circuit. */
  episode: Episode;
  /** When the race on screen ended, in the clock `advance` is given; null while it runs. */
  private endedAt: number | null = null;

  /** `label` is the driver's name as it was when the watching began. */
  constructor(
    private readonly genome: Float32Array,
    readonly label: string,
    track: Track,
    private readonly cfg: SimConfig,
  ) {
    this.episode = this.race(track);
  }

  /** A new race at once on `track`, the page's new circuit: watching is always on the circuit on screen. */
  setTrack(track: Track): void {
    this.episode = this.race(track);
    this.endedAt = null;
  }

  /**
   * Drives up to `steps` control steps and returns how many it drove. A race that has ended stays
   * as it ended for WATCH_RESTART_MS of `now`, a clock in milliseconds; then a new race starts.
   */
  advance(steps: number, now: number): number {
    if (this.endedAt !== null) {
      if (now - this.endedAt < WATCH_RESTART_MS) return 0;
      this.episode = this.race(this.episode.track);
      this.endedAt = null;
    }
    const episode = this.episode;
    let taken = 0;
    while (taken < steps && !episode.done) {
      episode.step();
      taken++;
    }
    if (episode.done) this.endedAt = now;
    return taken;
  }

  /** The driver alone, as car 0, the way its times were checked: cars never touch, so it drives the same race. */
  private race(track: Track): Episode {
    return new Episode(track, [this.genome], this.cfg);
  }
}
