import type { GhostPose } from '../core/ghost';
import type { Track } from '../core/track';
import { colors, FONT } from './canvas';
import type { CrashMarks } from './crashMarks';

/** World (map) coordinates to CSS pixels. */
export type ToScreen = (x: number, y: number) => readonly [number, number];

/** What the maps show besides the race now running. */
export interface MapExtras {
  /**
   * Where cars left the race in the last generations; null while a saved driver is watched: the
   * marks are the training's, and that driver races alone.
   */
  crashes: CrashMarks | null;
  /** The generation racing now: the marks age from it. */
  generation: number;
  /** Where the ghost car is now; null while there is none to show. */
  ghost: GhostPose | null;
}

/**
 * The ghost car as a hollow ring, so the car in focus drawn over it stays readable. Drawn in map
 * coordinates through the context's current transform, so `radius` and `width` are in map units.
 */
export function drawGhostMark(ctx: CanvasRenderingContext2D, ghost: GhostPose, radius: number, width: number, stroke: string): void {
  ctx.beginPath();
  ctx.arc(ghost.x, ghost.y, radius, 0, Math.PI * 2);
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

/**
 * The crash marks as red dots, the older the fainter. Drawn in map coordinates through the
 * context's current transform, so `radius` is in map units: each map converts its own pixels.
 * Without marks (`crashes` null) it draws nothing, on either map.
 */
export function drawCrashMarks(ctx: CanvasRenderingContext2D, extras: MapExtras, radius: number): void {
  const { crashes } = extras;
  if (!crashes) return;
  ctx.save();
  ctx.fillStyle = colors.red;
  crashes.forEach(extras.generation, (x, y, alpha) => {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

/** The DRS zones as runs of samples: [first sample, number of samples]. */
export function drsRuns(track: Track): Array<[number, number]> {
  const { n, drs } = track;
  const runs: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (!drs[i] || drs[(i - 1 + n) % n]) continue;
    let len = 0;
    while (len < n && drs[(i + len) % n]) len++;
    runs.push([i, len]);
  }
  return runs;
}

/** Path along the centreline of every DRS zone, in map coordinates. */
export function drsPath(track: Track): Path2D {
  const path = new Path2D();
  for (const [first, len] of drsRuns(track)) {
    for (let k = 0; k <= len; k++) {
      const i = (first + k) % track.n;
      if (k === 0) path.moveTo(track.cx[i], track.cy[i]);
      else path.lineTo(track.cx[i], track.cy[i]);
    }
  }
  return path;
}

/** Unit tangent at sample i, on the screen (map y grows downwards, as the screen's does). */
function tangent(track: Track, i: number): [number, number] {
  return [track.tx[i], track.ty[i]];
}

/**
 * The start/finish line as a chequered bar across the road, `length` pixels long and two
 * squares thick, drawn in screen space so it stays legible however far the map is zoomed out.
 */
export function drawStartLine(ctx: CanvasRenderingContext2D, track: Track, toScreen: ToScreen, length: number): void {
  const [sx, sy] = toScreen(track.cx[0], track.cy[0]);
  const [tx, ty] = tangent(track, 0);
  const cell = Math.max(2, length / 6);
  const columns = Math.round(length / cell);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(ty, tx));
  ctx.fillStyle = colors.ink;
  ctx.fillRect(-cell - 1, (-columns * cell) / 2 - 1, cell * 2 + 2, columns * cell + 2);
  ctx.fillStyle = colors.paper;
  for (let c = 0; c < columns; c++) {
    for (let r = 0; r < 2; r++) {
      if ((c + r) % 2) ctx.fillRect(-cell + r * cell, (-columns * cell) / 2 + c * cell, cell, cell);
    }
  }
  ctx.restore();
}

/** An arrowhead on the track at sample i, pointing the way the cars go. */
export function drawArrow(ctx: CanvasRenderingContext2D, track: Track, toScreen: ToScreen, i: number, size: number, fill: string): void {
  const k = ((i % track.n) + track.n) % track.n;
  const [sx, sy] = toScreen(track.cx[k], track.cy[k]);
  const [tx, ty] = tangent(track, k);
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(ty, tx));
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.7, size * 0.75);
  ctx.lineTo(-size * 0.35, 0);
  ctx.lineTo(-size * 0.7, -size * 0.75);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.5, size * 0.3);
  ctx.strokeStyle = colors.ink;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/** "DRS" beside the start of each zone, on the side of the road away from the middle of the lap. */
export function drawDrsLabels(ctx: CanvasRenderingContext2D, track: Track, toScreen: ToScreen, offset: number, size: number): void {
  const midX = (track.minX + track.maxX) / 2;
  const midY = (track.minY + track.maxY) / 2;
  ctx.save();
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  for (const [first, len] of drsRuns(track)) {
    const i = (first + Math.min(len - 1, Math.round(len * 0.15))) % track.n;
    // Left normal of the direction of travel; flip it to point away from the middle.
    let nx = track.ty[i];
    let ny = -track.tx[i];
    if (nx * (track.cx[i] - midX) + ny * (track.cy[i] - midY) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const [sx, sy] = toScreen(track.cx[i], track.cy[i]);
    const x = sx + nx * offset;
    const y = sy + ny * offset;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(244, 245, 240, 0.9)';
    ctx.strokeText('DRS', x, y);
    ctx.fillStyle = colors.green;
    ctx.fillText('DRS', x, y);
  }
  ctx.restore();
}
