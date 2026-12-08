import { algorithmInfo, type AlgorithmId, type Optimizer } from '../evolution';
import { ranking } from '../evolution/optimizer';
import type { SimConfig } from './config';
import { genomeSize } from './network';
import { createRng, type Rng } from './rng';
import { Episode, netShape } from './simulation';
import type { Track } from './track';

export interface GenerationRecord {
  generation: number;
  algorithm: AlgorithmId;
  /** Best and mean score among the cars raced this generation. */
  best: number;
  mean: number;
  /** Best score since training (re)started on this track. */
  champion: number;
  /** Laps covered by this generation's best car (fractional). */
  bestLaps: number;
  /** Fastest single lap this generation, if any car completed one. */
  bestLapTime: number | null;
  /** True when some car completed the target number of laps. */
  finished: boolean;
}

export interface Champion {
  genome: Float32Array;
  fitness: number;
  generation: number;
}

export interface TrainerOptions {
  track: Track;
  algorithm: AlgorithmId;
  popSize: number;
  seed: number;
  cfg: SimConfig;
}

/**
 * Glue between an optimiser and the race: ask for genomes, race them, tell the scores, repeat.
 * The UI calls step() a few times per frame; the benchmark calls runGeneration() in a loop.
 */
export class Trainer {
  track: Track;
  algorithm: AlgorithmId;
  popSize: number;
  readonly cfg: SimConfig;
  readonly seed: number;

  generation = 1;
  episode!: Episode;
  history: GenerationRecord[] = [];
  champion: Champion | null = null;
  bestLapTime: number | null = null;

  private rng: Rng;
  private optimizer!: Optimizer;
  /**
   * Last raced population, best first; handed to the next optimiser on a swap. Before the first
   * generation ends, the drivers the training started from, if any.
   */
  private lastRanked: Float32Array[] = [];

  constructor(options: TrainerOptions) {
    this.track = options.track;
    this.algorithm = options.algorithm;
    this.popSize = options.popSize;
    this.cfg = options.cfg;
    this.seed = options.seed;
    this.rng = createRng(options.seed);
    this.createOptimizer([]);
    this.startEpisode();
  }

  /** One physics step. Returns the generation's record when it has just ended. */
  step(): GenerationRecord | null {
    this.episode.step();
    return this.episode.done ? this.finishGeneration() : null;
  }

  /** Runs the current generation to its end without rendering. */
  runGeneration(): GenerationRecord {
    this.episode.runToEnd();
    return this.finishGeneration();
  }

  /** Swaps the learning algorithm, keeping what the cars have learned so far. */
  setAlgorithm(algorithm: AlgorithmId): void {
    if (algorithm === this.algorithm) return;
    this.algorithm = algorithm;
    this.createOptimizer(this.inheritance());
    this.startEpisode();
  }

  /** Moves training to another circuit. Old scores no longer apply, the brains do. */
  setTrack(track: Track): void {
    const seeds = this.inheritance();
    this.track = track;
    this.champion = null;
    this.bestLapTime = null;
    this.createOptimizer(seeds);
    this.startEpisode();
  }

  /** Forgets everything and starts again from random drivers. */
  reset(popSize = this.popSize): void {
    this.popSize = popSize;
    this.restartFrom([]);
  }

  /**
   * Forgets everything, as reset() does, but starts again from the given drivers, best first: they
   * race in generation 1 and the algorithm builds on them. The random numbers start over from the
   * seed too, so the same drivers and seed always train the same way. Until generation 1 ends they
   * are also what a circuit or algorithm change hands on, so such a change does not lose them.
   */
  restartFrom(genomes: Float32Array[]): void {
    this.rng = createRng(this.seed);
    this.generation = 1;
    this.history = [];
    this.champion = null;
    this.bestLapTime = null;
    this.lastRanked = genomes.slice();
    this.createOptimizer(genomes);
    this.startEpisode();
  }

  private inheritance(): Float32Array[] {
    const seeds = this.champion ? [this.champion.genome] : [];
    for (const genome of this.lastRanked) if (genome !== seeds[0]) seeds.push(genome);
    return seeds;
  }

  private createOptimizer(seeds: Float32Array[]): void {
    this.optimizer = algorithmInfo(this.algorithm).create({
      dim: genomeSize(netShape(this.cfg)),
      popSize: this.popSize,
      rng: this.rng,
      seeds,
    });
  }

  private startEpisode(): void {
    this.episode = new Episode(this.track, this.optimizer.ask(), this.cfg);
  }

  private finishGeneration(): GenerationRecord {
    const { episode } = this;
    const fitness = episode.scores().map((s) => s.total);
    const order = ranking(fitness);
    const bestCar = episode.cars[order[0]];
    this.lastRanked = order.map((i) => episode.cars[i].genome);

    if (!this.champion || fitness[order[0]] > this.champion.fitness) {
      this.champion = { genome: bestCar.genome, fitness: fitness[order[0]], generation: this.generation };
    }
    let lap = Infinity;
    for (const car of episode.cars) lap = Math.min(lap, car.bestLap);
    if (lap < Infinity && (this.bestLapTime === null || lap < this.bestLapTime)) this.bestLapTime = lap;

    const record: GenerationRecord = {
      generation: this.generation,
      algorithm: this.algorithm,
      best: fitness[order[0]],
      mean: fitness.reduce((a, b) => a + b, 0) / fitness.length,
      champion: this.champion.fitness,
      bestLaps: Math.max(0, bestCar.progress) / this.track.length,
      bestLapTime: lap < Infinity ? lap : null,
      finished: episode.cars.some((car) => car.status === 'finished'),
    };
    this.history.push(record);

    this.optimizer.tell(fitness);
    this.generation++;
    this.startEpisode();
    return record;
  }
}
