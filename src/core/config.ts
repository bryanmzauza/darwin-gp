import { defaultVehicle, topSpeed as vehicleTopSpeed, type VehicleParams } from './vehicle';

/** Every tunable of the simulation in one place. Units: metres, seconds, radians. */
export interface SimConfig {
  /** Control step: how often the network decides. */
  dt: number;
  /** Physics sub-steps per control step (the tyre model needs a finer step to stay stable). */
  substeps: number;
  /** Sensor ray angles relative to the car heading. */
  rayAngles: number[];
  /**
   * How far each ray sees, m. Side rays are short so that a metre of drift is a big change in
   * their reading; the forward ray sees 300 m, because braking from 330 km/h takes over 100.
   */
  rayRanges: number[];
  /**
   * The track map: the network reads how tight the road gets in each stretch between these
   * distances ahead (m), the way a driver knows the next corners from memory.
   */
  mapAhead: number[];
  /** How far ahead the slope and banking sensors look, m. */
  lookAhead: number;
  /**
   * Two extra inputs: where the car sits across the road and the angle it makes with it. Off by
   * default, so the default network stays the baseline the variants are measured against.
   */
  positionSensors: boolean;
  /** Speed that reads as 1.0 on the speed input, m/s. */
  speedScale: number;
  /** Hidden layer size of the driver network. */
  hidden: number;
  /**
   * Memory between control steps: none; 'elman', the hidden layer also reads its own activations
   * of the previous step; 'cells', extra outputs whose values come back as inputs on the next step.
   */
  memory: 'none' | 'elman' | 'cells';
  /** An episode ends when the leader completes this many laps (out lap + flying lap). */
  targetLaps: number;
  /**
   * Cars slower than this on average run out of time. Low on purpose: on a slow circuit such as
   * Monaco the first drivers to get round are slow, and a tighter limit cuts them off before they
   * finish and the pace points can start making them quicker.
   */
  minAverageSpeed: number;
  /**
   * Training noise: in a training race each car starts up to half a metre off the centreline and
   * a degree off the road direction, and every ray reading is multiplied by 1 + N(0, noise) (and
   * kept inside [0, 1]). Each car draws its own noise from the race's seed and its id. 0, the
   * default, is the clean race.
   */
  noise: number;

  car: VehicleParams;
  /**
   * What output 1 drives: 'speed', the speed the driver wants, which the foot turns into throttle
   * or brake; 'pedals', the pedal itself (−1 full brake … +1 full throttle).
   */
  controls: 'speed' | 'pedals';
  /** The speed output maps [-1, 1] to [0, maxTargetSpeed], m/s. */
  maxTargetSpeed: number;
  /** Pedal per m/s of difference between the wanted and the actual speed. */
  pedalGain: number;
  /** How fast the steering wheel can move, in full-locks per second. */
  steerRate: number;
  carLength: number;
  carWidth: number;
  /** A car pointing more than this far away from the direction of the track has spun. */
  spinAngle: number;

  /** Window used to detect cars that stopped making progress. */
  stallWindow: number;
  stallMinAdvance: number;

  /** Reward weights. */
  pointsPerLap: number;
  pacePoints: number;
  paceReferenceSpeed: number;
  crashPenalty: number;
}

const deg = (d: number) => (d * Math.PI) / 180;

export const defaultConfig: SimConfig = {
  dt: 1 / 60,
  substeps: 4,
  rayAngles: [-90, -45, -20, -8, 0, 8, 20, 45, 90].map(deg),
  rayRanges: [20, 40, 80, 160, 300, 160, 80, 40, 20],
  mapAhead: [0, 50, 150, 300],
  lookAhead: 50,
  positionSensors: false,
  speedScale: 50,
  hidden: 12,
  memory: 'none',
  targetLaps: 2,
  minAverageSpeed: 15,
  noise: 0,

  car: defaultVehicle,
  controls: 'speed',
  maxTargetSpeed: 100,
  pedalGain: 0.5,
  steerRate: 3,
  carLength: 5.6,
  carWidth: 2.0,
  spinAngle: deg(100),

  stallWindow: 2.5,
  stallMinAdvance: 10,

  pointsPerLap: 100,
  pacePoints: 40,
  paceReferenceSpeed: 50,
  crashPenalty: 2,
};

/** Top speed on flat ground without DRS, used to normalise the speed input and the telemetry. */
export function topSpeed(cfg: SimConfig): number {
  return vehicleTopSpeed(cfg.car);
}
