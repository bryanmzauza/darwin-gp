import { atan, sin, sincos, tan } from './fmath';

/**
 * Vehicle dynamics of a Formula 1 car: a planar "bicycle" model (front and rear axle) driving on a
 * road surface that can slope along the track, tilt sideways and rise or dip, with four tyres
 * underneath it.
 *
 * Body frame: x points forward, y to the car's right, yaw rate is positive when turning right.
 * (In screen coordinates y grows downwards, so "right" is a clockwise turn on the map. The
 * classic bicycle equations are mirror-symmetric, so they hold unchanged in this frame.)
 *
 *   m (v̇x − vy·r) = Fx        m (v̇y + vx·r) = Fy        Iz·ṙ = a·Fy,front − b·Fy,rear
 *
 * The motion is solved per axle, but each axle's grip is the sum of its two tyres, and the two
 * carry different loads: weight, downforce, and the load thrown forwards under braking and
 * outwards in a corner. A tyre's friction coefficient falls as its load rises (load
 * sensitivity), so an axle whose load is shared unevenly grips less than one loaded evenly.
 * Tyres follow a simplified Pacejka "magic formula" and share their grip between braking or
 * accelerating and cornering (friction circle).
 *
 * On top of the motion the car carries the state a real one has: gear and revs, fuel (its mass
 * counts), the ERS battery, the DRS flap, tyre temperature and wear, and brake disc temperature.
 * Each of them feeds back into grip, power or braking, with moderate effects: a car driven well
 * stays in its window, a car driven badly loses performance.
 */
export interface VehicleParams {
  /** Car with driver, without fuel, kg. */
  mass: number;
  /** Fuel aboard when a run starts, kg. */
  startFuel: number;
  /** Yaw moment of inertia, kg·m². */
  yawInertia: number;
  /** Distance from the centre of mass to the front / rear axle, m. */
  cgToFront: number;
  cgToRear: number;
  /** Height of the centre of mass, m (drives load transfer). */
  cgHeight: number;
  /** Distance between the left and right tyre centres, m. */
  trackWidth: number;
  /** Share of the sideways load transfer taken by the front axle (front/rear roll stiffness). */
  rollFront: number;
  /** Road-wheel angle at full steering lock, rad. */
  maxSteer: number;
  /**
   * The same steering-wheel movement turns the road wheels less as speed rises, by a factor
   * 1 / (1 + (v / steerSpeedRef)²). It stands for a driver's hands: full lock in a hairpin, a
   * few degrees at 300 km/h, which is all the car can use there.
   */
  steerSpeedRef: number;

  /** Combustion engine at full fuel flow, W at the wheels. */
  enginePower: number;
  /** Fuel burnt at full engine power, kg/s (100 kg/h). */
  maxFuelFlow: number;
  /** MGU-K power, W: what the battery adds with the throttle floored, and what braking harvests. */
  ersPower: number;
  /** Battery capacity, MJ. */
  batteryCapacity: number;
  /** Below this charge (MJ) the MGU-K can only deploy a proportional share of its power. */
  ersTaper: number;
  /** Loaded radius of the rear tyre, m. */
  wheelRadius: number;
  /** Engine revolutions per wheel revolution in each gear (gearbox × final drive), first to top. */
  gearRatios: readonly number[];
  /** Seamless-shift points: up above this engine speed, down when the lower gear would be below that one. */
  shiftUpRpm: number;
  shiftDownRpm: number;
  /** The limiter cuts power at this engine speed. */
  revLimit: number;

  /** Total braking force at full pedal with the discs at working temperature, N. */
  maxBrakeForce: number;
  /** Fraction of braking done by the front axle. */
  brakeBias: number;
  /**
   * The pedal never asks a tyre for more than this fraction of its grip, so wheels never lock or
   * spin and some cornering grip is always left over. F1 cars have neither ABS nor traction
   * control: this is the pedal modulation of an experienced driver.
   */
  aidLimit: number;

  /** Drag coefficient × frontal area, m². */
  dragArea: number;
  /** Lift coefficient × area (downforce), m². */
  downforceArea: number;
  /** Share of the downforce on the front axle. */
  aeroBalance: number;
  /** Fraction of the drag removed with the DRS flap open… */
  drsDragCut: number;
  /** …and fraction of the rear downforce lost with it. */
  drsRearDownforceCut: number;
  airDensity: number;
  rollingResistance: number;

  /** Peak friction coefficient of a warm, new tyre at its nominal load. */
  tyreGrip: number;
  /** Load at which the tyre grips `tyreGrip`, N. */
  nominalLoad: number;
  /** Friction lost per unit of load above the nominal: μ = μ0 · (1 − k · (Fz / Fz0 − 1)). */
  loadSensitivity: number;
  /** Magic-formula stiffness and shape factors. */
  tyreB: number;
  tyreC: number;
  gravity: number;
}

/**
 * A generic current Formula 1 car, from public figures: 800 kg with driver, a 1.6 litre V6 of about
 * 620 kW plus 120 kW from the MGU-K, eight gears, ground-effect aerodynamics and 18-inch slicks.
 */
export const defaultVehicle: VehicleParams = {
  mass: 800,
  startFuel: 10,
  yawInertia: 1100,
  cgToFront: 1.944, // 46 % of the weight on the front axle with a 3.6 m wheelbase
  cgToRear: 1.656,
  cgHeight: 0.25,
  trackWidth: 1.6,
  rollFront: 0.6, // a little more roll stiffness at the front: mild understeer at the limit
  maxSteer: 0.42,
  steerSpeedRef: 40,

  enginePower: 620_000,
  maxFuelFlow: 100 / 3600,
  ersPower: 120_000,
  batteryCapacity: 4,
  ersTaper: 2,
  wheelRadius: 0.36,
  gearRatios: [15.9, 12.2, 9.85, 8.27, 7.14, 6.25, 5.52, 4.65], // shifts at 104, 136, 168, 200, 232, 265, 300 km/h
  shiftUpRpm: 12_200,
  shiftDownRpm: 11_200,
  revLimit: 12_500,

  maxBrakeForce: 52_000,
  brakeBias: 0.57,
  aidLimit: 0.92,

  dragArea: 1.5,
  downforceArea: 5.0,
  aeroBalance: 0.44,
  drsDragCut: 0.18,
  drsRearDownforceCut: 0.2,
  airDensity: 1.2,
  rollingResistance: 0.012,

  tyreGrip: 1.75,
  nominalLoad: 3000,
  loadSensitivity: 0.1,
  tyreB: 14,
  tyreC: 1.5,
  gravity: 9.81,
};

/** Air and track temperature, °C. */
export const AMBIENT = 30;
/** Tyres leave the blankets at this temperature, °C… */
export const TYRE_START = 80;
/** …and grip best around this one, losing grip quadratically outside a window of this width. */
export const TYRE_OPTIMUM = 100;
export const TYRE_WINDOW = 30;
/** Grip lost TYRE_WINDOW away from the optimum (the condition never drops below TYRE_MIN_CONDITION). */
const TYRE_THERMAL_LOSS = 0.08;
/** Grip lost by a tyre worn down completely. */
const TYRE_WEAR_LOSS = 0.25;
const TYRE_MIN_CONDITION = 0.7;
/** Heat capacity of the tyre's working layer, J/K. */
const TYRE_HEAT_CAPACITY = 6000;
/** Share of the sliding power that stays in the tyre. */
const TYRE_SLIP_HEAT = 0.7;
/** The carcass flexing as it rolls, W per m/s: on its own it holds a tyre below its window. */
const TYRE_ROLL_HEAT = 225;
/** Cooling: still air plus the airflow, W/K and W/K per m/s. */
const TYRE_COOL = 40;
const TYRE_COOL_SPEED = 4;
/** Tread worn per joule of sliding (and faster when overheated). */
const TYRE_WEAR_RATE = 2.5e-8;
/** Longitudinal slip ratio at full use of the grip, for the sliding power of braking and traction. */
const PEAK_SLIP_RATIO = 0.04;

/** Brake discs start here, °C, warmed on the way out of the pit lane. */
export const BRAKE_START = 300;
/** Carbon discs bite weakly when cold and fully from this temperature, °C. */
export const BRAKE_WORKING = 350;
/** Below this temperature the discs give only BRAKE_COLD_BITE of their torque. */
const BRAKE_COLD = 100;
const BRAKE_COLD_BITE = 0.65;
/** Heat capacity of the discs and pads, J/K, front and rear axle. */
const BRAKE_HEAT_CAPACITY_FRONT = 3200;
const BRAKE_HEAT_CAPACITY_REAR = 2200;
/** Cooling through the brake ducts, W/K and W/K per m/s. */
const BRAKE_COOL = 20;
const BRAKE_COOL_SPEED = 2.5;

/** DRS: the flap takes this long to open or close, s, and stays shut above this lateral g. */
const DRS_TRAVEL = 0.2;
const DRS_MAX_LATERAL_G = 1;
/** Below this speed, m/s, the flap does not open: the grid sits inside a DRS zone. */
export const DRS_MIN_SPEED = 100 / 3.6;

/** With the clutch slipping at a standstill, the engine is held between these revs. */
const IDLE_RPM = 4000;
const LAUNCH_RPM = 10_000;
/** FIA fuel-flow limit: 0.009 · rpm + 5.5 kg/h, capped at 100 kg/h from 10 500 rpm. */
const fuelFlowShare = (rpm: number) => Math.min(1, (0.009 * rpm + 5.5) / 100);

export interface VehicleState {
  x: number;
  y: number;
  heading: number;
  /** Forward and rightward velocity in the car's own frame, m/s. */
  vx: number;
  vy: number;
  /** rad/s, positive = turning right. */
  yawRate: number;
  /** Steering position in [-1, 1], positive = right. */
  steer: number;
  /**
   * Forward and rightward acceleration the car's inertial sensor reads, m/s²: every force on the
   * car except gravity (tyres, drag, rolling resistance) over its mass. It is zero at a steady
   * speed on the flat, and on a slope it includes the tilt, as a real accelerometer's reading does.
   */
  ax: number;
  ay: number;
  /**
   * The tyres' part of it alone, m/s²: their force over the mass. It is what moves load between
   * the axles and across the car, because the tyres push at road level, below the centre of mass.
   */
  tyreAx: number;
  tyreAy: number;
  /** Vertical acceleration the driver feels, m/s²: g on flat ground, more in a dip, less over a crest. */
  az: number;
  /** Gear engaged (1–8) and engine speed, rpm. */
  gear: number;
  rpm: number;
  /** Pedals, 0–1. */
  throttle: number;
  brake: number;
  /** Fuel aboard, kg. */
  fuel: number;
  /** ERS battery charge, MJ. */
  battery: number;
  /** MGU-K power, W: positive deploying, negative harvesting. */
  ersPower: number;
  /** DRS flap, 0 closed … 1 open. */
  drs: number;
  /** Per tyre, in the order FL, FR, RL, RR: tread temperature (°C), wear (0 new … 1 gone) and vertical load (N). */
  tyreTemp: Float32Array;
  tyreWear: Float32Array;
  wheelLoad: Float32Array;
  /** Brake disc temperature, °C, front and rear axle. */
  brakeTemp: Float32Array;
  /** Aerodynamic downforce and drag, N. */
  downforce: number;
  drag: number;
  /** Slip angle of the front and rear axle, rad. */
  slipFront: number;
  slipRear: number;
}

/** A car at rest at the given place, with warm tyres, full battery and its starting fuel. */
export function createVehicle(p: VehicleParams, x: number, y: number, heading: number): VehicleState {
  return {
    x, y, heading,
    vx: 0, vy: 0, yawRate: 0, steer: 0, ax: 0, ay: 0, tyreAx: 0, tyreAy: 0, az: p.gravity,
    gear: 1, rpm: IDLE_RPM, throttle: 0, brake: 0,
    fuel: p.startFuel,
    battery: p.batteryCapacity,
    ersPower: 0,
    drs: 0,
    tyreTemp: new Float32Array(4).fill(TYRE_START),
    tyreWear: new Float32Array(4),
    wheelLoad: new Float32Array(4),
    brakeTemp: new Float32Array(2).fill(BRAKE_START),
    downforce: 0, drag: 0, slipFront: 0, slipRear: 0,
  };
}

/** The piece of road under the car. */
export interface RoadEnv {
  /** Unit tangent of the track in the plane. */
  tx: number;
  ty: number;
  /** Longitudinal slope, rad (positive = uphill in the direction of travel). */
  grade: number;
  /** Sideways tilt, rad (positive = the left edge is higher). */
  bank: number;
  /** Vertical curvature d²z/ds², 1/m (negative on a crest, positive in a dip). */
  vcurv: number;
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);

/** Share of its best grip a tyre has at this temperature and wear (1 = warm and new). */
export function tyreCondition(temp: number, wear: number): number {
  const off = (temp - TYRE_OPTIMUM) / TYRE_WINDOW;
  const condition = (1 - TYRE_THERMAL_LOSS * off * off) * (1 - TYRE_WEAR_LOSS * wear);
  return condition > TYRE_MIN_CONDITION ? condition : TYRE_MIN_CONDITION;
}

/** Friction coefficient of a tyre at this vertical load (N), warm and new. */
export function tyreFriction(load: number, p: VehicleParams): number {
  return p.tyreGrip * (1 - p.loadSensitivity * (load / p.nominalLoad - 1));
}

/** Longitudinal force left within `limit` once a tyre already makes `lateral` sideways (friction circle). */
function spare(limit: number, lateral: number): number {
  const room = limit * limit - lateral * lateral;
  return room > 0 ? Math.sqrt(room) : 0;
}

/** Share of the full brake torque a disc delivers at this temperature. */
function brakeBite(temp: number): number {
  return BRAKE_COLD_BITE + (1 - BRAKE_COLD_BITE) * clamp((temp - BRAKE_COLD) / (BRAKE_WORKING - BRAKE_COLD), 0, 1);
}

/** Trigonometry of the last road surface seen: every sub-step of a control step reuses it. */
const tilt = { grade: 0, bank: 0, cosGrade: 1, sinGrade: 0, cosBank: 1, sinBank: 0 };

/** Sine and cosine of one angle from `sincos`, copied out before the next angle overwrites them. */
const pair = new Float64Array(2);

/**
 * Advances the car by `dt` seconds with the given pedal (-1 full brake … +1 full throttle).
 * `drsZone` says whether the rules allow the rear wing to open here.
 */
export function stepVehicle(
  s: VehicleState,
  pedal: number,
  env: RoadEnv,
  p: VehicleParams,
  dt: number,
  drsZone = false,
): void {
  const g = p.gravity;
  const a = p.cgToFront;
  const b = p.cgToRear;
  const wheelbase = a + b;
  const { vx, vy, yawRate: r } = s;
  const mass = p.mass + s.fuel;
  const throttle = pedal > 0 ? pedal : 0;
  const brake = pedal < 0 ? -pedal : 0;
  s.throttle = throttle;
  s.brake = brake;

  // DRS opens only where the rules allow it, above DRS_MIN_SPEED (so not on the grid), and only
  // with the throttle floored on a straight; once fully open it stays open to the end of the
  // straight, and shuts the moment the driver brakes, lifts or turns in. A flap that has started
  // to close cannot reopen outside a zone.
  const flat = throttle >= 0.99 && Math.abs(s.tyreAy) < DRS_MAX_LATERAL_G * g;
  const flapStep = dt / DRS_TRAVEL;
  const mayOpen = drsZone && s.vx >= DRS_MIN_SPEED;
  if (flat && (mayOpen || s.drs >= 1)) s.drs = s.drs + flapStep < 1 ? s.drs + flapStep : 1;
  else s.drs = s.drs - flapStep > 0 ? s.drs - flapStep : 0;

  const speedSq = vx * vx + vy * vy;
  const dynamicPressure = 0.5 * p.airDensity * speedSq;
  const drag = dynamicPressure * p.dragArea * (1 - p.drsDragCut * s.drs);
  const downforceFront = dynamicPressure * p.downforceArea * p.aeroBalance;
  const downforceRear = dynamicPressure * p.downforceArea * (1 - p.aeroBalance) * (1 - p.drsRearDownforceCut * s.drs);

  if (env.grade !== tilt.grade || env.bank !== tilt.bank) {
    tilt.grade = env.grade;
    tilt.bank = env.bank;
    sincos(env.grade, pair);
    tilt.cosGrade = pair[1];
    tilt.sinGrade = pair[0];
    sincos(env.bank, pair);
    tilt.cosBank = pair[1];
    tilt.sinBank = pair[0];
  }
  const { cosGrade, sinGrade, cosBank, sinBank } = tilt;

  // What presses the car's own mass into the road: the part of gravity normal to the surface,
  // the vertical curvature (a crest makes the car light), and the share of cornering
  // acceleration that a banked surface turns into extra load. That is also what the driver feels.
  let az = g * cosGrade * cosBank + vx * vx * env.vcurv + vx * r * sinBank;
  if (az < 0) az = 0;
  const weight = mass * az;

  // Load per axle: weight by the position of the centre of mass, downforce by the aero balance,
  // and weight transfer: braking loads the front, accelerating loads the rear.
  const transfer = (mass * s.tyreAx * p.cgHeight) / wheelbase;
  let front = (weight * b) / wheelbase + downforceFront - transfer;
  let rear = (weight * a) / wheelbase + downforceRear + transfer;
  if (front < 0) {
    rear += front;
    front = 0;
  }
  if (rear < 0) {
    front += rear;
    rear = 0;
  }
  // Sideways transfer: cornering to the right (tyreAy > 0) loads the left tyres, split between the
  // axles by their roll stiffness. A tyre can unload completely but never pull the car down.
  const sideways = (mass * s.tyreAy * p.cgHeight) / p.trackWidth;
  const halfFront = front / 2;
  const halfRear = rear / 2;
  const shiftFront = clamp(sideways * p.rollFront, -halfFront, halfFront);
  const shiftRear = clamp(sideways * (1 - p.rollFront), -halfRear, halfRear);
  const load = s.wheelLoad;
  load[0] = halfFront + shiftFront;
  load[1] = halfFront - shiftFront;
  load[2] = halfRear + shiftRear;
  load[3] = halfRear - shiftRear;

  // Grip of each tyre: load-sensitive friction × load × its temperature and wear.
  const temp = s.tyreTemp;
  const wear = s.tyreWear;
  const grip0 = tyreFriction(load[0], p) * load[0] * tyreCondition(temp[0], wear[0]);
  const grip1 = tyreFriction(load[1], p) * load[1] * tyreCondition(temp[1], wear[1]);
  const grip2 = tyreFriction(load[2], p) * load[2] * tyreCondition(temp[2], wear[2]);
  const grip3 = tyreFriction(load[3], p) * load[3] * tyreCondition(temp[3], wear[3]);
  const gripFront = grip0 + grip1;
  const gripRear = grip2 + grip3;

  // Lateral tyre forces from the slip angles (speed floored to avoid the 0/0 at standstill). At
  // walking pace slip angles are meaningless and the car simply rolls where its wheels point (see
  // the blend below), so the sideways forces fade out there instead of eating the traction.
  const u = vx > 1 ? vx : 1;
  const ratio = vx / p.steerSpeedRef;
  const delta = (s.steer * p.maxSteer) / (1 + ratio * ratio);
  const slipFront = delta - atan((vy + a * r) / u);
  const slipRear = -atan((vy - b * r) / u);
  const rolling = clamp((vx - 1.5) / 3, 0, 1);
  let fyFront = rolling * gripFront * sin(p.tyreC * atan(p.tyreB * slipFront));
  let fyRear = rolling * gripRear * sin(p.tyreC * atan(p.tyreB * slipRear));

  // Gearbox: seamless shifts, up near the limiter, down as soon as the lower gear has room.
  const gears = p.gearRatios;
  const wheelRpm = (vx / (2 * Math.PI * p.wheelRadius)) * 60;
  let gear = s.gear;
  if (gear < gears.length && wheelRpm * gears[gear - 1] > p.shiftUpRpm) gear++;
  else if (gear > 1 && wheelRpm * gears[gear - 2] < p.shiftDownRpm) gear--;
  s.gear = gear;
  // Below the speed where first gear catches the engine, the clutch slips.
  const slipping = IDLE_RPM + throttle * (LAUNCH_RPM - IDLE_RPM);
  const engineRpm = wheelRpm * gears[gear - 1];
  const rpm = engineRpm > slipping ? engineRpm : slipping;
  s.rpm = rpm;

  // Longitudinal tyre forces. The driver's foot gives cornering priority: braking or driving
  // only gets the grip the tyre has left after the sideways force it is already making, capped
  // at `aidLimit` of the total.
  const aid = p.aidLimit;
  let fxFront = 0;
  let fxRear = 0;
  let deployed = 0;
  let harvested = 0;
  let discFront = 0;
  let discRear = 0;
  if (throttle > 0) {
    // The engine first, the battery on top: the MGU-K only adds its power with the throttle
    // near the floor, and less of it as the battery runs low.
    const engine = s.fuel > 0 && rpm < p.revLimit ? p.enginePower * fuelFlowShare(rpm) : 0;
    const battery = s.battery > 0 ? p.ersPower * Math.min(1, s.battery / p.ersTaper) : 0;
    const demand = throttle * (engine + battery);
    fxRear = Math.min(demand / u, spare(aid * gripRear, fyRear));
    const power = fxRear * vx;
    const fromEngine = power < engine ? power : engine;
    deployed = power - fromEngine;
    s.fuel -= p.maxFuelFlow * (fromEngine / p.enginePower) * dt;
    if (s.fuel < 0) s.fuel = 0;
  } else if (brake > 0 && vx > 0.05) {
    // Brake-by-wire: the MGU-K takes what it can of the rear braking, the discs do the rest.
    const wantFront = brake * p.maxBrakeForce * p.brakeBias;
    const wantRear = brake * p.maxBrakeForce * (1 - p.brakeBias);
    const canHarvest = s.battery < p.batteryCapacity ? p.ersPower / u : 0;
    const harvest = wantRear < canHarvest ? wantRear : canHarvest;
    const brakeFront = Math.min(wantFront * brakeBite(s.brakeTemp[0]), spare(aid * gripFront, fyFront));
    const brakeRear = Math.min(harvest + (wantRear - harvest) * brakeBite(s.brakeTemp[1]), spare(aid * gripRear, fyRear));
    const harvestForce = harvest < brakeRear ? harvest : brakeRear;
    fxFront = -brakeFront;
    fxRear = -brakeRear;
    harvested = harvestForce * vx;
    discFront = brakeFront * vx;
    discRear = (brakeRear - harvestForce) * vx;
  }
  s.battery += ((harvested - deployed) * dt) / 1e6;
  if (s.battery < 0) s.battery = 0;
  else if (s.battery > p.batteryCapacity) s.battery = p.batteryCapacity;
  s.ersPower = deployed - harvested;

  // Friction circle: whatever grip braking or traction uses is not available for cornering.
  if (gripFront > 0) {
    const usedFront = fxFront / gripFront;
    fyFront *= Math.sqrt(Math.max(0, 1 - usedFront * usedFront));
  }
  if (gripRear > 0) {
    const usedRear = fxRear / gripRear;
    fyRear *= Math.sqrt(Math.max(0, 1 - usedRear * usedRear));
  }

  // Gravity along the road surface, first in track axes, then in the car's frame.
  const gAlong = -g * sinGrade; // uphill slows the car down
  const gLeft = -g * sinBank * cosGrade; // a surface that is higher on the left pushes the car right
  const gxWorld = gAlong * env.tx + gLeft * env.ty; // track left normal = (ty, −tx)
  const gyWorld = gAlong * env.ty - gLeft * env.tx;
  sincos(s.heading, pair);
  const cosH = pair[1];
  const sinH = pair[0];
  const gBodyX = gxWorld * cosH + gyWorld * sinH;
  const gBodyY = -gxWorld * sinH + gyWorld * cosH;

  // Air and rolling resistance oppose the direction of travel.
  const speed = Math.sqrt(speedSq);
  const resistance = drag + p.rollingResistance * (front + rear);
  const resistX = speed > 0.01 ? (resistance * vx) / speed : 0;
  const resistY = speed > 0.01 ? (resistance * vy) / speed : 0;

  // The front tyre forces rotate with the steered wheels.
  sincos(delta, pair);
  const cosD = pair[1];
  const sinD = pair[0];
  const tyreX = fxFront * cosD - fyFront * sinD + fxRear;
  const tyreY = fxFront * sinD + fyFront * cosD + fyRear;
  const forceX = tyreX - resistX + mass * gBodyX;
  const forceY = tyreY - resistY + mass * gBodyY;
  const yawMoment = a * (fxFront * sinD + fyFront * cosD) - b * fyRear;

  let nextVx = vx + (forceX / mass + vy * r) * dt;
  let nextVy = vy + (forceY / mass - vx * r) * dt;
  let nextR = r + (yawMoment / p.yawInertia) * dt;
  if (nextVx < 0) nextVx = 0;

  // At walking pace the tyre model is stiff and meaningless; blend into pure rolling geometry.
  const blend = clamp((nextVx - 1.5) / 3, 0, 1);
  if (blend < 1) {
    const kinematicR = (nextVx * tan(delta)) / wheelbase;
    nextR = blend * nextR + (1 - blend) * kinematicR;
    nextVy *= blend;
  }

  s.heading += nextR * dt;
  s.x += (nextVx * cosH - nextVy * sinH) * dt;
  s.y += (nextVx * sinH + nextVy * cosH) * dt;
  s.vx = nextVx;
  s.vy = nextVy;
  s.yawRate = nextR;
  s.tyreAx = tyreX / mass;
  s.tyreAy = tyreY / mass;
  s.ax = (tyreX - resistX) / mass;
  s.ay = (tyreY - resistY) / mass;
  s.az = az;
  s.downforce = downforceFront + downforceRear;
  s.drag = drag;
  s.slipFront = slipFront;
  s.slipRear = slipRear;

  // Tyres heat up with the power they dissipate sliding (each one in proportion to the share of
  // the axle's grip it provides) and with the carcass flexing as it rolls; the airflow cools them.
  // Sliding also wears the tread, faster when the tyre is overheating.
  const slideFront = Math.abs(fyFront) * speed * Math.abs(slipFront) + (fxFront * fxFront * speed * PEAK_SLIP_RATIO) / (gripFront || 1);
  const slideRear = Math.abs(fyRear) * speed * Math.abs(slipRear) + (fxRear * fxRear * speed * PEAK_SLIP_RATIO) / (gripRear || 1);
  const cooling = TYRE_COOL + TYRE_COOL_SPEED * speed;
  for (let i = 0; i < 4; i++) {
    const axleGrip = i < 2 ? gripFront : gripRear;
    const share = axleGrip > 0 ? (i === 0 ? grip0 : i === 1 ? grip1 : i === 2 ? grip2 : grip3) / axleGrip : 0.5;
    const slide = (i < 2 ? slideFront : slideRear) * share;
    const t = temp[i];
    const heat = TYRE_SLIP_HEAT * slide + TYRE_ROLL_HEAT * speed - (t - AMBIENT) * cooling;
    temp[i] = t + (heat * dt) / TYRE_HEAT_CAPACITY;
    const overheat = t > 110 ? 1 + (t - 110) / 20 : 1;
    const worn = wear[i] + TYRE_WEAR_RATE * slide * overheat * dt;
    wear[i] = worn < 1 ? worn : 1;
  }

  // Brake discs heat with the power they absorb and cool through their ducts.
  const discCooling = BRAKE_COOL + BRAKE_COOL_SPEED * speed;
  const discs = s.brakeTemp;
  discs[0] += ((discFront - (discs[0] - AMBIENT) * discCooling) * dt) / BRAKE_HEAT_CAPACITY_FRONT;
  discs[1] += ((discRear - (discs[1] - AMBIENT) * discCooling) * dt) / BRAKE_HEAT_CAPACITY_REAR;
}

/**
 * Top speed on flat ground with the starting fuel and a charged battery: where the power of the
 * engine and the MGU-K is used up by drag and rolling resistance (or the limiter in top gear).
 */
export function topSpeed(p: VehicleParams, drs = false): number {
  const dragArea = p.dragArea * (drs ? 1 - p.drsDragCut : 1);
  const liftArea = p.downforceArea * (drs ? 1 - (1 - p.aeroBalance) * p.drsRearDownforceCut : 1);
  const weight = (p.mass + p.startFuel) * p.gravity;
  const needed = (v: number) => {
    const q = 0.5 * p.airDensity * v * v;
    return (q * dragArea + p.rollingResistance * (weight + q * liftArea)) * v;
  };
  const power = p.enginePower + p.ersPower;
  let low = 1;
  let high = 200;
  for (let i = 0; i < 50; i++) {
    const mid = (low + high) / 2;
    if (needed(mid) > power) high = mid;
    else low = mid;
  }
  const limiter = (p.revLimit / p.gearRatios[p.gearRatios.length - 1] / 60) * 2 * Math.PI * p.wheelRadius;
  return Math.min((low + high) / 2, limiter);
}
