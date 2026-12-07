import { circuitData } from './circuits';
import { buildCircuit } from './circuits/circuit';
import { cos, sin } from './fmath';
import { createRng } from './rng';
import { buildTrack, inspectTrack, type CircuitInfo, type ControlPoint, type Track } from './track';

/** The real circuits, in the order the menus list them. */
export const circuits: CircuitInfo[] = circuitData.map((data) => data.info);

/** The circuit the page opens on. */
export const DEFAULT_TRACK_ID = 'interlagos';

const built = new Map<string, Track>();

/** A real circuit, built the first time it is asked for. */
function circuitTrack(id: string): Track | undefined {
  let track = built.get(id);
  if (!track) {
    const data = circuitData.find((c) => c.info.id === id);
    if (!data) return undefined;
    track = buildCircuit(data);
    built.set(id, track);
  }
  return track;
}

/** Procedural circuits are F1-sized: long enough for real straights, short enough to learn on. */
const MIN_LENGTH = 3000;
const MAX_LENGTH = 5000;
/**
 * Their tightest corner is a fair F1 hairpin. Real circuits may go down to MIN_TURN_RADIUS; a
 * random kink that tight would be a trap rather than a corner anyone designed.
 */
const MIN_RADIUS = 15;

/**
 * Procedural circuit: control points scattered around an ellipse with random radii, a rolling
 * elevation profile made of a few random waves, and random banking (sometimes off-camber).
 * The same seed always gives the same circuit, so "train on one, test on another" is repeatable.
 */
export function generateTrack(seed: number): Track {
  for (let attempt = 0; attempt < 80; attempt++) {
    const rng = createRng(seed * 7919 + attempt * 104729 + 1);
    const corners = 11 + rng.int(6);
    const amplitudes = [4 + rng.next() * 16, 1 + rng.next() * 5, rng.next() * 2];
    const phases = amplitudes.map(() => rng.next() * Math.PI * 2);
    const offCamber = rng.next() < 0.5 ? rng.int(corners) : -1;
    const points: ControlPoint[] = [];
    for (let i = 0; i < corners; i++) {
      const angle = ((i + (rng.next() - 0.5) * 0.5) / corners) * Math.PI * 2;
      const radius = 540 * (0.45 + 0.55 * rng.next());
      const f = i / corners;
      let z = 0;
      amplitudes.forEach((amplitude, k) => (z += amplitude * sin(2 * Math.PI * (k + 1) * f + phases[k])));
      points.push([cos(angle) * radius * 1.5, sin(angle) * radius, z, i === offCamber ? -6 : 0]);
    }
    const track = buildTrack(`seed-${seed}`, `Pista #${seed}`, points, {
      startOnStraight: true,
      maxAutoBankDeg: 1 + rng.next() * 4,
    });
    const report = inspectTrack(track);
    if (track.length >= MIN_LENGTH && track.length <= MAX_LENGTH && report.ok && report.minRadius >= MIN_RADIUS) return track;
  }
  // Extremely unlikely fallback: a plain flat ellipse is always drivable.
  const points: ControlPoint[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    points.push([cos(angle) * 750, sin(angle) * 450]);
  }
  return buildTrack(`seed-${seed}`, `Pista #${seed}`, points, { startOnStraight: true });
}

/** A real circuit by its id, or a procedural one as `seed-<number>`. */
export function trackById(id: string): Track {
  const circuit = circuitTrack(id);
  if (circuit) return circuit;
  const match = /^seed-(\d+)$/.exec(id);
  if (match) return generateTrack(Number(match[1]));
  throw new Error(`Unknown track: ${id}`);
}
