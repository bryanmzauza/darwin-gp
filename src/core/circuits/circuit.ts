import { hypot } from '../fmath';
import { buildTrack, type CircuitInfo, type ControlPoint, type Track } from '../track';

/**
 * A real circuit as stored in this folder. The files next to this one are written by
 * `npm run import:circuits` (scripts/import-circuits.ts): change the importer's settings and run
 * it again rather than editing them by hand.
 */
export interface CircuitData {
  info: CircuitInfo;
  /** Where the elevation comes from: the digital elevation model used, or 'manual'. */
  elevation: string;
  /**
   * Corners banked beyond the automatic tilt: [from, to] in metres from the start/finish line,
   * and the extra degrees, inwards.
   */
  banking: ReadonlyArray<readonly [number, number, number]>;
  /**
   * Centreline from the start/finish line in the racing direction, one point every ~5 m, in
   * centimetres: x (east), y (south) and the elevation above the lowest point of the lap. The
   * first point is absolute. After it come, for each point, how much the step in x and y changed
   * from the previous step (small numbers: steps are all ~5 m long and bend only in corners)
   * and the change in elevation.
   */
  points: readonly number[];
}

/** Real circuits are nearly flat in the corners: 1° to 3° of tilt, more the tighter the corner. */
const AUTO_BANK_DEG = 3;

export function buildCircuit(data: CircuitData): Track {
  const { info, banking, points } = data;
  const camberAt = (s: number) => {
    for (const [from, to, degrees] of banking) if (s >= from && s <= to) return degrees;
    return 0;
  };
  let [x, y, z] = points;
  let dx = 0;
  let dy = 0;
  let s = 0;
  const control: ControlPoint[] = [[x / 100, y / 100, z / 100, camberAt(0)]];
  for (let i = 3; i < points.length; i += 3) {
    dx += points[i];
    dy += points[i + 1];
    x += dx;
    y += dy;
    z += points[i + 2];
    s += hypot(dx, dy) / 100;
    control.push([x / 100, y / 100, z / 100, camberAt(s)]);
  }
  return buildTrack(info.id, info.name, control, { halfWidth: info.width / 2, maxAutoBankDeg: AUTO_BANK_DEG, info });
}
