import type { Car, Episode } from '../core/simulation';
import type { Track } from '../core/track';
import { colors, prepare } from './canvas';
import { drawArrow, drawCrashMarks, drawGhostMark, drawStartLine, drsRuns, type MapExtras, type ToScreen } from './mapMarks';

/** Whole-lap overview in a corner of the track view, with every car still racing, the ghost, and the car in focus on top. */
export class Minimap {
  constructor(private readonly canvas: HTMLCanvasElement) {}

  draw(track: Track, episode: Episode, focus: Car, extras: MapExtras): void {
    const { ctx, width, height } = prepare(this.canvas);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(244, 245, 240, 0.92)';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

    const scale = Math.min((width - 24) / (track.maxX - track.minX), (height - 24) / (track.maxY - track.minY));
    const ox = width / 2 - ((track.minX + track.maxX) / 2) * scale;
    const oy = height / 2 - ((track.minY + track.maxY) / 2) * scale;

    // The line gets darker where the road is higher, so hills read at a glance.
    const span = Math.max(1, track.maxZ - track.minZ);
    for (let i = 0; i < track.n; i++) {
      const j = (i + 1) % track.n;
      const level = (track.cz[i] - track.minZ) / span;
      const shade = Math.round(150 - level * 120);
      ctx.strokeStyle = `rgb(${shade}, ${shade + 2}, ${shade + 6})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(ox + track.cx[i] * scale, oy + track.cy[i] * scale);
      ctx.lineTo(ox + track.cx[j] * scale, oy + track.cy[j] * scale);
      ctx.stroke();
    }

    // DRS zones in green over the line, then the start line and the direction of the lap.
    ctx.strokeStyle = colors.green;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const [first, len] of drsRuns(track)) {
      ctx.beginPath();
      for (let k = 0; k <= len; k++) {
        const i = (first + k) % track.n;
        if (k === 0) ctx.moveTo(ox + track.cx[i] * scale, oy + track.cy[i] * scale);
        else ctx.lineTo(ox + track.cx[i] * scale, oy + track.cy[i] * scale);
      }
      ctx.stroke();
    }
    ctx.lineCap = 'butt';

    // Where cars left the track lately, under the lap marks and the cars.
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);
    drawCrashMarks(ctx, extras, 2 / scale);
    ctx.restore();

    const toScreen: ToScreen = (x, y) => [ox + x * scale, oy + y * scale];
    drawStartLine(ctx, track, toScreen, 10);
    drawArrow(ctx, track, toScreen, Math.round(track.n * 0.06), 4.5, colors.paper);

    ctx.fillStyle = colors.muted;
    for (const car of episode.cars) {
      if (car === focus || car.status !== 'running') continue;
      ctx.fillRect(ox + car.x * scale - 1.5, oy + car.y * scale - 1.5, 3, 3);
    }
    // The ghost under the car in focus: where the two meet, the car stays readable.
    if (extras.ghost) {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(scale, scale);
      drawGhostMark(ctx, extras.ghost, 4.5 / scale, 1.5 / scale, colors.ink);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(ox + focus.x * scale, oy + focus.y * scale, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.purple;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors.paper;
    ctx.stroke();
  }
}
