import type { GenerationRecord } from '../core/trainer';
import { colors, prepare } from './canvas';

/**
 * The record score drawn as `buckets` points at most. A long run is cut into that many stretches
 * of generations in a row, and each stretch gives its best record, so a peak never falls between
 * two points. With fewer generations than points, each generation is a point.
 */
export function sparkPoints(history: readonly GenerationRecord[], buckets: number): number[] {
  const n = history.length;
  const b = Math.min(buckets, n);
  const points: number[] = [];
  for (let k = 0; k < b; k++) {
    const end = Math.floor(((k + 1) * n) / b);
    let best = -Infinity;
    for (let i = Math.floor((k * n) / b); i < end; i++) best = Math.max(best, history[i].champion);
    points.push(best);
  }
  return points;
}

/** Room left around the line, in CSS pixels, so its 2 px stroke and the end dot are not clipped. */
const PAD = 3;

/**
 * The record of every generation in a header-sized line: as many points as the canvas is wide in
 * CSS pixels, purple like the record in the full chart. The vertical axis runs from the lowest
 * value shown to the highest, since the score starts out negative.
 */
export class Sparkline {
  constructor(private readonly canvas: HTMLCanvasElement) {}

  draw(history: readonly GenerationRecord[]): void {
    const { ctx, width, height } = prepare(this.canvas);
    ctx.clearRect(0, 0, width, height);
    const points = sparkPoints(history, Math.floor(width));
    if (points.length === 0) return;

    const low = Math.min(...points);
    const high = Math.max(...points);
    const left = PAD;
    const right = width - PAD;
    const top = PAD;
    const bottom = height - PAD;
    // A record that has not moved: a level line through the middle. A single generation draws no
    // line at all, only the dot at the right end.
    const yOf = (value: number) => (high === low ? (top + bottom) / 2 : bottom - ((value - low) / (high - low)) * (bottom - top));
    const xOf = (i: number) => (points.length === 1 ? right : left + (i / (points.length - 1)) * (right - left));

    ctx.beginPath();
    points.forEach((value, i) => (i === 0 ? ctx.moveTo(xOf(i), yOf(value)) : ctx.lineTo(xOf(i), yOf(value))));
    ctx.strokeStyle = colors.purple;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    // A dot on the newest end, so that even a flat line reads as running from then to now.
    const last = points.length - 1;
    ctx.fillStyle = colors.purple;
    ctx.beginPath();
    ctx.arc(xOf(last), yOf(points[last]), 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
