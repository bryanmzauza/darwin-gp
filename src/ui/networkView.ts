import type { SimConfig } from '../core/config';
import { weightHiddenOutput, weightInputHidden, type NetShape } from '../core/network';
import { inputKeys, OUTPUT_KEYS, type Car } from '../core/simulation';
import { alphaRamp, colors, FONT, liveryColors, pick, prepare, steerText } from './canvas';
import { inputLabel, outputLabel, t, type TextKey } from './i18n';

/** Diverging pair, tuned for the asphalt background: blue pushes up, orange pushes down. */
const POSITIVE = '122, 170, 255';
const NEGATIVE = '255, 152, 92';
/** Links are drawn in a few strengths per sign, one stroke per strength. */
const LEVELS = 12;
const LINK = [alphaRamp(POSITIVE, 0.12, 0.95, LEVELS), alphaRamp(NEGATIVE, 0.12, 0.95, LEVELS)];
const NODE = [alphaRamp(POSITIVE, 0, 1, 21), alphaRamp(NEGATIVE, 0, 1, 21)];

interface Group {
  name: TextKey;
  count: number;
}

/**
 * The inputs in the order the simulation feeds them (see `inputCount` in the core): the rays, where
 * the car sits on the road, what the driver feels in the seat and the wheel, the track map, and
 * the car's own dashboard.
 */
function inputGroups(cfg: SimConfig, inputs: number): Group[] {
  const groups: Group[] = [
    { name: 'net.group.vision', count: cfg.rayAngles.length },
    { name: 'net.group.position', count: 2 },
    { name: 'net.group.body', count: 6 },
    { name: 'net.group.map', count: cfg.mapAhead.length - 1 + 2 },
    { name: 'net.group.car', count: 3 },
  ];
  return groups.reduce((sum, g) => sum + g.count, 0) === inputs ? groups : [{ name: 'net.group.inputs', count: inputs }];
}

/**
 * Live picture of the network of the car in focus. Each link is drawn with the signal it is
 * carrying right now (weight × activation): blue pushes the next neuron up, orange pushes it
 * down, and links that are doing nothing at this instant fade out. The inputs are grouped by what
 * kind of sense they are, and the outputs show what they ask of the car.
 */
export class NetworkView {
  private width = 0;
  private height = 0;
  private shape: NetShape | null = null;
  private groups: Group[] = [];
  /**
   * Layout, rebuilt when the canvas size, the network shape or the language changes: the labels
   * decide how much room the left column takes.
   */
  private inputLabels: string[] = [];
  private outputLabels: string[] = [];
  private font = 12;
  private inputX = 0;
  private hiddenX = 0;
  private outputX = 0;
  private inputY = new Float32Array(0);
  private hiddenY = new Float32Array(0);
  private outputY = new Float32Array(0);
  private groupY = new Float32Array(0);
  private radius = 4;
  /** Strength bucket of every link this frame: −1 for silent, else sign · LEVELS + level. */
  private bucket = new Int8Array(0);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cfg: SimConfig,
  ) {}

  /** Lays the view out again on the next frame, for labels in another language. */
  relayout(): void {
    this.shape = null;
  }

  private layout(ctx: CanvasRenderingContext2D, width: number, height: number, shape: NetShape): void {
    this.width = width;
    this.height = height;
    this.shape = shape;
    this.groups = inputGroups(this.cfg, shape.inputs);
    const keys = inputKeys(this.cfg);
    this.inputLabels = Array.from({ length: shape.inputs }, (_, i) => (keys[i] ? inputLabel(keys[i]) : t('net.input', { n: i + 1 })));
    this.outputLabels = Array.from({ length: shape.outputs }, (_, k) =>
      OUTPUT_KEYS[k] ? outputLabel(OUTPUT_KEYS[k]) : t('net.output', { n: k + 1 }),
    );
    const pad = 12;
    const top = 40;
    const bottom = height - 30;
    // Rows: one per input, a little less for each group's heading, a little air between groups.
    const units = shape.inputs + this.groups.length * 0.85 + (this.groups.length - 1) * 0.35;
    const pitch = Math.min(22, (bottom - top) / units);
    this.font = Math.max(10.5, Math.min(13, pitch * 0.8));
    this.radius = Math.max(2.8, Math.min(5, pitch * 0.3));

    ctx.font = `${this.font}px ${FONT}`;
    let labelWidth = 0;
    for (const label of this.inputLabels) labelWidth = Math.max(labelWidth, ctx.measureText(label).width);
    ctx.font = `600 12px ${FONT}`;
    let outputWidth = ctx.measureText('000 km/h').width;
    for (const label of this.outputLabels) outputWidth = Math.max(outputWidth, ctx.measureText(label).width);
    this.inputX = pad + labelWidth + 10;
    this.outputX = width - pad - outputWidth - 13;
    this.hiddenX = (this.inputX + this.outputX) / 2;

    // Centre the rows in the space they need.
    let y = top + (bottom - top - units * pitch) / 2;
    this.inputY = new Float32Array(shape.inputs);
    this.groupY = new Float32Array(this.groups.length);
    let i = 0;
    this.groups.forEach((group, g) => {
      if (g > 0) y += pitch * 0.35;
      this.groupY[g] = y + pitch * 0.6;
      y += pitch * 0.85;
      for (let k = 0; k < group.count; k++, i++) {
        this.inputY[i] = y + pitch / 2;
        y += pitch;
      }
    });
    const first = this.inputY[0];
    const last = this.inputY[shape.inputs - 1];
    this.hiddenY = Float32Array.from({ length: shape.hidden }, (_, j) => first + ((j + 0.5) / shape.hidden) * (last - first));
    const middle = (first + last) / 2;
    const apart = Math.min(110, (last - first) / 3);
    this.outputY = Float32Array.from({ length: shape.outputs }, (_, k) => middle + (k - (shape.outputs - 1) / 2) * apart);
    this.bucket = new Int8Array(shape.inputs * shape.hidden + shape.hidden * shape.outputs);
  }

  /** `followed`: the car was picked in the timing tower, so the heading must not call it the leader. */
  draw(car: Car, shape: NetShape, followed: boolean): void {
    const { ctx, width, height } = prepare(this.canvas);
    const s = this.shape;
    if (width !== this.width || height !== this.height || !s || s.inputs !== shape.inputs || s.hidden !== shape.hidden || s.outputs !== shape.outputs) {
      this.layout(ctx, width, height, shape);
    }
    ctx.fillStyle = colors.asphalt;
    ctx.fillRect(0, 0, width, height);
    const pad = 12;

    // Heading: whose brain this is, with the car's colours.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.fillText(t(followed ? 'net.titleFollowed' : 'net.title'), pad, 22);
    const name = t('net.car', { n: car.id + 1 });
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = colors.paper;
    ctx.fillText(name, width - pad, 22);
    const livery = liveryColors(car.id);
    const chipX = width - pad - ctx.measureText(name).width - 18;
    ctx.fillStyle = livery.primary;
    ctx.fillRect(chipX, 11, 11, 13);
    ctx.fillStyle = livery.secondary;
    ctx.fillRect(chipX, 20, 11, 4);

    // Group headings with a rule out to the nodes.
    ctx.font = `600 10.5px ${FONT}`;
    ctx.textAlign = 'left';
    this.groups.forEach((group, g) => {
      const y = this.groupY[g];
      const name = t(group.name);
      ctx.fillStyle = colors.dim;
      ctx.fillText(name, pad, y);
      const end = pad + ctx.measureText(name).width + 6;
      ctx.fillStyle = colors.faint;
      ctx.fillRect(end, Math.round(y - 4), this.inputX - end, 1);
    });

    this.drawLinks(ctx, car, shape);

    for (let i = 0; i < shape.inputs; i++) this.node(ctx, this.inputX, this.inputY[i], car.inputs[i], this.radius);
    for (let j = 0; j < shape.hidden; j++) this.node(ctx, this.hiddenX, this.hiddenY[j], car.hidden[j], this.radius + 0.8);
    for (let k = 0; k < shape.outputs; k++) this.node(ctx, this.outputX, this.outputY[k], car.outputs[k], 7);

    ctx.font = `${this.font}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(244, 245, 240, 0.8)';
    for (let i = 0; i < shape.inputs; i++) ctx.fillText(this.inputLabels[i], this.inputX - 9, this.inputY[i]);

    // Outputs, with what they ask of the car right now.
    ctx.textAlign = 'left';
    const steer = car.outputs[0];
    const target = ((car.outputs[1] + 1) / 2) * this.cfg.maxTargetSpeed * 3.6;
    const meaning = [steerText(steer), `${Math.round(target)} km/h`];
    for (let k = 0; k < shape.outputs; k++) {
      const x = this.outputX + 12;
      ctx.font = `600 12px ${FONT}`;
      ctx.fillStyle = colors.paper;
      ctx.fillText(this.outputLabels[k], x, this.outputY[k] - 7);
      ctx.font = `12px ${FONT}`;
      ctx.fillStyle = colors.dim;
      ctx.fillText(meaning[k] ?? '', x, this.outputY[k] + 8);
    }

    // Legend.
    ctx.textBaseline = 'alphabetic';
    const legendY = height - 11;
    ctx.font = `11px ${FONT}`;
    let x = pad;
    for (const [rgb, label] of [
      [POSITIVE, t('net.excites')],
      [NEGATIVE, t('net.inhibits')],
    ] as const) {
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.fillRect(x, legendY - 4, 14, 2);
      ctx.fillStyle = colors.dim;
      ctx.fillText(label, x + 19, legendY);
      x += 19 + ctx.measureText(label).width + 14;
    }
    ctx.textAlign = 'right';
    ctx.fillText(`${shape.inputs} → ${shape.hidden} → ${shape.outputs}`, width - pad, legendY);
  }

  /** Every link, bucketed by sign and strength so that each bucket is a single stroke. */
  private drawLinks(ctx: CanvasRenderingContext2D, car: Car, shape: NetShape): void {
    const { inputs, hidden, outputs } = shape;
    const bucket = this.bucket;
    const assign = (n: number, signal: number) => {
      const strength = Math.min(1, Math.abs(signal));
      bucket[n] = strength < 0.02 ? -1 : (signal > 0 ? 0 : LEVELS) + Math.round(strength * (LEVELS - 1));
    };
    let n = 0;
    for (let i = 0; i < inputs; i++) {
      for (let j = 0; j < hidden; j++) assign(n++, weightInputHidden(car.genome, shape, i, j) * car.inputs[i]);
    }
    for (let j = 0; j < hidden; j++) {
      for (let k = 0; k < outputs; k++) assign(n++, weightHiddenOutput(car.genome, shape, j, k) * car.hidden[j]);
    }

    const firstLayer = inputs * hidden;
    for (let b = 0; b < LEVELS * 2; b++) {
      const level = b % LEVELS;
      ctx.beginPath();
      let any = false;
      for (let m = 0; m < bucket.length; m++) {
        if (bucket[m] !== b) continue;
        any = true;
        if (m < firstLayer) {
          ctx.moveTo(this.inputX, this.inputY[Math.floor(m / hidden)]);
          ctx.lineTo(this.hiddenX, this.hiddenY[m % hidden]);
        } else {
          const r = m - firstLayer;
          ctx.moveTo(this.hiddenX, this.hiddenY[Math.floor(r / outputs)]);
          ctx.lineTo(this.outputX, this.outputY[r % outputs]);
        }
      }
      if (!any) continue;
      ctx.strokeStyle = LINK[b < LEVELS ? 0 : 1][level];
      ctx.lineWidth = 0.5 + (level / (LEVELS - 1)) * 2;
      ctx.stroke();
    }
  }

  private node(ctx: CanvasRenderingContext2D, x: number, y: number, value: number, radius: number): void {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = colors.asphalt;
    ctx.fill();
    ctx.fillStyle = pick(NODE[value > 0 ? 0 : 1], Math.abs(value), 0, 1);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(244, 245, 240, 0.7)';
    ctx.stroke();
  }
}
