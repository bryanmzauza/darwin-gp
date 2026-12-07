import type { GenerationRecord } from '../core/trainer';
import { colors, FONT, prepare } from './canvas';
import { t } from './i18n';

function niceStep(range: number, targetTicks: number): number {
  const rough = range / targetTicks;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  return (residual > 5 ? 10 : residual > 2 ? 5 : residual > 1 ? 2 : 1) * magnitude;
}

/**
 * Score per generation on a single axis: the record so far and the generation's average.
 * Dashed vertical lines mark where the learning algorithm was swapped. Hovering shows the
 * exact values for that generation.
 */
export class HistoryChart {
  private hover: number | null = null;
  private history: GenerationRecord[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.addEventListener('pointermove', (event) => {
      this.hover = event.offsetX;
      this.draw(this.history);
    });
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.draw(this.history);
    });
  }

  draw(history: GenerationRecord[]): void {
    this.history = history;
    const { ctx, width, height } = prepare(this.canvas);
    ctx.clearRect(0, 0, width, height);
    ctx.font = `13px ${FONT}`;

    const left = 34;
    const right = width - 8;
    const top = 30;
    const bottom = height - 22;

    // Legend: two series, so identity never rests on colour alone.
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const legend = (x: number, color: string, label: string, dashed: boolean) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash(dashed ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x, 10);
      ctx.lineTo(x + 18, 10);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors.ink;
      ctx.fillText(label, x + 24, 10);
      return x + 24 + ctx.measureText(label).width + 16;
    };
    const next = legend(left, colors.purple, t('history.record'), false);
    legend(next, colors.amber, t('history.mean'), true);

    if (history.length === 0) {
      ctx.fillStyle = colors.muted;
      ctx.fillText(t('history.waiting'), left, (top + bottom) / 2);
      return;
    }

    const maxValue = Math.max(10, ...history.map((r) => r.champion));
    const step = niceStep(maxValue, 4);
    const yMax = Math.ceil(maxValue / step) * step;
    const count = history.length;
    const xOf = (i: number) => (count === 1 ? left : left + (i / (count - 1)) * (right - left));
    const yOf = (value: number) => bottom - (Math.max(0, value) / yMax) * (bottom - top);

    // Recessive grid and axis labels.
    ctx.textAlign = 'right';
    ctx.lineWidth = 1;
    for (let value = 0; value <= yMax + 1e-9; value += step) {
      const y = Math.round(yOf(value)) + 0.5;
      ctx.strokeStyle = colors.rule;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.fillStyle = colors.muted;
      ctx.fillText(String(Math.round(value)), left - 6, y);
    }
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(t('history.generation', { n: 1 }), left, height - 5);
    ctx.textAlign = 'right';
    ctx.fillText(t('history.generation', { n: history[count - 1].generation }), right, height - 5);

    // Algorithm swaps.
    ctx.textAlign = 'left';
    for (let i = 1; i < count; i++) {
      if (history[i].algorithm === history[i - 1].algorithm) continue;
      const x = Math.round(xOf(i)) + 0.5;
      ctx.strokeStyle = colors.muted;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = t(`algo.${history[i].algorithm}.short`);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = colors.muted;
      ctx.fillText(label, Math.min(x + 4, right - labelWidth), top - 4);
    }

    const line = (pick: (r: GenerationRecord) => number, color: string, dashed: boolean) => {
      ctx.beginPath();
      history.forEach((record, i) => {
        if (i === 0) ctx.moveTo(xOf(i), yOf(pick(record)));
        else ctx.lineTo(xOf(i), yOf(pick(record)));
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.setLineDash(dashed ? [4, 3] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      if (count === 1) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(xOf(0), yOf(pick(history[0])), 4, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    line((r) => r.mean, colors.amber, true);
    line((r) => r.champion, colors.purple, false);

    // Hover read-out.
    if (this.hover !== null && this.hover >= left - 6 && this.hover <= right + 6) {
      const ratio = count === 1 ? 0 : (this.hover - left) / (right - left);
      const i = Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
      const record = history[i];
      const x = Math.round(xOf(i)) + 0.5;
      ctx.strokeStyle = colors.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      for (const [value, color] of [
        [record.mean, colors.amber],
        [record.champion, colors.purple],
      ] as const) {
        ctx.beginPath();
        ctx.arc(x, yOf(value), 4, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = colors.paper;
        ctx.stroke();
      }
      const text = t('history.hover', { n: record.generation, record: record.champion.toFixed(0), mean: record.mean.toFixed(0) });
      const textWidth = ctx.measureText(text).width + 12;
      const boxX = Math.max(left, Math.min(right - textWidth, x - textWidth / 2));
      ctx.fillStyle = colors.ink;
      ctx.fillRect(boxX, bottom - 22, textWidth, 20);
      ctx.fillStyle = colors.paper;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, boxX + 6, bottom - 12);
    }
  }
}
