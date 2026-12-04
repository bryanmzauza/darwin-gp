import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createVehicle,
  defaultVehicle,
  stepVehicle,
  topSpeed,
  TYRE_START,
  type RoadEnv,
  type VehicleParams,
  type VehicleState,
} from '../src/core/vehicle';

const p = defaultVehicle;
const dt = 1 / 240;
const g = p.gravity;
const kmh = (v: number) => v / 3.6;
const flat: RoadEnv = { tx: 1, ty: 0, grade: 0, bank: 0, vcurv: 0 };

/** A car on the move, as a run starts: tyres off the blankets, discs warmed on the way out. */
const moving = (speed: number, params: VehicleParams = p): VehicleState => {
  const car = createVehicle(params, 0, 0, 0);
  car.vx = speed;
  car.gear = params.gearRatios.length;
  return car;
};
/** The same car once its tyres and brakes are in their working window. */
const warmed = (speed: number): VehicleState => {
  const car = moving(speed);
  car.tyreTemp.fill(100);
  car.brakeTemp.fill(500);
  return car;
};
const run = (car: VehicleState, pedal: number, seconds: number, env = flat, drsZone = false) => {
  for (let t = 0; t < seconds; t += dt) stepVehicle(car, pedal, env, p, dt, drsZone);
  return car;
};
/** Full braking to a stop: distance, peak deceleration as sensed, and the tyres' share of it. */
const stoppingDistance = (car: VehicleState) => {
  let peak = 0;
  let tyres = 0;
  while (car.vx > 0.05) {
    stepVehicle(car, -1, flat, p, dt);
    peak = Math.max(peak, -car.ax / g);
    tyres = Math.max(tyres, -car.tyreAx / g);
  }
  return { metres: car.x, peakG: peak, tyresG: tyres };
};

/**
 * Largest lateral acceleration (g) the car holds at a constant speed: the steering is swept and
 * each setting held for four seconds; a setting counts only if the yaw rate has settled, so a car
 * that is spinning does not count as cornering.
 */
function sustainedLateralG(speed: number): number {
  let best = 0;
  for (let steer = 0.02; steer <= 1; steer += 0.02) {
    const car = warmed(speed);
    let settled = 0;
    for (let t = 0; t < 4; t += dt) {
      car.steer = steer;
      if (t >= 3 && settled === 0) settled = car.yawRate;
      stepVehicle(car, 0.15, flat, p, dt);
      car.vx = speed;
      car.tyreTemp.fill(100);
    }
    if (car.yawRate * car.vx > 0 && Math.abs(car.yawRate - settled) < 0.01) best = Math.max(best, car.ay / g);
  }
  return best;
}

describe('a Formula 1 car', () => {
  it('accelerates from 0 to 100 km/h in 2.3–2.9 s and to 200 km/h in 4.2–5.4 s, through eight gears', () => {
    const car = createVehicle(p, 0, 0, 0);
    let t = 0;
    let to100 = 0;
    let maxRpm = 0;
    while (car.vx < kmh(200)) {
      stepVehicle(car, 1, flat, p, dt);
      t += dt;
      if (!to100 && car.vx >= kmh(100)) to100 = t;
      maxRpm = Math.max(maxRpm, car.rpm);
    }
    assert.ok(to100 > 2.3 && to100 < 2.9, `0-100 km/h in ${to100.toFixed(2)} s`);
    assert.ok(t > 4.2 && t < 5.4, `0-200 km/h in ${t.toFixed(2)} s`);
    run(car, 1, 12);
    assert.equal(car.gear, 8);
    assert.ok(maxRpm < p.revLimit && car.rpm < p.revLimit, `${maxRpm.toFixed(0)} rpm`);
  });

  it('tops out at 325–350 km/h, and 10–25 km/h more with the DRS open', () => {
    const closed = topSpeed(p) * 3.6;
    const open = topSpeed(p, true) * 3.6;
    assert.ok(closed > 325 && closed < 350, `top speed ${closed.toFixed(1)} km/h`);
    assert.ok(open - closed > 10 && open - closed < 25, `DRS adds ${(open - closed).toFixed(1)} km/h`);
    // And the simulated car really gets there on a long straight, with a charged battery.
    const car = run(warmed(kmh(250)), 1, 25, flat, true);
    assert.ok(car.drs === 1 && Math.abs(car.vx * 3.6 / open - 1) < 0.03, `reached ${(car.vx * 3.6).toFixed(1)} km/h`);
  });

  it('stops from 200 km/h in under 65 m, the tyres alone pulling 5–6 g from top speed', () => {
    const fromTwoHundred = stoppingDistance(warmed(kmh(200)));
    assert.ok(fromTwoHundred.metres < 65, `200-0 km/h in ${fromTwoHundred.metres.toFixed(1)} m`);
    // Grip-limited braking force; the drag adds about another g on top of it at this speed.
    const fromTop = stoppingDistance(warmed(topSpeed(p)));
    assert.ok(fromTop.tyresG > 5 && fromTop.tyresG < 6, `${fromTop.tyresG.toFixed(2)} g from ${(topSpeed(p) * 3.6).toFixed(0)} km/h`);
  });

  it('senses what an accelerometer would: nothing at a steady top speed, 5–6 g braking from 300 km/h', () => {
    // Flat out until the speed settles: the tyres still push hard against the drag, but the car
    // is no longer speeding up, so its inertial sensor reads about zero.
    const cruising = run(createVehicle(p, 0, 0, 0), 1, 60);
    assert.ok(Math.abs(cruising.ax) < 0.1 * g, `${(cruising.ax / g).toFixed(3)} g at ${(cruising.vx * 3.6).toFixed(0)} km/h`);
    assert.ok(cruising.tyreAx > 0.5 * g, `the tyres still push ${(cruising.tyreAx / g).toFixed(2)} g against the air`);
    // Braking, the drag adds to the tyres: the sensor reads the whole deceleration.
    const braking = stoppingDistance(warmed(kmh(300)));
    assert.ok(braking.peakG > 5 && braking.peakG < 6, `${braking.peakG.toFixed(2)} g from 300 km/h`);
  });

  it('corners at 1.6–2.3 g at 80 km/h and holds at least 4 g at 250 km/h', () => {
    const slow = sustainedLateralG(kmh(80));
    const fast = sustainedLateralG(kmh(250));
    assert.ok(slow > 1.6 && slow < 2.3, `${slow.toFixed(2)} g at 80 km/h`);
    assert.ok(fast >= 4, `${fast.toFixed(2)} g at 250 km/h`);
  });

  it('makes its own weight in downforce somewhere between 130 and 190 km/h', () => {
    let speed = 0;
    for (let v = kmh(100); v < kmh(250); v += 0.1) {
      const car = moving(v);
      stepVehicle(car, 0, flat, p, dt);
      if (car.downforce >= (p.mass + car.fuel) * g) {
        speed = v * 3.6;
        break;
      }
    }
    assert.ok(speed > 130 && speed < 190, `downforce equals weight at ${speed.toFixed(0)} km/h`);
  });

  it('slows down uphill and speeds up downhill', () => {
    const slope = Math.atan(0.1);
    const level = run(moving(30), 0, 2).vx;
    const up = run(moving(30), 0, 2, { ...flat, grade: slope }).vx;
    const down = run(moving(30), 0, 2, { ...flat, grade: -slope }).vx;
    // A 10 % slope is about 0.98 m/s² of gravity along the road: ~2 m/s over two seconds (a
    // little less, since the slower car also meets less drag).
    assert.ok(Math.abs(level - up - 1.96) < 0.4, `uphill lost ${(level - up).toFixed(2)} m/s extra`);
    assert.ok(Math.abs(down - level - 1.96) < 0.4, `downhill gained ${(down - level).toFixed(2)} m/s extra`);
  });

  it('slides towards the low side of a sideways-tilted road', () => {
    const car = run(moving(20), 0.05, 1, { ...flat, bank: 0.1 });
    // Positive bank raises the left edge; heading 0 means the car's right is +y.
    assert.ok(car.y > 0.05, `drifted ${car.y.toFixed(3)} m`);
    const mirrored = run(moving(20), 0.05, 1, { ...flat, bank: -0.1 });
    assert.ok(Math.abs(car.y + mirrored.y) < 1e-9);
  });

  it('feels light over a crest and heavy in a dip', () => {
    const felt = (vcurv: number) => {
      const car = moving(40);
      stepVehicle(car, 0, { ...flat, vcurv }, p, dt);
      return car.az;
    };
    assert.ok(Math.abs(felt(0) - g) < 1e-9);
    assert.ok(Math.abs(felt(-0.004) - (g - 40 * 40 * 0.004)) < 1e-9, 'crest');
    assert.ok(Math.abs(felt(0.004) - (g + 40 * 40 * 0.004)) < 1e-9, 'dip');
  });
});

describe('the car state', () => {
  it('puts weight plus downforce on the four wheels, moving it outwards in a corner and forwards under braking', () => {
    const car = warmed(kmh(200));
    for (let t = 0; t < 1.5; t += dt) {
      car.steer = 0.4;
      stepVehicle(car, -0.3, flat, p, dt);
      const [fl, fr, rl, rr] = car.wheelLoad;
      const total = (p.mass + car.fuel) * car.az + car.downforce;
      assert.ok(Math.abs(fl + fr + rl + rr - total) < 1e-6 * total, `wheels carry ${fl + fr + rl + rr} N of ${total} N`);
    }
    const [fl, fr, rl, rr] = car.wheelLoad;
    assert.ok(car.ay > 2 * g, `cornering at ${(car.ay / g).toFixed(1)} g`);
    // Turning right (positive steer) loads the left-hand tyres; braking loads the front.
    assert.ok(fl > fr && rl > rr, `left ${fl.toFixed(0)}/${rl.toFixed(0)} N, right ${fr.toFixed(0)}/${rr.toFixed(0)} N`);
    // Braking moves load forwards (downforce falls as the car slows, so compare shares).
    const frontShare = (c: VehicleState) => (c.wheelLoad[0] + c.wheelLoad[1]) / c.wheelLoad.reduce((x, y) => x + y);
    const braking = warmed(kmh(200));
    stepVehicle(braking, 0, flat, p, dt);
    const coasting = frontShare(braking);
    for (let t = 0; t < 0.3; t += dt) stepVehicle(braking, -1, flat, p, dt);
    assert.ok(frontShare(braking) > coasting + 0.05, `front share ${coasting.toFixed(2)} → ${frontShare(braking).toFixed(2)}`);
  });

  it('heats the tyres when they slide and cools them on a straight', () => {
    const drive = (steer: number) => {
      const car = warmed(kmh(150));
      car.tyreTemp.fill(TYRE_START);
      for (let t = 0; t < 6; t += dt) {
        car.steer = steer;
        stepVehicle(car, 0.3, flat, p, dt);
        car.vx = kmh(150);
      }
      return car.tyreTemp;
    };
    const straightOn = drive(0);
    const cornering = drive(0.5); // past the grip limit: the tyres slide
    const mean = (t: Float32Array) => t.reduce((x, y) => x + y) / 4;
    assert.ok(Math.max(...cornering) > Math.max(...straightOn) + 15, `hottest ${Math.max(...cornering).toFixed(0)} °C against ${Math.max(...straightOn).toFixed(0)} °C`);
    assert.ok(mean(cornering) > mean(straightOn) + 5);
    const hot = new Float32Array(4).fill(110);
    const straight = warmed(kmh(300));
    straight.tyreTemp.set(hot);
    for (let t = 0; t < 8; t += dt) {
      stepVehicle(straight, 0.5, flat, p, dt);
      straight.vx = kmh(300);
    }
    straight.tyreTemp.forEach((temp, i) => assert.ok(temp < hot[i] - 5, `straight: ${hot[i].toFixed(0)} → ${temp.toFixed(0)} °C`));
  });

  it('wears the tyres as they slide, and worn or cold tyres grip less', () => {
    const lap = (prepare: (car: VehicleState) => void) => {
      const car = warmed(kmh(150));
      prepare(car);
      let peak = 0;
      for (let t = 0; t < 4; t += dt) {
        car.steer = 0.5;
        stepVehicle(car, 0.1, flat, p, dt);
        car.vx = kmh(150);
        peak = Math.max(peak, car.ay);
      }
      return { peak, wear: Math.max(...car.tyreWear) };
    };
    const fresh = lap(() => {});
    assert.ok(fresh.wear > 0 && fresh.wear < 0.05, `wear ${(fresh.wear * 100).toFixed(2)} %`);
    const worn = lap((car) => car.tyreWear.fill(0.6));
    const cold = lap((car) => car.tyreTemp.fill(40));
    assert.ok(worn.peak < fresh.peak * 0.95, 'worn tyres');
    assert.ok(cold.peak < fresh.peak * 0.95, 'cold tyres');
  });

  it('heats the brake discs when braking, and a cold disc bites less', () => {
    const car = warmed(kmh(300));
    car.brakeTemp.fill(300);
    stoppingDistance(car);
    assert.ok(car.brakeTemp[0] > 600 && car.brakeTemp[1] > 500, `discs at ${car.brakeTemp[0].toFixed(0)}/${car.brakeTemp[1].toFixed(0)} °C`);
    const decel = (temp: number) => {
      const c = warmed(kmh(200));
      c.brakeTemp.fill(temp);
      stepVehicle(c, -0.3, flat, p, dt);
      return -c.tyreAx;
    };
    assert.ok(decel(60) < 0.8 * decel(500), `${(decel(60) / g).toFixed(2)} g cold against ${(decel(500) / g).toFixed(2)} g warm`);
  });

  it('only ever burns fuel, and the car gets lighter as it does', () => {
    const car = moving(kmh(100));
    let last = car.fuel;
    for (let i = 0; i < 4000; i++) {
      stepVehicle(car, i % 400 < 300 ? 1 : -1, flat, p, dt);
      assert.ok(car.fuel <= last);
      last = car.fuel;
    }
    assert.ok(car.fuel < p.startFuel - 0.05, `burnt ${(p.startFuel - car.fuel).toFixed(2)} kg`);
    // Same push, more mass, less acceleration: at 250 km/h the engine's power is the limit.
    const accelerate = (fuel: number) => {
      const c = warmed(kmh(250));
      c.fuel = fuel;
      stepVehicle(c, 1, flat, p, dt);
      return c.tyreAx;
    };
    assert.ok(accelerate(100) < accelerate(1) * 0.92);
    const ratio = (accelerate(1) * (p.mass + 1)) / (accelerate(100) * (p.mass + 100));
    assert.ok(Math.abs(ratio - 1) < 0.01, `the force is the same, the mass is not (${ratio.toFixed(4)})`);
  });

  it('keeps the battery between 0 and 4 MJ, draining it at full throttle and charging it under braking', () => {
    const car = warmed(kmh(200));
    const start = car.battery;
    run(car, 1, 3);
    assert.ok(car.battery < start - 0.2 && car.ersPower > 0, `deploying: ${car.battery.toFixed(2)} MJ`);
    const before = car.battery;
    for (let t = 0; t < 1.5; t += dt) {
      stepVehicle(car, -1, flat, p, dt);
      assert.ok(car.ersPower <= 0);
    }
    assert.ok(car.battery > before + 0.1, `harvesting: ${before.toFixed(2)} → ${car.battery.toFixed(2)} MJ`);
    const long = warmed(kmh(150));
    for (let i = 0; i < 60_000; i++) {
      stepVehicle(long, i % 3000 < 2000 ? 1 : -1, flat, p, dt);
      assert.ok(long.battery >= 0 && long.battery <= p.batteryCapacity);
    }
  });

  it('opens the DRS only where the rules allow, and shuts it under braking', () => {
    const outside = run(warmed(kmh(250)), 1, 1);
    assert.equal(outside.drs, 0);
    const car = warmed(kmh(250));
    run(car, 1, 0.25, flat, true);
    assert.equal(car.drs, 1);
    run(car, 1, 0.5); // the zone ends, but with the throttle floored the flap stays open
    assert.equal(car.drs, 1);
    run(car, -1, 0.25);
    assert.equal(car.drs, 0);
    const lifting = warmed(kmh(250));
    run(lifting, 1, 0.3, flat, true);
    run(lifting, 0.5, 0.25, flat, true);
    assert.equal(lifting.drs, 0, 'lifting shuts it too');
  });

  it('does not let a closing DRS flap reopen outside a zone', () => {
    const car = warmed(kmh(250));
    run(car, 1, 0.25, flat, true);
    assert.equal(car.drs, 1);
    // A dab of brake outside the zone starts closing the flap; flooring the throttle again
    // before it has finished must not bring it back.
    run(car, -1, 0.05);
    assert.ok(car.drs > 0 && car.drs < 1, `flap half way: ${car.drs}`);
    run(car, 1, 0.5);
    assert.equal(car.drs, 0);
  });

  it('keeps the DRS shut below 100 km/h, even floored in a DRS zone', () => {
    const car = createVehicle(p, 0, 0, 0);
    while (car.vx < kmh(98)) {
      stepVehicle(car, 1, flat, p, dt, true);
      assert.equal(car.drs, 0, `open at ${(car.vx * 3.6).toFixed(0)} km/h`);
    }
    run(car, 1, 2, flat, true);
    assert.equal(car.drs, 1);
  });

  it('gives every car its own tyres, discs and wheel loads', () => {
    const a = createVehicle(p, 0, 0, 0);
    const b = createVehicle(p, 0, 0, 0);
    assert.notEqual(a.tyreTemp, b.tyreTemp);
    assert.notEqual(a.tyreWear, b.tyreWear);
    assert.notEqual(a.wheelLoad, b.wheelLoad);
    assert.notEqual(a.brakeTemp, b.brakeTemp);
  });
});
