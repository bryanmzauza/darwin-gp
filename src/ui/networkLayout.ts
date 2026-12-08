import type { SimConfig } from '../core/config';
import type { TextKey } from './i18n';

/**
 * Where the network view puts its input rows, apart from the canvas so that the tests can check
 * it and the pointer can find the row it is over.
 */

export interface InputGroup {
  name: TextKey;
  count: number;
}

/**
 * The inputs in the order the simulation feeds them (see `inputCount` in the core): the rays, where
 * the car sits on the road, what the driver feels in the seat and the wheel, the track map, and
 * the car's own dashboard. A network of another size gets a single group.
 */
export function inputGroups(cfg: SimConfig, inputs: number): InputGroup[] {
  const groups: InputGroup[] = [
    { name: 'net.group.vision', count: cfg.rayAngles.length },
    { name: 'net.group.position', count: 2 },
    { name: 'net.group.body', count: 6 },
    { name: 'net.group.map', count: cfg.mapAhead.length - 1 + 2 },
    { name: 'net.group.car', count: 3 },
  ];
  return groups.reduce((sum, g) => sum + g.count, 0) === inputs ? groups : [{ name: 'net.group.inputs', count: inputs }];
}

/** How many inputs each group of the network view holds, in order. */
export function inputGroupSizes(cfg: SimConfig, inputs: number): number[] {
  return inputGroups(cfg, inputs).map((group) => group.count);
}

/** The centre of every input row, in CSS pixels from the top of the canvas, and the row height. */
export interface InputRows {
  y: Float32Array;
  pitch: number;
}

/** Room above the rows for the view's heading, and below them for its legend. */
const TOP = 40;
const BOTTOM = 30;

/**
 * One row per input, a little less for each group's heading, a little air between groups, centred
 * in the height they need. A row is at most 22 px tall.
 */
export function inputRows(groups: readonly number[], height: number): InputRows {
  const top = TOP;
  const bottom = height - BOTTOM;
  const inputs = groups.reduce((sum, count) => sum + count, 0);
  const units = inputs + groups.length * 0.85 + (groups.length - 1) * 0.35;
  const pitch = Math.min(22, (bottom - top) / units);
  const rows = new Float32Array(inputs);
  let y = top + (bottom - top - units * pitch) / 2;
  let i = 0;
  groups.forEach((count, g) => {
    if (g > 0) y += pitch * 0.35;
    // The group's heading takes this much of a row.
    y += pitch * 0.85;
    for (let k = 0; k < count; k++, i++) {
      rows[i] = y + pitch / 2;
      y += pitch;
    }
  });
  return { y: rows, pitch };
}

/** The input whose row holds height `y` (within half a row of its centre), or null between rows. */
export function inputAtY(rows: InputRows, y: number): number | null {
  const half = rows.pitch / 2;
  for (let i = 0; i < rows.y.length; i++) if (Math.abs(y - rows.y[i]) <= half) return i;
  return null;
}
