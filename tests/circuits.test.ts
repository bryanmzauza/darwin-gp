import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultConfig } from '../src/core/config';
import { referenceDrive } from '../src/core/referenceDriver';
import { inspectTrack, type Track } from '../src/core/track';
import { circuits, DEFAULT_TRACK_ID, trackById } from '../src/core/tracks';

/** Approximate relief of each circuit, m, from the circuits' own published figures. */
const knownRelief: Record<string, number> = {
  interlagos: 43, monza: 13, spa: 100, silverstone: 11, monaco: 42, spielberg: 65,
  zandvoort: 10, cota: 41, barcelona: 30, hungaroring: 35, imola: 30, bahrain: 17,
};

const all = (): Track[] => circuits.map((c) => trackById(c.id));
const deg = (rad: number) => (rad * 180) / Math.PI;

/** Positive when the lap runs clockwise on the map (y grows downwards, so north is up). */
function signedArea(track: Track): number {
  let area = 0;
  for (let i = 0; i < track.n; i++) {
    const j = (i + 1) % track.n;
    area += track.cx[i] * track.cy[j] - track.cx[j] * track.cy[i];
  }
  return area / 2;
}

/** How much the road bends around sample i: |mean curvature| over ±`metres` (1 / radius). */
function bendAround(track: Track, i: number, metres: number): number {
  const half = Math.round(metres / track.spacing);
  let sum = 0;
  for (let k = -half; k <= half; k++) sum += track.curvature[(i + k + track.n) % track.n];
  return Math.abs(sum / (2 * half + 1));
}

describe('real circuits', () => {
  it('ships the twelve circuits of the plan, Interlagos first', () => {
    assert.deepEqual(
      circuits.map((c) => c.id),
      ['interlagos', 'monza', 'spa', 'silverstone', 'monaco', 'spielberg', 'zandvoort', 'cota', 'barcelona', 'hungaroring', 'imola', 'bahrain'],
    );
    assert.equal(DEFAULT_TRACK_ID, 'interlagos');
    for (const info of circuits) {
      assert.match(info.countryCode, /^[A-Z]{2}$/);
      assert.ok(info.width >= 9 && info.width <= 15, `${info.id}: width ${info.width}`);
      assert.ok(info.turns > 0 && info.poleReference > 0);
      assert.ok(['forest', 'park', 'alpine', 'city', 'coast', 'desert'].includes(info.theme));
    }
  });

  it('measures the official length, within 0.2 %', () => {
    for (const track of all()) {
      const error = Math.abs(track.length / track.info!.officialLength - 1);
      assert.ok(error < 0.002, `${track.id}: ${track.length.toFixed(1)} m against ${track.info!.officialLength} m`);
      assert.equal(track.info, circuits.find((c) => c.id === track.id));
    }
  });

  it('runs in the real racing direction', () => {
    for (const track of all()) {
      const clockwise = signedArea(track) > 0;
      assert.equal(clockwise ? 'clockwise' : 'anticlockwise', track.info!.direction, track.id);
    }
  });

  it('starts on the start/finish straight', () => {
    for (const track of all()) {
      // No corner within 60 m of the line: the grid sits on a straight.
      assert.ok(bendAround(track, 0, 60) < 1 / 200, `${track.id}: radius ${(1 / bendAround(track, 0, 60)).toFixed(0)} m at the line`);
    }
  });

  it('has corners an F1 car can turn, edges that never fold and slopes no steeper than Eau Rouge', () => {
    for (const track of all()) {
      const report = inspectTrack(track);
      assert.ok(report.ok, `${track.id}: ${JSON.stringify(report)}`);
      // Both edges always move forwards: an edge folding over itself would run backwards.
      for (let i = 0; i < track.n; i++) {
        const j = (i + 1) % track.n;
        const left = (track.lx[j] - track.lx[i]) * track.tx[i] + (track.ly[j] - track.ly[i]) * track.ty[i];
        const right = (track.rx[j] - track.rx[i]) * track.tx[i] + (track.ry[j] - track.ry[i]) * track.ty[i];
        assert.ok(left > 0 && right > 0, `${track.id}: edge folds at ${(i * track.spacing).toFixed(0)} m`);
      }
    }
  });

  it('keeps the tightest hairpins tight: Monaco is around 13 m on the centreline', () => {
    const monaco = inspectTrack(trackById('monaco')).minRadius;
    assert.ok(monaco > 10 && monaco < 15, `Monaco hairpin ${monaco.toFixed(1)} m`);
  });

  it('climbs and falls as much as the real circuits (within 35 %)', () => {
    for (const track of all()) {
      const relief = track.maxZ - track.minZ;
      const known = knownRelief[track.id];
      assert.ok(Math.abs(relief / known - 1) <= 0.35, `${track.id}: ${relief.toFixed(1)} m against ~${known} m`);
    }
    // Spa's Eau Rouge-Raidillon is the steepest climb of all.
    const steepest = all().reduce((a, b) => (inspectTrack(a).maxGrade > inspectTrack(b).maxGrade ? a : b));
    assert.equal(steepest.id, 'spa');
  });

  it('is nearly flat in the corners, except for the banked turns of Zandvoort', () => {
    for (const track of all()) {
      const bank = inspectTrack(track).maxBankDeg;
      if (track.id === 'zandvoort') assert.ok(bank > 17 && bank < 20, `Zandvoort banking ${bank.toFixed(1)}°`);
      else assert.ok(bank <= 3.5, `${track.id}: ${bank.toFixed(1)}°`);
    }
    // Turn 3 is a left-hander, so its right edge is the high one.
    const zandvoort = trackById('zandvoort');
    const turn3 = Math.round(915 / zandvoort.spacing);
    assert.ok(deg(zandvoort.bank[turn3]) < -17, `turn 3 at ${deg(zandvoort.bank[turn3]).toFixed(1)}°`);
  });

  it('opens DRS only on straights, a little after the corner exit', () => {
    for (const track of all()) {
      let zones = 0;
      for (let i = 0; i < track.n; i++) {
        if (!track.drs[i]) continue;
        assert.ok(bendAround(track, i, 20) < 1 / 250, `${track.id}: DRS in a bend at ${(i * track.spacing).toFixed(0)} m`);
        if (track.drs[(i - 1 + track.n) % track.n]) continue;
        zones++;
        // The straight already ran for a while before the zone opens.
        assert.ok(bendAround(track, (i - Math.round(40 / track.spacing) + track.n) % track.n, 20) < 1 / 250, `${track.id}: zone at ${(i * track.spacing).toFixed(0)} m`);
      }
      assert.ok(zones >= 1 && zones <= 4, `${track.id}: ${zones} DRS zones`);
    }
  });

  it('has no satellite crest that unloads the car on a fast straight: at least 0.5 g above 250 km/h', () => {
    for (const circuit of circuits) {
      const result = referenceDrive(trackById(circuit.id), defaultConfig, 3);
      assert.ok(result.minVerticalG >= 0.5, `${circuit.id}: ${result.minVerticalG.toFixed(2)} g`);
    }
  });

  it('can be driven by the hand-written reference driver in the F1 car: three laps of each, near pole pace', () => {
    for (const track of all()) {
      const result = referenceDrive(track, defaultConfig, 3);
      assert.equal(result.offAt, null, `${track.id}: left the road at ${result.offAt} m`);
      assert.equal(result.laps.length, 3, `${track.id}: ${result.laps.length} laps`);
      // The flying laps land between 5 % faster and 25 % slower than the approximate pole time:
      // much faster would mean too much grip, much slower too little.
      const flying = Math.min(...result.laps.slice(1));
      const pole = track.info!.poleReference;
      assert.ok(flying > pole * 0.95 && flying < pole * 1.25, `${track.id}: ${flying.toFixed(1)} s against a ${pole} s pole`);
    }
  });

  it('never winds the heading past the range the maths is swept over: under ten turns in three laps', () => {
    for (const track of all()) {
      const result = referenceDrive(track, defaultConfig, 3);
      assert.ok(Math.abs(result.car.heading) < 64, `${track.id}: heading ${result.car.heading.toFixed(1)} rad`);
    }
  });
});
