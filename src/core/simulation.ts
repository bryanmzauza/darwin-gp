import { defaultConfig, type SimConfig } from './config';
import { forward, type NetShape } from './network';
import { createRng, type Rng } from './rng';
import { project, sampleRoad, type Projection, type RoadSample, type Track } from './track';
import { createVehicle, stepVehicle, tyreCondition, type VehicleState } from './vehicle';

export type CarStatus = 'running' | 'crashed' | 'spun' | 'stalled' | 'finished' | 'timeout';

/**
 * What the network reads besides the distance rays, in order: where the car sits across the road
 * and the angle it makes with it (only with `positionSensors`), speed, sideways drift, yaw rate,
 * longitudinal and lateral acceleration, steering position, how tight the road gets in each
 * stretch of the track map, slope and banking ahead, grip left in the front and rear tyres, DRS.
 */
export function inputCount(cfg: SimConfig): number {
  return cfg.rayAngles.length + (cfg.positionSensors ? 2 : 0) + 6 + (cfg.mapAhead.length - 1) + 2 + 3 + memoryCells(cfg);
}

/** With memory cells, the network has this many extra outputs that come back as its last inputs. */
export function memoryCells(cfg: SimConfig): number {
  return cfg.memory === 'cells' ? 2 : 0;
}

/** Short pt-BR names of the network's inputs, for the interface. */
export function inputLabels(cfg: SimConfig): string[] {
  const rays = cfg.rayAngles.map((angle) => {
    const degrees = Math.round((angle * 180) / Math.PI);
    return degrees === 0 ? 'frente' : `${degrees < 0 ? 'esq.' : 'dir.'} ${Math.abs(degrees)}°`;
  });
  const map = cfg.mapAhead.slice(1).map((distance) => `curva até ${distance} m`);
  return [
    ...rays,
    ...(cfg.positionSensors ? ['posição lateral', 'ângulo c/ pista'] : []),
    'velocidade', 'deriva', 'guinada', 'acel. long.', 'acel. lateral', 'volante',
    ...map,
    'rampa adiante', 'incl. lateral', 'pneus diant.', 'pneus tras.', 'DRS',
    ...memoryLabels(cfg),
  ];
}

function memoryLabels(cfg: SimConfig): string[] {
  return Array.from({ length: memoryCells(cfg) }, (_, m) => `memória ${m + 1}`);
}

export function outputLabels(cfg: SimConfig): string[] {
  return ['volante', cfg.controls === 'pedals' ? 'pedal' : 'vel. alvo', ...memoryLabels(cfg)];
}

export const INPUT_LABELS: string[] = inputLabels(defaultConfig);
export const OUTPUT_LABELS: string[] = outputLabels(defaultConfig);

export interface Car extends VehicleState {
  id: number;
  genome: Float32Array;
  /** Height of the road surface under the car, and the surface tilt (for rendering). */
  z: number;
  pitch: number;
  roll: number;
  /** Total speed, m/s. */
  speed: number;
  /** Speed the network asked for (m/s), NaN when it drives the pedals itself… */
  targetSpeed: number;
  /** …and the pedal (−1 full brake … +1 full throttle). */
  pedal: number;
  status: CarStatus;
  /** Metres travelled along the lap since the start (can go negative when driving backwards). */
  progress: number;
  s: number;
  index: number;
  seg: number;
  u: number;
  lateral: number;
  /** Time alive, or the moment the car stopped. */
  time: number;
  laps: number;
  lapStart: number;
  lastLap: number;
  bestLap: number;
  stallClock: number;
  stallReference: number;
  /**
   * Network activations, kept for the UI. With memory they are also the network's state, which
   * every race starts at zero: `hidden` for the recurrent network, `outputs` for memory cells.
   */
  inputs: Float32Array;
  hidden: Float32Array;
  outputs: Float32Array;
}

export interface Score {
  /** Points for distance covered. */
  progress: number;
  /** Points for average speed, earned per completed lap. */
  pace: number;
  /** Points lost for dropping out: leaving the track, spinning or stopping. */
  penalty: number;
  total: number;
}

export function netShape(cfg: SimConfig): NetShape {
  return { inputs: inputCount(cfg), hidden: cfg.hidden, outputs: 2 + memoryCells(cfg), recurrent: cfg.memory === 'elman' };
}

/** A car is out of the race once it left the track, spun or stopped. */
export function isOut(car: Car): boolean {
  return car.status === 'crashed' || car.status === 'spun' || car.status === 'stalled';
}

export function scoreCar(car: Car, track: Track, cfg: SimConfig): Score {
  const laps = Math.max(0, Math.min(car.progress / track.length, cfg.targetLaps));
  const averageSpeed = car.time > 0 ? Math.max(0, car.progress) / car.time : 0;
  const progress = laps * cfg.pointsPerLap;
  // Pace only counts for completed laps. Otherwise the quickest way to score is to floor it and
  // crash in the first corner, and the cars never discover the brake pedal.
  const pace = Math.floor(laps) * cfg.pacePoints * Math.min(averageSpeed / cfg.paceReferenceSpeed, 2);
  // Every way of dropping out costs the same, so parking on the grid never beats trying.
  const penalty = isOut(car) ? cfg.crashPenalty : 0;
  return { progress, pace, penalty, total: progress + pace - penalty };
}

const clamp = (value: number, limit: number) => (value > limit ? limit : value < -limit ? -limit : value);

/**
 * The track map as the network reads it: for each stretch ahead of every sample, the curvature of
 * its tightest point, signed (positive turns right) and compressed as √(|κ| · 15 m), so a hairpin
 * reads about 1 and a fast sweeper a fraction of that.
 */
function trackMap(track: Track, mapAhead: number[]): Float32Array[] {
  const { n, curvature, spacing } = track;
  const map: Float32Array[] = [];
  for (let w = 0; w + 1 < mapAhead.length; w++) {
    const from = Math.round(mapAhead[w] / spacing);
    const to = Math.round(mapAhead[w + 1] / spacing);
    const reading = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let tightest = 0;
      for (let k = from; k <= to; k++) {
        const c = curvature[(i + k) % n];
        if (Math.abs(c) > Math.abs(tightest)) tightest = c;
      }
      reading[i] = Math.sign(tightest) * Math.sqrt(Math.abs(tightest) * 15);
    }
    map.push(reading);
  }
  return map;
}

export interface EpisodeOptions {
  /** Seed of the training noise; without it the race is clean, whatever `cfg.noise` says. */
  noiseSeed?: number;
  /** Car `i` gets the id `carIdOffset + i`, which picks its livery and its stream of noise. */
  carIdOffset?: number;
}

/**
 * Seed of one car's noise stream, from the race's noise seed and the car's id. Integer mixing
 * only, so it gives the same seed on every engine, and a car draws the same noise whoever else
 * is in the race.
 */
export function carNoiseSeed(noiseSeed: number, carId: number): number {
  return mix32(mix32(noiseSeed) ^ Math.imul(carId, 0x9e3779b9));
}

/** MurmurHash3's finaliser: a bijection on 32 bits where each input bit flips about half the output. */
function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * One generation's race: every genome drives its own car from the start line until it leaves
 * the track, spins, stalls, runs out of time, or the leader completes the target number of laps.
 * Cars do not collide with each other, so a car's race depends only on its genome and the track,
 * and with training noise on its id and the race's noise seed.
 */
export class Episode {
  readonly cars: Car[];
  readonly shape: NetShape;
  readonly timeLimit: number;
  time = 0;
  done = false;
  running: number;

  /** Each car's own stream of training noise, in the order of `cars`; null in a clean race. */
  private readonly noise: Rng[] | null;
  private readonly rayWindow: Int32Array;
  private readonly aheadSamples: number;
  private readonly rayCos: Float64Array;
  private readonly raySin: Float64Array;
  /** Scratch for the ray fan: each ray's direction and search range, and the walls around the car. */
  private readonly rayX: Float64Array;
  private readonly rayY: Float64Array;
  private readonly rayFrom: Int32Array;
  private readonly rayTo: Int32Array;
  private readonly wallLX: Float64Array;
  private readonly wallLY: Float64Array;
  private readonly wallRX: Float64Array;
  private readonly wallRY: Float64Array;
  private readonly centreSq: Float64Array;
  private readonly map: Float32Array[];
  private readonly cosSpin: number;
  private readonly scratch: Projection = { index: 0, seg: 0, u: 0, s: 0, lateral: 0 };
  private readonly road: RoadSample = { tx: 1, ty: 0, z: 0, grade: 0, bank: 0, vcurv: 0 };

  constructor(
    readonly track: Track,
    genomes: Float32Array[],
    readonly cfg: SimConfig,
    /** What the race was made with, so that any car's race can be run again exactly. */
    readonly options: Readonly<EpisodeOptions> = {},
  ) {
    this.shape = netShape(cfg);
    // Each ray only searches the samples its own range can reach.
    this.rayWindow = Int32Array.from(cfg.rayRanges, (range) => Math.ceil(range / track.spacing) + 2);
    this.aheadSamples = Math.round(cfg.lookAhead / track.spacing);
    this.rayCos = Float64Array.from(cfg.rayAngles, Math.cos);
    this.raySin = Float64Array.from(cfg.rayAngles, Math.sin);
    const nRays = cfg.rayAngles.length;
    this.rayX = new Float64Array(nRays);
    this.rayY = new Float64Array(nRays);
    this.rayFrom = new Int32Array(nRays);
    this.rayTo = new Int32Array(nRays);
    const span = 2 * Math.max(...this.rayWindow) + 2;
    this.wallLX = new Float64Array(span);
    this.wallLY = new Float64Array(span);
    this.wallRX = new Float64Array(span);
    this.wallRY = new Float64Array(span);
    this.centreSq = new Float64Array(span);
    this.map = trackMap(track, cfg.mapAhead);
    this.cosSpin = Math.cos(cfg.spinAngle);
    this.timeLimit = (cfg.targetLaps * track.length) / cfg.minAverageSpeed;
    this.running = genomes.length;

    const firstId = options.carIdOffset ?? 0;
    const { noiseSeed } = options;
    this.noise =
      cfg.noise > 0 && noiseSeed !== undefined ? genomes.map((_, i) => createRng(carNoiseSeed(noiseSeed, firstId + i))) : null;

    sampleRoad(track, 0, 0, 0, this.road);
    const heading = Math.atan2(track.ty[0], track.tx[0]);
    this.cars = genomes.map((genome, i) => {
      const car = Object.assign(createVehicle(cfg.car, track.cx[0], track.cy[0], heading), {
        id: firstId + i,
        genome,
        z: this.road.z,
        pitch: this.road.grade,
        roll: this.road.bank,
        speed: 0,
        targetSpeed: 0,
        pedal: 0,
        status: 'running' as CarStatus,
        progress: 0,
        s: 0,
        index: 0,
        seg: 0,
        u: 0,
        lateral: 0,
        time: 0,
        laps: 0,
        lapStart: 0,
        lastLap: 0,
        bestLap: Infinity,
        stallClock: 0,
        stallReference: 0,
        inputs: new Float32Array(this.shape.inputs),
        hidden: new Float32Array(this.shape.hidden),
        outputs: new Float32Array(this.shape.outputs),
      });
      if (this.noise) this.jitterStart(car, this.noise[i]);
      return car;
    });
  }

  /**
   * Training noise on the grid: the car starts up to half a metre to either side, along the
   * road's normal at the line, and up to a degree off the road's direction. Its place on the lap
   * and the surface under it are measured where it now stands.
   */
  private jitterStart(car: Car, rng: Rng): void {
    const { track } = this;
    const offset = rng.next() - 0.5; // m, positive to the left
    const turn = (2 * rng.next() - 1) * (Math.PI / 180);
    car.x = track.cx[0] + track.ty[0] * offset;
    car.y = track.cy[0] - track.tx[0] * offset;
    car.heading += turn;
    project(track, car.x, car.y, 0, car);
    const road: RoadSample = { tx: 1, ty: 0, z: 0, grade: 0, bank: 0, vcurv: 0 };
    sampleRoad(track, car.seg, car.u, car.lateral, road);
    car.z = road.z;
    car.pitch = road.grade;
    car.roll = road.bank;
  }

  /** Advances the race by one control step (several physics sub-steps). */
  step(): void {
    if (this.done) return;
    const { cfg, track, road, map } = this;
    const dt = cfg.dt;
    const h = dt / cfg.substeps;
    const nRays = cfg.rayAngles.length;
    const nMap = map.length;
    const limit = track.halfWidth - cfg.carWidth / 2;
    const target = cfg.targetLaps * track.length;
    const noise = this.noise;
    let finished = false;

    for (let c = 0; c < this.cars.length; c++) {
      const car = this.cars[c];
      if (car.status !== 'running') continue;
      const inputs = car.inputs;

      // Sense: distance to the walls along each ray (in a noisy training race, each reading scaled
      // by its own random factor near 1)…
      this.castRays(car);
      if (noise) {
        const rng = noise[c];
        for (let r = 0; r < nRays; r++) {
          const reading = inputs[r] * (1 + cfg.noise * rng.normal());
          inputs[r] = reading < 0 ? 0 : reading > 1 ? 1 : reading;
        }
      }
      let k = nRays;
      // …where the car sits across the road (−1 at the left edge, +1 at the right) and the sine of
      // the angle between its heading and the road (positive pointing right). The rays only give
      // these indirectly, and in a corner, where the walls curve away, not at all…
      if (cfg.positionSensors) {
        inputs[k++] = -car.lateral / track.halfWidth;
        inputs[k++] = this.headingToRoad(car);
      }
      // …what the driver feels through the seat and the wheel, which an inertial unit measures too
      // (`ax` and `ay` are its accelerometer: tyres and air, without gravity)…
      inputs[k++] = car.vx / cfg.speedScale;
      inputs[k++] = clamp(car.vy / 5, 1.5);
      inputs[k++] = clamp(car.yawRate / 1.5, 1.5);
      inputs[k++] = clamp(car.ax / 30, 2);
      inputs[k++] = clamp(car.ay / 30, 2);
      inputs[k++] = car.steer;
      // …what the track map says is coming (GPS plus the driver's memory of the circuit)…
      for (let w = 0; w < nMap; w++) inputs[k++] = map[w][car.index];
      const ahead = (car.index + this.aheadSamples) % track.n;
      inputs[k++] = clamp(Math.tan(track.grade[ahead]) * 8, 1.5);
      inputs[k++] = clamp(track.bank[ahead] * 5, 1.5);
      // …and the state of the car: grip left in the tyres (temperature and wear), DRS.
      const temp = car.tyreTemp;
      const wear = car.tyreWear;
      inputs[k++] = clamp(((tyreCondition(temp[0], wear[0]) + tyreCondition(temp[1], wear[1])) / 2 - 1) * 10, 3);
      inputs[k++] = clamp(((tyreCondition(temp[2], wear[2]) + tyreCondition(temp[3], wear[3])) / 2 - 1) * 10, 3);
      inputs[k++] = car.drs;
      // Memory cells: what the network wrote on the previous step (zero when the race starts).
      for (let m = 2; m < this.shape.outputs; m++) inputs[k++] = car.outputs[m];

      // Decide. Output 0 is the steering wheel; output 1 is the speed the driver wants right now,
      // which the driver's foot turns into throttle or brake, or with `controls: 'pedals'` the
      // pedal itself. Everything after that is physics: grip, downforce, tyres, brakes and weight
      // transfer decide whether the car makes it.
      forward(car.genome, this.shape, inputs, car.hidden, car.outputs);
      const maxSteerStep = cfg.steerRate * dt;
      car.steer += Math.max(-maxSteerStep, Math.min(maxSteerStep, car.outputs[0] - car.steer));
      let pedal: number;
      if (cfg.controls === 'pedals') {
        car.targetSpeed = NaN;
        pedal = clamp(car.outputs[1], 1);
      } else {
        car.targetSpeed = ((car.outputs[1] + 1) / 2) * cfg.maxTargetSpeed;
        pedal = Math.max(-1, Math.min(1, (car.targetSpeed - car.vx) * cfg.pedalGain));
      }
      car.pedal = pedal;

      sampleRoad(track, car.seg, car.u, car.lateral, road);
      const drsZone = track.drs[car.index] === 1;
      for (let i = 0; i < cfg.substeps; i++) stepVehicle(car, pedal, road, cfg.car, h, drsZone);
      car.time += dt;
      car.speed = Math.sqrt(car.vx * car.vx + car.vy * car.vy);

      // Where on the lap is the car now, and what is the surface like there?
      project(track, car.x, car.y, car.index, this.scratch);
      let delta = this.scratch.s - car.s;
      if (delta < -track.length / 2) delta += track.length;
      else if (delta > track.length / 2) delta -= track.length;
      car.progress += delta;
      car.s = this.scratch.s;
      car.index = this.scratch.index;
      car.seg = this.scratch.seg;
      car.u = this.scratch.u;
      car.lateral = this.scratch.lateral;
      sampleRoad(track, car.seg, car.u, car.lateral, road);
      car.z = road.z;
      car.pitch = road.grade;
      car.roll = road.bank;

      const laps = Math.floor(car.progress / track.length);
      if (laps > car.laps) {
        car.laps = laps;
        car.lastLap = car.time - car.lapStart;
        car.lapStart = car.time;
        if (car.lastLap < car.bestLap) car.bestLap = car.lastLap;
      }

      // Has the race ended for this car?
      if (Math.abs(car.lateral) > limit) {
        car.status = 'crashed';
      } else if (Math.cos(car.heading) * road.tx + Math.sin(car.heading) * road.ty < this.cosSpin) {
        car.status = 'spun';
      } else if (car.progress >= target) {
        car.status = 'finished';
        finished = true;
      } else {
        car.stallClock += dt;
        if (car.stallClock >= cfg.stallWindow) {
          if (car.progress - car.stallReference < cfg.stallMinAdvance) car.status = 'stalled';
          car.stallClock = 0;
          car.stallReference = car.progress;
        }
      }
      if (car.status !== 'running') this.running--;
    }

    this.time += dt;
    if (finished || this.running === 0 || this.time >= this.timeLimit) {
      for (const car of this.cars) if (car.status === 'running') car.status = 'timeout';
      this.running = 0;
      this.done = true;
    }
  }

  /** Sine of the angle from the road's direction to the car's heading; positive turns right. */
  private headingToRoad(car: Car): number {
    const { tx, ty, n } = this.track;
    const a = car.seg;
    const b = a + 1 === n ? 0 : a + 1;
    // The tangent between the two samples around the car: on a hairpin they are 20° apart.
    const x = tx[a] + (tx[b] - tx[a]) * car.u;
    const y = ty[a] + (ty[b] - ty[a]) * car.u;
    const norm = Math.sqrt(x * x + y * y) || 1;
    return (Math.sin(car.heading) * x - Math.cos(car.heading) * y) / norm;
  }

  /**
   * Distance to the walls along each of the car's rays, as a fraction of the ray's range. It is
   * the test of `castRay` done for the whole fan at once: a ray pointing down the road only
   * searches ahead, one pointing back only behind, and the wall vertices around the car are
   * measured once for every ray.
   */
  private castRays(car: Car): void {
    const { track, cfg, rayX, rayY, rayFrom, rayTo, wallLX, wallLY, wallRX, wallRY, centreSq } = this;
    const { n, cx, cy, lx, ly, rx, ry } = track;
    const nRays = rayX.length;
    const cos = Math.cos(car.heading);
    const sin = Math.sin(car.heading);
    const alongX = track.tx[car.index];
    const alongY = track.ty[car.index];
    let first = 0;
    let last = 0;
    for (let r = 0; r < nRays; r++) {
      const dx = cos * this.rayCos[r] - sin * this.raySin[r];
      const dy = sin * this.rayCos[r] + cos * this.raySin[r];
      const window = this.rayWindow[r];
      const along = dx * alongX + dy * alongY;
      rayX[r] = dx;
      rayY[r] = dy;
      rayFrom[r] = along > 0.17 ? -2 : -window;
      rayTo[r] = along < -0.17 ? 2 : window;
      if (rayFrom[r] < first) first = rayFrom[r];
      if (rayTo[r] > last) last = rayTo[r];
    }

    // Wall vertices and centreline points relative to the car, from sample `first` to `last + 1`.
    const ox = car.x;
    const oy = car.y;
    let i = (((car.index + first) % n) + n) % n;
    for (let j = 0; j <= last - first + 1; j++) {
      wallLX[j] = lx[i] - ox;
      wallLY[j] = ly[i] - oy;
      wallRX[j] = rx[i] - ox;
      wallRY[j] = ry[i] - oy;
      const ex = cx[i] - ox;
      const ey = cy[i] - oy;
      centreSq[j] = ex * ex + ey * ey;
      i = i + 1 === n ? 0 : i + 1;
    }

    // Both wall segments of a sample lie within halfWidth + spacing of its centre point.
    const reach = track.halfWidth + track.spacing;
    for (let r = 0; r < nRays; r++) {
      const dx = rayX[r];
      const dy = rayY[r];
      const range = cfg.rayRanges[r];
      let nearest = range;
      let far = (nearest + reach) * (nearest + reach);
      let left = 0;
      let right = 0;
      let measured = false;
      for (let j = rayFrom[r] - first; j <= rayTo[r] - first; j++) {
        if (centreSq[j] > far) {
          measured = false;
          continue;
        }
        if (!measured) {
          left = dx * wallLY[j] - dy * wallLX[j];
          right = dx * wallRY[j] - dy * wallRX[j];
        }
        const nextLeft = dx * wallLY[j + 1] - dy * wallLX[j + 1];
        const nextRight = dx * wallRY[j + 1] - dy * wallRX[j + 1];
        if ((left <= 0) !== (nextLeft <= 0)) {
          const w = left / (left - nextLeft);
          const t = (wallLX[j] + (wallLX[j + 1] - wallLX[j]) * w) * dx + (wallLY[j] + (wallLY[j + 1] - wallLY[j]) * w) * dy;
          if (t >= 0 && t < nearest) {
            nearest = t;
            far = (nearest + reach) * (nearest + reach);
          }
        }
        if ((right <= 0) !== (nextRight <= 0)) {
          const w = right / (right - nextRight);
          const t = (wallRX[j] + (wallRX[j + 1] - wallRX[j]) * w) * dx + (wallRY[j] + (wallRY[j + 1] - wallRY[j]) * w) * dy;
          if (t >= 0 && t < nearest) {
            nearest = t;
            far = (nearest + reach) * (nearest + reach);
          }
        }
        left = nextLeft;
        right = nextRight;
        measured = true;
      }
      car.inputs[r] = nearest / range;
    }
  }

  /** The car that has travelled furthest, preferring ones still on track. */
  leader(): Car {
    let best = this.cars[0];
    let bestKey = -Infinity;
    for (const car of this.cars) {
      const key = car.progress + (isOut(car) ? 0 : 1e6);
      if (key > bestKey) {
        bestKey = key;
        best = car;
      }
    }
    return best;
  }

  scores(): Score[] {
    return this.cars.map((car) => scoreCar(car, this.track, this.cfg));
  }

  runToEnd(): void {
    while (!this.done) this.step();
  }
}
