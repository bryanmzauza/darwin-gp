import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import { forward, genomeSize, outputBiasIndex } from '../src/core/network';
import { createRng } from '../src/core/rng';
import { carNoiseSeed, Episode, INPUT_LABELS, inputLabels, netShape, OUTPUT_LABELS, outputLabels, scoreCar } from '../src/core/simulation';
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

  it('finds the bias of each output whatever the memory', () => {
    for (const memory of ['none', 'elman', 'cells'] as const) {
      const shape = netShape({ ...defaultConfig, memory });
      const genome = new Float32Array(genomeSize(shape));
      genome[outputBiasIndex(shape, 1)] = 5;
      const out = new Float32Array(shape.outputs);
      forward(genome, shape, new Float32Array(shape.inputs), new Float32Array(shape.hidden), out);
      assert.equal(out[1], 1, memory);
      assert.equal(out[0], 0, memory);
    }
  });
});

describe('memory', () => {
  for (const memory of ['elman', 'cells'] as const) {
    const memoryCfg = { ...cfg, memory };
    const memoryShape = netShape(memoryCfg);
    const memoryDim = genomeSize(memoryShape);

    it(`${memory}: same genomes, same race`, () => {
      const rng = createRng(13);
      const genomes = Array.from({ length: 12 }, () => randomGenome(memoryDim, rng));
      const run = () => {
        const episode = new Episode(trackById('interlagos'), genomes, memoryCfg);
        episode.runToEnd();
        return episode.cars.map((car) => [car.progress, car.time, car.status]);
      };
      assert.deepEqual(run(), run());
    });

    it(`${memory}: starts every race with the memory empty`, () => {
      const rng = createRng(17);
      const genomes = Array.from({ length: 8 }, () => randomGenome(memoryDim, rng, 1));
      const first = new Episode(trackById('monza'), genomes, memoryCfg);
      first.step();
      const opening = first.cars.map((car) => Array.from(car.outputs));
      for (let step = 0; step < 120; step++) first.step();
      // By now the memory holds something…
      const state = (car: (typeof first.cars)[number]) => (memory === 'elman' ? car.hidden : car.outputs.subarray(2));
      assert.ok(first.cars.some((car) => state(car).some((value) => value !== 0)));
      // …and the next race with the same drivers starts from zero and decides exactly as before.
      const second = new Episode(trackById('monza'), genomes, memoryCfg);
      for (const car of second.cars) assert.ok(state(car).every((value) => value === 0));
      second.step();
      assert.deepEqual(second.cars.map((car) => Array.from(car.outputs)), opening);
    });
  }

  it('elman: the hidden layer reads its own previous state', () => {
    const memoryShape = netShape({ ...cfg, memory: 'elman' });
    const genome = randomGenome(genomeSize(memoryShape), createRng(19), 1);
    const input = Float32Array.from({ length: memoryShape.inputs }, (_, i) => Math.sin(i));
    const hidden = new Float32Array(memoryShape.hidden);
    const output = new Float32Array(memoryShape.outputs);
    forward(genome, memoryShape, input, hidden, output);
    const once = Array.from(output);
    forward(genome, memoryShape, input, hidden, output);
    assert.notDeepEqual(Array.from(output), once, 'the same input reads differently with a state');
    hidden.fill(0);
    forward(genome, memoryShape, input, hidden, output);
    assert.deepEqual(Array.from(output), once, 'and identically from the same state');
  });

  it('memory starts at zero in every race', () => {
    for (const memory of ['elman', 'cells'] as const) {
      const c = { ...defaultConfig, memory };
      const dim = genomeSize(netShape(c));
      const genome = randomGenome(dim, createRng(8), 0.6);
      const first = new Episode(trackById('interlagos'), [genome], c);
      for (let i = 0; i < 200; i++) first.step();
      const second = new Episode(trackById('interlagos'), [genome], c);
      assert.ok(second.cars[0].hidden.every((v) => v === 0) && second.cars[0].outputs.every((v) => v === 0), memory);
      second.runToEnd();
      const again = new Episode(trackById('interlagos'), [genome], c);
      again.runToEnd();
      assert.equal(second.cars[0].progress, again.cars[0].progress, memory);
    }
  });

  it('sizes the genome to the shape of the network', () => {
    const inputs = cfg.rayAngles.length + 6 + (cfg.mapAhead.length - 1) + 2 + 3;
    const h = cfg.hidden;
    const none = netShape({ ...cfg, memory: 'none' });
    assert.deepEqual(none, { inputs, hidden: h, outputs: 2, recurrent: false });
    assert.equal(genomeSize(none), h * inputs + h + 2 * h + 2);
    const elman = netShape({ ...cfg, memory: 'elman' });
    assert.equal(genomeSize(elman), h * inputs + h + 2 * h + 2 + h * h);
    const cells = netShape({ ...cfg, memory: 'cells' });
    assert.deepEqual(cells, { inputs: inputs + 2, hidden: h, outputs: 4, recurrent: false });
    assert.equal(genomeSize(cells), h * (inputs + 2) + h + 4 * h + 4);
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

  it('default config is the 82a3be6 format: 23 inputs, 314 weights', () => {
    assert.equal(netShape(defaultConfig).inputs, 23);
    assert.equal(genomeSize(netShape(defaultConfig)), 314);
  });

  it('counts and names the inputs of every sensor and memory combination', () => {
    for (const positionSensors of [false, true]) {
      for (const memory of ['none', 'elman', 'cells'] as const) {
        const c = { ...defaultConfig, positionSensors, memory };
        const shape = netShape(c);
        assert.equal(inputLabels(c).length, shape.inputs, `${positionSensors} ${memory}`);
        assert.equal(shape.inputs, 23 + (positionSensors ? 2 : 0) + (memory === 'cells' ? 2 : 0));
        assert.equal(shape.outputs, memory === 'cells' ? 4 : 2);
        const h = c.hidden;
        const expected = h * shape.inputs + h + shape.outputs * h + shape.outputs + (memory === 'elman' ? h * h : 0);
        assert.equal(genomeSize(shape), expected);
      }
    }
  });

  it('names every input and output for the interface, and gives every car its own state', () => {
    assert.equal(INPUT_LABELS.length, shape.inputs);
    assert.equal(OUTPUT_LABELS.length, shape.outputs);
    assert.equal(new Set(INPUT_LABELS).size, INPUT_LABELS.length);
    const episode = new Episode(trackById('interlagos'), [new Float32Array(dim), new Float32Array(dim)], cfg);
    const [a, b] = episode.cars;
    for (const key of ['tyreTemp', 'tyreWear', 'wheelLoad', 'brakeTemp', 'inputs', 'hidden', 'outputs'] as const) {
      assert.notEqual(a[key], b[key], key);
    }
  });

  it('tells the network where the car sits across the road and how it points: signed, right positive', () => {
    // A test track: a 400 m circle, 14 m wide, driven clockwise on screen (a long right-hander).
    const circle: ControlPoint[] = Array.from({ length: 36 }, (_, i) => [400 * Math.cos((i * Math.PI) / 18), 400 * Math.sin((i * Math.PI) / 18)]);
    const track = buildTrack('teste', 'Teste', circle, { halfWidth: 7 });
    const positionCfg = { ...cfg, positionSensors: true };
    const positionDim = genomeSize(netShape(positionCfg));
    const nRays = cfg.rayAngles.length;
    const sense = (offset: number, angle: number) => {
      const episode = new Episode(track, [new Float32Array(positionDim)], positionCfg);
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
    const labels = inputLabels(positionCfg);
    assert.equal(labels[nRays], 'posição lateral');
    assert.equal(labels[nRays + 1], 'ângulo c/ pista');
  });

  it('sends a car that drives flat out with the wheel centred off the track', () => {
    const genome = new Float32Array(dim);
    genome[outputBiasIndex(shape, 1)] = 5; // speed bias: wants top speed, steering stays at zero
    const episode = new Episode(trackById('interlagos'), [genome], cfg);
    episode.runToEnd();
    assert.equal(episode.cars[0].status, 'crashed');
  });

  it('drives the pedals directly when controls are pedals', () => {
    const c = { ...defaultConfig, controls: 'pedals' as const };
    const shape = netShape(c);
    const floored = new Float32Array(genomeSize(shape));
    floored[outputBiasIndex(shape, 1)] = 5; // output 1 saturates at +1
    const braking = new Float32Array(genomeSize(shape));
    braking[outputBiasIndex(shape, 1)] = -5;
    const go = new Episode(trackById('interlagos'), [floored], c);
    const stay = new Episode(trackById('interlagos'), [braking], c);
    for (let i = 0; i < 60; i++) { go.step(); stay.step(); }
    assert.equal(go.cars[0].pedal, 1);
    assert.ok(go.cars[0].vx > 5);
    assert.equal(stay.cars[0].pedal, -1);
    assert.ok(stay.cars[0].vx < 0.1);
  });

  it('names output 1 after what it drives', () => {
    assert.equal(outputLabels(defaultConfig)[1], 'vel. alvo');
    assert.equal(outputLabels({ ...defaultConfig, controls: 'pedals' })[1], 'pedal');
  });
});

describe('training noise', () => {
  it('adds no noise unless asked: same race bit for bit', () => {
    const rng = createRng(13);
    const genomes = Array.from({ length: 8 }, () => randomGenome(dim, rng));
    const plain = new Episode(trackById('spielberg'), genomes, cfg);
    const seeded = new Episode(trackById('spielberg'), genomes, cfg, { noiseSeed: 99 });
    plain.runToEnd();
    seeded.runToEnd();
    assert.deepEqual(seeded.scores(), plain.scores());
  });

  it("a car's noisy race is the same alone and in a crowd", () => {
    const c = { ...defaultConfig, noise: 0.05 };
    const rng = createRng(17);
    const genomes = Array.from({ length: 10 }, () => randomGenome(dim, rng, 0.5));
    const crowd = new Episode(trackById('spielberg'), genomes, c, { noiseSeed: 4242 });
    for (let i = 0; i < 400; i++) crowd.step();
    const alone = new Episode(trackById('spielberg'), [genomes[7]], c, { noiseSeed: 4242, carIdOffset: 7 });
    for (let i = 0; i < 400; i++) alone.step();
    assert.equal(alone.cars[0].x, crowd.cars[7].x);
    assert.equal(alone.cars[0].progress, crowd.cars[7].progress);
  });

  it('seeds each car from the episode seed and its own id', () => {
    const seeds = [0, 1, 4242, 0xffffffff].flatMap((noiseSeed) => [0, 1, 2, 7, 1000].map((id) => carNoiseSeed(noiseSeed, id)));
    for (const seed of seeds) assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32, `${seed}`);
    assert.equal(new Set(seeds).size, seeds.length);
    assert.equal(carNoiseSeed(4242, 7), carNoiseSeed(4242, 7));
  });

  it('numbers the cars from carIdOffset and keeps the options it was made with', () => {
    const genomes = Array.from({ length: 3 }, () => new Float32Array(dim));
    const episode = new Episode(trackById('spielberg'), genomes, cfg, { noiseSeed: 5, carIdOffset: 10 });
    assert.deepEqual(episode.cars.map((car) => car.id), [10, 11, 12]);
    assert.deepEqual(episode.options, { noiseSeed: 5, carIdOffset: 10 });
    assert.deepEqual(new Episode(trackById('spielberg'), genomes, cfg).cars.map((car) => car.id), [0, 1, 2]);
  });

  it('starts each car a little off the line and off the road direction, by its own draw', () => {
    const c = { ...defaultConfig, noise: 0.05 };
    const track = trackById('spielberg');
    const genomes = Array.from({ length: 6 }, () => new Float32Array(dim));
    const pose = (episode: Episode) => episode.cars.map((car) => [car.x, car.y, car.heading]);
    const a = new Episode(track, genomes, c, { noiseSeed: 7 });
    const heading = Math.atan2(track.ty[0], track.tx[0]);
    for (const car of a.cars) {
      assert.ok(car.lateral !== 0 && Math.abs(car.lateral) <= 0.5 + 1e-9, `lateral ${car.lateral}`);
      // Where the car sits is where the projection says it sits.
      const out: Projection = { index: 0, seg: 0, u: 0, s: 0, lateral: 0 };
      project(track, car.x, car.y, 0, out);
      assert.deepEqual([car.index, car.seg, car.u, car.s, car.lateral], [out.index, out.seg, out.u, out.s, out.lateral]);
      const turn = car.heading - heading;
      assert.ok(turn !== 0 && Math.abs(turn) <= Math.PI / 180, `heading off by ${turn}`);
    }
    assert.equal(new Set(a.cars.map((car) => car.lateral)).size, a.cars.length, 'every car draws its own start');
    assert.deepEqual(pose(new Episode(track, genomes, c, { noiseSeed: 7 })), pose(a));
    assert.notDeepEqual(pose(new Episode(track, genomes, c, { noiseSeed: 8 })), pose(a));
  });

  it('reads the rays through multiplicative noise, kept inside [0, 1]', () => {
    const c = { ...defaultConfig, noise: 0.05 };
    const track = trackById('monaco');
    const episode = new Episode(track, [new Float32Array(dim)], c, { noiseSeed: 3 });
    const car = episode.cars[0];
    let noisy = 0;
    for (let step = 0; step < 30; step++) {
      const pose = { x: car.x, y: car.y, heading: car.heading, index: car.index };
      episode.step();
      c.rayAngles.forEach((angle, r) => {
        const range = c.rayRanges[r];
        const a = pose.heading + angle;
        const window = Math.ceil(range / track.spacing) + 2;
        const clean = castRay(track, pose.x, pose.y, Math.cos(a), Math.sin(a), range, pose.index, window) / range;
        const read = car.inputs[r];
        assert.ok(read >= 0 && read <= 1, `ray ${r} reads ${read}`);
        if (read < 1) assert.ok(Math.abs(read - clean) <= 0.3 * clean + 1e-6, `ray ${r}: ${read} against ${clean}`);
        if (Math.abs(read - clean) > 1e-4) noisy++;
      });
    }
    assert.equal(car.status, 'running');
    assert.ok(noisy > 100, `${noisy} noisy readings`);
  });

  it('gives every training generation its own noise seed, whichever way it runs', () => {
    const options = { track: trackById('spielberg'), algorithm: 'es' as const, popSize: 6, seed: 12 };
    const trainer = new Trainer({ ...options, cfg: { ...defaultConfig, noise: 0.05 } });
    const noiseSeed = (generation: number) => (12 * 1_000_003 + generation) >>> 0;
    assert.equal(trainer.episode.options.noiseSeed, noiseSeed(1));
    trainer.runGeneration();
    assert.equal(trainer.episode.options.noiseSeed, noiseSeed(2));
    while (trainer.step() === null);
    assert.equal(trainer.episode.options.noiseSeed, noiseSeed(3));
    assert.equal(new Trainer({ ...options, cfg }).episode.options.noiseSeed, undefined);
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
});
