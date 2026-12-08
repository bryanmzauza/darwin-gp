import { isOut, type Car } from '../core/simulation';

/** The positions where one generation's cars left the race, as x, y pairs. */
interface Layer {
  generation: number;
  points: Float64Array;
}

/**
 * Where cars crashed, spun or stalled in the last few generations, for the maps to show as fading
 * dots: the corners the population still has not learned stand out. Bounded on both axes, so a
 * long session at full speed holds the same handful of points as a short one.
 */
export class CrashMarks {
  /** How many finished generations stay on the maps, fading from the newest to the oldest. */
  static readonly GENERATIONS = 6;
  /** The largest population the page offers; a cap all the same, so drawing costs never depend on the caller. */
  static readonly PER_GENERATION = 120;

  /** Oldest generation first, so the newest marks are drawn on top. */
  private readonly layers: Layer[] = [];

  /**
   * Records the cars of a generation that has just ended, in the order of the cars. Generations
   * come in increasing order, since the old ones are dropped by their number: when the count
   * starts over, the marks are cleared first (the page does it in `restart()`).
   */
  add(generation: number, cars: readonly Car[]): void {
    const points: number[] = [];
    for (const car of cars) {
      if (points.length >= 2 * CrashMarks.PER_GENERATION) break;
      // A car that ran out of time or finished never left the track.
      if (isOut(car)) points.push(car.x, car.y);
    }
    this.layers.push({ generation, points: Float64Array.from(points) });
    // Marks too old to be drawn are forgotten here rather than in forEach, so the memory stays
    // bounded even while nothing draws them (a hidden minimap, the aerial camera).
    while (this.layers.length > 0 && generation - this.layers[0].generation >= CrashMarks.GENERATIONS) this.layers.shift();
  }

  clear(): void {
    this.layers.length = 0;
  }

  /**
   * Calls `draw` for every mark still shown while generation `current` races. A mark's age counts
   * the generations finished since its own: the one just ended is age 0, fully opaque.
   */
  forEach(current: number, draw: (x: number, y: number, alpha: number) => void): void {
    for (const { generation, points } of this.layers) {
      const age = current - 1 - generation;
      if (age < 0 || age >= CrashMarks.GENERATIONS) continue;
      // Same as 1 − age / 6, written so the oldest step lands exactly on 1/6.
      const alpha = (CrashMarks.GENERATIONS - age) / CrashMarks.GENERATIONS;
      for (let i = 0; i < points.length; i += 2) draw(points[i], points[i + 1], alpha);
    }
  }

  get size(): number {
    let total = 0;
    for (const layer of this.layers) total += layer.points.length / 2;
    return total;
  }
}
