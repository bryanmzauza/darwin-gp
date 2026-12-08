import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import { forward, genomeSize, outputBiasIndex } from '../src/core/network';
import { createRng } from '../src/core/rng';
import { Episode, inputKeys, netShape, OUTPUT_KEYS, scoreCar } from '../src/core/simulation';
import { buildTrack, castRay, inspectTrack, project, type ControlPoint, type Projection } from '../src/core/track';
import { DEFAULT_TRACK_ID, generateTrack, trackById } from '../src/core/tracks';
import { Trainer } from '../src/core/trainer';
import { algorithms } from '../src/evolution';
import { randomGenome } from '../src/evolution/optimizer';
import { referenceDrive } from '../src/core/referenceDriver';

const cfg = defaultConfig;
const shape = netShape(cfg);
const dim = genomeSize(shape);

describe('rng', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
  });

  it('samples normals with roughly zero mean and unit variance', () => {
    const rng = createRng(7);
    let sum = 0;
    let sumSq = 0;
    const count = 20000;
    for (let i = 0; i < count; i++) {
      const value = rng.normal();
      sum += value;
      sumSq += value * value;
    }
    assert.ok(Math.abs(sum / count) < 0.03);
    assert.ok(Math.abs(sumSq / count - 1) < 0.05);
  });
});

describe('tracks', () => {
  it('builds an F1-sized procedural circuit for every seed, and the same one each time', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const track = generateTrack(seed);
      const report = inspectTrack(track);
      assert.ok(report.ok, `seed ${seed}: ${JSON.stringify(report)}`);
      assert.ok(track.length >= 3000 && track.length <= 5000, `seed ${seed}: ${track.length.toFixed(0)} m`);
      assert.equal(track.info, undefined);
      assert.deepEqual(Array.from(generateTrack(seed).cx), Array.from(track.cx));
    }
  });

  it('gives procedural circuits relief, straights for DRS and sometimes an off-camber corner', () => {
    const tracks = Array.from({ length: 10 }, (_, i) => generateTrack(i + 1));
    assert.ok(tracks.every((track) => track.maxZ - track.minZ > 5), 'every lap climbs');
    assert.ok(tracks.filter((track) => track.drs.includes(1)).length >= 8, 'most have a DRS zone');
    // Off-camber: the road tilts towards the outside of the corner.
    const offCamber = tracks.some((track) =>
      Array.from(track.bank).some((b, i) => Math.abs(track.curvature[i]) > 1 / 200 && Math.sign(track.curvature[i]) * b < -0.03),
    );
    assert.ok(offCamber, 'some corner is off-camber');
  });

  it('can be driven by the hand-written reference driver: procedural circuits', () => {
    for (const track of [generateTrack(1), generateTrack(2), generateTrack(3)]) {
      const result = referenceDrive(track, cfg, 2);
      assert.equal(result.offAt, null, `${track.name}: left the road at ${result.offAt} m`);
      assert.equal(result.laps.length, 2);
    }
  });

  it('finds circuits by id, builds each one once, and refuses unknown ids', () => {
    assert.equal(trackById('monza'), trackById('monza'));
    assert.equal(trackById('seed-7').id, 'seed-7');
    assert.throws(() => trackById('anel'));
  });

  it('projects a point back to the sample it was built from', () => {
    const track = trackById('monza');
    const out: Projection = { index: 0, seg: 0, u: 0, s: 0, lateral: 0 };
    const i = 40;
    // Two metres to the left of the centreline.
    project(track, track.cx[i] + track.ty[i] * 2, track.cy[i] - track.tx[i] * 2, i - 3, out);
    assert.equal(out.index, i);
    assert.ok(Math.abs(out.lateral - 2) < 0.05);
    assert.ok(Math.abs(out.s - i * track.spacing) < 0.5);
  });

  it('measures the distance to the walls', () => {
    const track = trackById('monza');
    const i = 10; // on the main straight
    const toLeft = castRay(track, track.cx[i], track.cy[i], track.ty[i], -track.tx[i], 50, i, 30);
    const toRight = castRay(track, track.cx[i], track.cy[i], -track.ty[i], track.tx[i], 50, i, 30);
    assert.ok(Math.abs(toLeft - track.halfWidth) < 0.2);
    assert.ok(Math.abs(toRight - track.halfWidth) < 0.2);
  });
});

describe('network', () => {
  it('keeps outputs inside [-1, 1] and is a pure function of its inputs', () => {
    const genome = randomGenome(dim, createRng(3), 2);
    const input = Float32Array.from({ length: shape.inputs }, (_, i) => i / shape.inputs);
    const hidden = new Float32Array(shape.hidden);
    const first = new Float32Array(shape.outputs);
    const second = new Float32Array(shape.outputs);
    forward(genome, shape, input, hidden, first);
    forward(genome, shape, input, hidden, second);
    assert.deepEqual(Array.from(first), Array.from(second));
    for (const value of first) assert.ok(value >= -1 && value <= 1);
  });

  it('finds the bias of each output', () => {
    const genome = new Float32Array(dim);
    genome[outputBiasIndex(shape, 1)] = 5;
    const out = new Float32Array(shape.outputs);
    forward(genome, shape, new Float32Array(shape.inputs), new Float32Array(shape.hidden), out);
    assert.equal(out[1], 1);
    assert.equal(out[0], 0);
  });

  it('sizes the genome to the shape of the network', () => {
    const inputs = cfg.rayAngles.length + 2 + 6 + (cfg.mapAhead.length - 1) + 2 + 3;
    const h = cfg.hidden;
    assert.deepEqual(shape, { inputs, hidden: h, outputs: 2 });
    assert.equal(dim, h * inputs + h + 2 * h + 2);
  });
});

describe('simulation', () => {
  it('is deterministic: same genomes, same race', () => {
    const rng = createRng(11);
    const genomes = Array.from({ length: 12 }, () => randomGenome(dim, rng));
    const run = () => {
      const episode = new Episode(trackById('interlagos'), genomes, cfg);
      episode.runToEnd();
      return episode.scores().map((s) => s.total);
    };
    assert.deepEqual(run(), run());
  });

  it('ends every race with all cars accounted for', () => {
    const rng = createRng(5);
    const genomes = Array.from({ length: 20 }, () => randomGenome(dim, rng));
    const episode = new Episode(trackById('monaco'), genomes, cfg);
    episode.runToEnd();
    assert.equal(episode.running, 0);
    assert.ok(episode.time <= episode.timeLimit + cfg.dt);
    for (const car of episode.cars) {
      assert.notEqual(car.status, 'running');
      const score = scoreCar(car, episode.track, cfg);
      assert.ok(Number.isFinite(score.total));
      assert.ok(Math.abs(score.total - (score.progress + score.pace - score.penalty)) < 1e-9);
    }
  });

  it('reads every ray exactly as castRay would, searching only where each ray can reach', () => {
    const track = trackById('monaco');
    const rng = createRng(21);
    const episode = new Episode(track, Array.from({ length: 16 }, () => randomGenome(dim, rng, 0.6)), cfg);
    let checked = 0;
    for (let step = 0; step < 300 && !episode.done; step++) {
      const poses = episode.cars.map((car) => (car.status === 'running' ? { x: car.x, y: car.y, heading: car.heading, index: car.index } : null));
      episode.step();
      episode.cars.forEach((car, k) => {
        const pose = poses[k];
        if (!pose) return;
        cfg.rayAngles.forEach((angle, r) => {
          const range = cfg.rayRanges[r];
          const window = Math.ceil(range / track.spacing) + 2;
          const a = pose.heading + angle;
          const expected = castRay(track, pose.x, pose.y, Math.cos(a), Math.sin(a), range, pose.index, window) / range;
          assert.ok(Math.abs(car.inputs[r] - expected) < 1e-6, `ray ${r}: ${car.inputs[r]} against ${expected}`);
          checked++;
        });
      });
    }
    assert.ok(checked > 10_000);
  });

  it('default config is the final format: 25 inputs, 338 weights', () => {
    assert.equal(netShape(defaultConfig).inputs, 25);
    assert.equal(genomeSize(netShape(defaultConfig)), 338);
  });

  it('gives every car its own state arrays', () => {
    const episode = new Episode(trackById('interlagos'), [new Float32Array(dim), new Float32Array(dim)], cfg);
    const [a, b] = episode.cars;
    for (const key of ['tyreTemp', 'tyreWear', 'wheelLoad', 'brakeTemp', 'inputs', 'hidden', 'outputs'] as const) {
      assert.notEqual(a[key], b[key], key);
    }
  });

  it('gives every input and output a stable, unique key', () => {
    const keys = inputKeys(defaultConfig);
    assert.equal(keys.length, netShape(defaultConfig).inputs);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(OUTPUT_KEYS.length, netShape(defaultConfig).outputs);
    assert.deepEqual(keys, [
      'ray:-90', 'ray:-45', 'ray:-20', 'ray:-8', 'ray:0', 'ray:8', 'ray:20', 'ray:45', 'ray:90',
      'lateral', 'angle',
      'speed', 'drift', 'yaw', 'accel-long', 'accel-lat', 'steer',
      'map:50', 'map:150', 'map:300',
      'grade', 'bank', 'grip-front', 'grip-rear', 'drs',
    ]);
    assert.deepEqual(OUTPUT_KEYS, ['steer', 'speed']);
  });

  it('tells the network where the car sits across the road and how it points: signed, right positive', () => {
    // A test track: a 400 m circle, 14 m wide, driven clockwise on screen (a long right-hander).
    const circle: ControlPoint[] = Array.from({ length: 36 }, (_, i) => [400 * Math.cos((i * Math.PI) / 18), 400 * Math.sin((i * Math.PI) / 18)]);
    const track = buildTrack('teste', 'Teste', circle, { halfWidth: 7 });
    const nRays = cfg.rayAngles.length;
    const sense = (offset: number, angle: number) => {
      const episode = new Episode(track, [new Float32Array(dim)], cfg);
      const car = episode.cars[0];
      const i = 40;
      // Right of the direction of travel is (−ty, tx) in screen coordinates (y grows downwards).
      car.x = track.cx[i] - track.ty[i] * offset;
      car.y = track.cy[i] + track.tx[i] * offset;
      car.heading = Math.atan2(track.ty[i], track.tx[i]) + angle;
      project(track, car.x, car.y, i, car);
      episode.step();
      return [car.inputs[nRays], car.inputs[nRays + 1]];
    };
    const [centre, straight] = sense(0, 0);
    assert.ok(Math.abs(centre) < 0.01 && Math.abs(straight) < 0.01, `${centre}, ${straight}`);
    const [right, towardsRight] = sense(3.5, 0.3);
    assert.ok(Math.abs(right - 0.5) < 0.01, `half way to the right edge reads ${right}`);
    assert.ok(Math.abs(towardsRight - Math.sin(0.3)) < 0.01, `pointing 0.3 rad right reads ${towardsRight}`);
    const [left, towardsLeft] = sense(-6.5, -1.2);
    assert.ok(Math.abs(left + 6.5 / 7) < 0.01, `near the left edge reads ${left}`);
    assert.ok(Math.abs(towardsLeft + Math.sin(1.2)) < 0.01, `pointing 1.2 rad left reads ${towardsLeft}`);
    assert.deepEqual(inputKeys(cfg).slice(nRays, nRays + 2), ['lateral', 'angle']);
  });

  it('sends a car that drives flat out with the wheel centred off the track', () => {
    const genome = new Float32Array(dim);
    genome[outputBiasIndex(shape, 1)] = 5; // speed bias: wants top speed, steering stays at zero
    const episode = new Episode(trackById('interlagos'), [genome], cfg);
    episode.runToEnd();
    assert.equal(episode.cars[0].status, 'crashed');
  });

  it("a car's race is the same alone and in a crowd", () => {
    const rng = createRng(17);
    const genomes = Array.from({ length: 10 }, () => randomGenome(dim, rng, 0.5));
    const crowd = new Episode(trackById('spielberg'), genomes, cfg);
    for (let i = 0; i < 400; i++) crowd.step();
    const alone = new Episode(trackById('spielberg'), [genomes[7]], cfg, { carIdOffset: 7 });
    for (let i = 0; i < 400; i++) alone.step();
    assert.equal(alone.cars[0].id, crowd.cars[7].id);
    assert.equal(alone.cars[0].x, crowd.cars[7].x);
    assert.equal(alone.cars[0].progress, crowd.cars[7].progress);
  });

  it('numbers the cars from carIdOffset and keeps the options it was made with', () => {
    const genomes = Array.from({ length: 3 }, () => new Float32Array(dim));
    const episode = new Episode(trackById('spielberg'), genomes, cfg, { carIdOffset: 10 });
    assert.deepEqual(episode.cars.map((car) => car.id), [10, 11, 12]);
    assert.deepEqual(episode.options, { carIdOffset: 10 });
    assert.deepEqual(new Episode(trackById('spielberg'), genomes, cfg).cars.map((car) => car.id), [0, 1, 2]);
  });
});

describe('learning algorithms', () => {
  for (const algorithm of algorithms) {
    it(`${algorithm.id}: returns the requested population and never loses its record`, () => {
      const trainer = new Trainer({ track: trackById(DEFAULT_TRACK_ID), algorithm: algorithm.id, popSize: 24, seed: 2, cfg });
      let record = -Infinity;
      for (let g = 0; g < 8; g++) {
        assert.equal(trainer.episode.cars.length, 24);
        for (const car of trainer.episode.cars) assert.equal(car.genome.length, dim);
        const result = trainer.runGeneration();
        assert.ok(result.champion >= record);
        record = result.champion;
      }
    });
  }

  it('keeps the champion when the algorithm is swapped mid-training', () => {
    const trainer = new Trainer({ track: trackById(DEFAULT_TRACK_ID), algorithm: 'genetic', popSize: 24, seed: 4, cfg });
    for (let g = 0; g < 5; g++) trainer.runGeneration();
    const before = trainer.champion!.fitness;
    trainer.setAlgorithm('hill');
    const after = trainer.runGeneration();
    // The inherited champion races again as car 0, so the generation can't score below it.
    assert.ok(after.best >= before - 1e-9);
  });

  it('takes the drivers along when training moves to another circuit', () => {
    for (const algorithm of ['es', 'genetic'] as const) {
      const trainer = new Trainer({ track: trackById('spielberg'), algorithm, popSize: 20, seed: 6, cfg });
      for (let g = 0; g < 4; g++) trainer.runGeneration();
      const champion = Float32Array.from(trainer.champion!.genome);
      trainer.setTrack(trackById('monaco'));
      assert.equal(trainer.episode.track.id, 'monaco');
      // The network does not depend on the circuit, so the best driver races on as car 0.
      assert.deepEqual(Array.from(trainer.episode.cars[0].genome), Array.from(champion), algorithm);
      trainer.runGeneration();
    }
  });

  it('gives identical training runs for identical seeds', () => {
    const run = () => {
      const trainer = new Trainer({ track: trackById('monza'), algorithm: 'es', popSize: 20, seed: 9, cfg });
      for (let g = 0; g < 6; g++) trainer.runGeneration();
      return trainer.history.map((r) => r.best);
    };
    assert.deepEqual(run(), run());
  });

  /** The bits of every weight: 0 against -0 shows, where comparing numbers would not. */
  const bits = (genome: Float32Array) => new Uint32Array(genome.buffer, genome.byteOffset, genome.length);

  it('restartFrom puts the given driver first in a fresh count, for every algorithm', () => {
    const g = randomGenome(dim, createRng(9));
    for (const algorithm of algorithms) {
      const trainer = new Trainer({ track: trackById('interlagos'), algorithm: algorithm.id, popSize: 10, seed: 5, cfg });
      trainer.runGeneration();
      trainer.restartFrom([g]);
      assert.equal(trainer.generation, 1, algorithm.id);
      assert.equal(trainer.history.length, 0, algorithm.id);
      assert.equal(trainer.champion, null, algorithm.id);
      assert.equal(trainer.bestLapTime, null, algorithm.id);
      assert.equal(trainer.episode.cars.length, 10, algorithm.id);
      assert.deepEqual(bits(trainer.episode.cars[0].genome), bits(g), algorithm.id);
    }
  });

  it('restartFrom trains the same way twice from the same driver and seed', () => {
    const g = randomGenome(dim, createRng(9));
    const run = (before: number) => {
      const trainer = new Trainer({ track: trackById('interlagos'), algorithm: 'genetic', popSize: 10, seed: 5, cfg });
      for (let i = 0; i < before; i++) trainer.runGeneration();
      trainer.restartFrom([g]);
      trainer.runGeneration();
      trainer.runGeneration();
      return trainer.history;
    };
    // A training that ran a while starts over exactly as a fresh one does: the random numbers too.
    assert.deepEqual(run(1), run(0));
  });

  it('restartFrom keeps the given driver through a circuit or algorithm change in generation 1', () => {
    const g = randomGenome(dim, createRng(9));
    algorithms.forEach((algorithm, i) => {
      const options = { track: trackById('interlagos'), algorithm: algorithm.id, popSize: 10, seed: 5, cfg };
      const moved = new Trainer(options);
      moved.restartFrom([g]);
      moved.setTrack(trackById('monaco'));
      assert.deepEqual(bits(moved.episode.cars[0].genome), bits(g), `${algorithm.id}, new circuit`);
      const swapped = new Trainer(options);
      swapped.restartFrom([g]);
      const other = algorithms[(i + 1) % algorithms.length].id;
      swapped.setAlgorithm(other);
      assert.deepEqual(bits(swapped.episode.cars[0].genome), bits(g), `${algorithm.id} to ${other}`);
    });
  });
});
