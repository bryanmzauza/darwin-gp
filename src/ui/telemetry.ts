import type { SimConfig } from '../core/config';
import type { Car } from '../core/simulation';
import type { Track } from '../core/track';
import { DRS_MIN_SPEED, topSpeed } from '../core/vehicle';
import { colorRamp, colors, decimal, FONT, pick, prepare, steerText } from './canvas';
import { t } from './i18n';

/** Seconds of history in the rolling traces and in the g-g trail. */
const TRACE_SECONDS = 10;
const TRAIL_SECONDS = 0.75;

/** Shift lights: fifteen LEDs, five green, five red, five blue, lit from this engine speed up. */
const LEDS = 15;
const LED_COLORS = ['#4cd47e', '#ff4a3d', '#6f8dff'];
const LED_OFF = '#3b3f46';
const LED_FROM_RPM = 9800;

/** Tyre tread temperature, °C: cold blue, green in the working window, yellow and red above it. */
const TYRE_FROM = 40;
const TYRE_TO = 140;
const TYRE_RAMP = colorRamp(
  [
    [55, [74, 124, 255]],
    [82, [64, 196, 222]],
    [93, [92, 208, 128]],
    [108, [92, 208, 128]],
    [120, [255, 210, 63]],
    [135, [255, 78, 64]],
  ],
  TYRE_FROM,
  TYRE_TO,
  101,
);
/** Brake discs glow like hot metal: dark, dull red, orange, then pale yellow. */
const DISC_FROM = 0;
const DISC_TO = 1200;
const DISC_RAMP = colorRamp(
  [
    [120, [84, 89, 97]],
    [380, [128, 58, 46]],
    [560, [214, 64, 30]],
    [760, [255, 128, 26]],
    [1000, [255, 226, 150]],
  ],
  DISC_FROM,
  DISC_TO,
  61,
);
/** Full scale of the wheel-load bars (N) and of the g circle (g). */
const LOAD_SCALE = 14_000;
/** Smallest plan view of the car, pixels per metre. */
const MIN_PLAN_SCALE = 4;
const G_SCALE = 5;
const G = 9.81;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const box = (): Box => ({ x: 0, y: 0, w: 0, h: 0 });

function place(b: Box, x: number, y: number, w: number, h: number): void {
  b.x = Math.round(x);
  b.y = Math.round(y);
  b.w = Math.round(w);
  b.h = Math.round(h);
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * The telemetry of the car in focus, grouped the way a race engineer's screen is: the driver's
 * inputs over the last seconds, engine and gearbox, aero, energy (ERS and fuel), the four tyres
 * and the brakes on a plan view of the car, the g-g circle, and the lap's elevation profile with
 * the DRS zones and the car's position.
 *
 * Everything sampled per physics step lives in preallocated rings, and every colour is picked
 * from tables built once, so drawing at "Máxima" speed allocates almost nothing per frame.
 */
export class Telemetry {
  private readonly capacity: number;
  private readonly trail: number;
  private readonly speed: Float32Array;
  private readonly throttle: Float32Array;
  private readonly brake: Float32Array;
  private readonly steer: Float32Array;
  private readonly drs: Float32Array;
  private readonly ax: Float32Array;
  private readonly ay: Float32Array;
  private head = 0;
  private count = 0;

  /** Speed that fills the speed trace: the top speed with DRS, rounded up to 20 km/h. */
  private readonly speedScale: number;

  private width = 0;
  private height = 0;
  private narrow = false;
  private readonly traces = box();
  private readonly motor = box();
  private readonly aero = box();
  private readonly energy = box();
  private readonly tyres = box();
  private readonly forces = box();
  private readonly profile = box();
  private readonly tiles = [this.traces, this.motor, this.aero, this.energy, this.tyres, this.forces, this.profile];

  /** Static drawings, rebuilt only when the layout or the track changes. */
  private carOutline: Path2D | null = null;
  private profileTrack: Track | null = null;
  private profileFill: Path2D | null = null;
  private profileLine: Path2D | null = null;
  private drsBands: Path2D | null = null;
  /** Where the widest DRS band starts in the profile, for its label (−1: none wide enough). */
  private drsLabelX = -1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cfg: SimConfig,
  ) {
    this.capacity = Math.round(TRACE_SECONDS / cfg.dt);
    this.trail = Math.round(TRAIL_SECONDS / cfg.dt);
    const ring = () => new Float32Array(this.capacity);
    this.speed = ring();
    this.throttle = ring();
    this.brake = ring();
    this.steer = ring();
    this.drs = ring();
    this.ax = ring();
    this.ay = ring();
    this.speedScale = (Math.ceil((topSpeed(cfg.car, true) * 3.6) / 20) * 20) / 3.6;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
  }

  /** Records one control step of the car in focus. Called once per physics step, so it only copies numbers. */
  push(car: Car): void {
    const i = this.head;
    this.speed[i] = car.speed;
    this.throttle[i] = car.throttle;
    this.brake[i] = car.brake;
    this.steer[i] = car.steer;
    this.drs[i] = car.drs;
    this.ax[i] = car.ax;
    this.ay[i] = car.ay;
    this.head = (i + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  /** Ring index of the sample `age` steps back (0 = newest). */
  private at(age: number): number {
    return (this.head - 1 - age + this.capacity * 2) % this.capacity;
  }

  draw(track: Track, car: Car): void {
    const { ctx, width, height } = prepare(this.canvas);
    if (width !== this.width || height !== this.height) this.layout(width, height);
    if (track !== this.profileTrack) this.buildProfile(track);

    ctx.fillStyle = colors.asphalt;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = colors.tile;
    for (const b of this.tiles) {
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 4);
      ctx.fill();
    }

    this.drawTraces(ctx, this.traces);
    this.drawMotor(ctx, this.motor, car);
    this.drawAero(ctx, this.aero, car, track);
    this.drawEnergy(ctx, this.energy, car);
    this.drawTyres(ctx, this.tyres, car);
    this.drawForces(ctx, this.forces, car);
    this.drawProfile(ctx, this.profile, track, car);
  }

  // ---------- Layout ----------

  /**
   * Wide: one row of tiles over a full-width elevation strip. Narrow (a phone): two columns.
   * The page's stylesheet gives the canvas the height each arrangement needs.
   */
  private layout(width: number, height: number): void {
    this.width = width;
    this.height = height;
    // The stylesheet makes the canvas tall when the page is too narrow for one row of tiles; a
    // very narrow canvas gets two columns whatever its height.
    this.narrow = height >= 480 || width < 520;
    const pad = 8;
    const gap = 8;

    if (!this.narrow) {
      const profileH = clamp(height * 0.22, 54, 70);
      const rowH = height - pad * 2 - gap - profileH;
      place(this.profile, pad, height - pad - profileH, width - pad * 2, profileH);
      // Traces, engine + aero, energy, tyres, g-g: share the width by weight. Every tile but the
      // traces keeps the width its read-outs need; the traces, which only get shorter, give way
      // first, and only below their own minimum does everything shrink together.
      const weights = [1.9, 1.3, 1.0, 1.35, 1.0];
      const minimum = [175, 160, 140, 165, 140];
      const available = width - pad * 2 - gap * 4;
      const total = weights.reduce((a, b) => a + b, 0);
      const widths = weights.map((w, i) => Math.max(minimum[i], (available * w) / total));
      const others = widths[1] + widths[2] + widths[3] + widths[4];
      widths[0] = Math.max(minimum[0], available - others);
      const scale = available / widths.reduce((a, b) => a + b, 0);
      let x = pad;
      const column = (i: number) => {
        const w = widths[i] * scale;
        const left = x;
        x += w + gap;
        return [left, w] as const;
      };
      const [tx, tw] = column(0);
      place(this.traces, tx, pad, tw, rowH);
      const [mx, mw] = column(1);
      const motorH = Math.round(rowH * 0.56);
      place(this.motor, mx, pad, mw, motorH);
      place(this.aero, mx, pad + motorH + gap, mw, rowH - motorH - gap);
      const [ex, ew] = column(2);
      place(this.energy, ex, pad, ew, rowH);
      const [yx, yw] = column(3);
      place(this.tyres, yx, pad, yw, rowH);
      const [gx, gw] = column(4);
      place(this.forces, gx, pad, gw, rowH);
    } else {
      const inner = height - pad * 2 - gap * 4;
      const tracesH = inner * 0.24;
      const engineH = inner * 0.3;
      const tyresH = inner * 0.32;
      const profileH = inner - tracesH - engineH - tyresH;
      const half = (width - pad * 2 - gap) / 2;
      let y = pad;
      place(this.traces, pad, y, width - pad * 2, tracesH);
      y += tracesH + gap;
      const motorH = Math.round(engineH * 0.56);
      place(this.motor, pad, y, half, motorH);
      place(this.aero, pad, y + motorH + gap, half, engineH - motorH);
      place(this.energy, pad + half + gap, y, half, engineH + gap);
      y += engineH + gap * 2;
      place(this.tyres, pad, y, half, tyresH);
      place(this.forces, pad + half + gap, y, half, tyresH);
      y += tyresH + gap;
      place(this.profile, pad, y, width - pad * 2, profileH);
    }
    this.carOutline = null;
    this.profileTrack = null;
  }

  // ---------- Text helpers ----------

  private title(ctx: CanvasRenderingContext2D, b: Box, title: string, note = ''): void {
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'left';
    ctx.fillText(title, b.x + 10, b.y + 17);
    if (note) {
      ctx.font = `11px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(note, b.x + b.w - 10, b.y + 17);
    }
  }

  /** A label on the left and its value on the right, on one line. */
  private reading(ctx: CanvasRenderingContext2D, left: number, right: number, y: number, label: string, value: string, color: string = colors.paper): void {
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = 'right';
    ctx.fillText(value, right, y);
    // The label gives way to the value when a narrow tile cannot hold both at full size.
    const room = right - left - ctx.measureText(value).width - 6;
    ctx.font = `12px ${FONT}`;
    const width = ctx.measureText(label).width;
    if (width > room) ctx.font = `${Math.max(9, Math.floor((12 * room) / width))}px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'left';
    ctx.fillText(label, left, y);
  }

  /** A thin horizontal gauge, filled from the left. */
  private gauge(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, share: number, color: string): void {
    ctx.fillStyle = colors.faint;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * clamp(share, 0, 1), h);
  }

  // ---------- Tiles ----------

  /** Speed, pedals and steering over the last seconds, newest on the right. */
  private drawTraces(ctx: CanvasRenderingContext2D, b: Box): void {
    this.title(ctx, b, t('tele.driver'), t('tele.lastSeconds', { n: TRACE_SECONDS }));
    const left = b.x + 10;
    const right = b.x + b.w - 10;
    const top = b.y + 24;
    const bottom = b.y + b.h - 6;
    const total = bottom - top;
    const speedLane = top + total * 0.42;
    const pedalLane = speedLane + total * 0.3;
    const has = this.count > 0;
    const newest = this.at(0);
    const step = (right - left) / (this.capacity - 1);
    const n = this.count;

    // Speed, with a green band wherever the DRS flap was open. The engine tile shows the speed
    // now; the trace's heading shows the top speed of the window (the end of the last straight).
    let fastest = 0;
    for (let age = 0; age < n; age++) fastest = Math.max(fastest, this.speed[this.at(age)]);
    this.reading(ctx, left, right, top + 11, t('tele.speed'), t('tele.topSpeed', { n: Math.round(fastest * 3.6) }));
    let plotTop = top + 17;
    let plotBottom = speedLane - 4;
    ctx.fillStyle = colors.faint;
    for (let kmh = 100; kmh < this.speedScale * 3.6; kmh += 100) {
      ctx.fillRect(left, Math.round(plotBottom - ((kmh / 3.6) / this.speedScale) * (plotBottom - plotTop)), right - left, 1);
    }
    if (n > 1) {
      ctx.beginPath();
      for (let age = 0; age < n; age++) {
        if (this.drs[this.at(age)] > 0.5) ctx.rect(right - age * step - step, plotBottom - 3, step + 0.5, 3);
      }
      ctx.fillStyle = colors.greenOnAsphalt;
      ctx.fill();
      this.line(ctx, this.speed, n, right, step, plotBottom, (plotBottom - plotTop) / this.speedScale, 0, this.speedScale, colors.paper);
    }

    // Throttle (green line) over brake (red area), both 0–100 %.
    const throttle = has ? this.throttle[newest] : 0;
    const brake = has ? this.brake[newest] : 0;
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = colors.redOnAsphalt;
    const brakeText = `${Math.round(brake * 100)}%`;
    const throttleText = `${Math.round(throttle * 100)}%`;
    ctx.fillText(brakeText, right, speedLane + 11);
    const brakeWidth = ctx.measureText(brakeText).width;
    ctx.fillStyle = colors.dim;
    ctx.fillText('·', right - brakeWidth - 5, speedLane + 11);
    ctx.fillStyle = colors.greenOnAsphalt;
    ctx.fillText(throttleText, right - brakeWidth - 13, speedLane + 11);
    // As in `reading`, the label gives way to the values in a narrow tile.
    const room = right - left - brakeWidth - 13 - ctx.measureText(throttleText).width - 6;
    const label = t('tele.pedals');
    ctx.font = `12px ${FONT}`;
    const labelWidth = ctx.measureText(label).width;
    if (labelWidth > room) ctx.font = `${Math.max(9, Math.floor((12 * room) / labelWidth))}px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'left';
    ctx.fillText(label, left, speedLane + 11);
    plotTop = speedLane + 17;
    plotBottom = pedalLane - 4;
    ctx.fillStyle = colors.faint;
    ctx.fillRect(left, plotBottom, right - left, 1);
    if (n > 1) {
      const h = plotBottom - plotTop;
      ctx.beginPath();
      ctx.moveTo(right, plotBottom);
      for (let age = 0; age < n; age++) ctx.lineTo(right - age * step, plotBottom - this.brake[this.at(age)] * h);
      ctx.lineTo(right - (n - 1) * step, plotBottom);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 122, 112, 0.55)';
      ctx.fill();
      this.line(ctx, this.throttle, n, right, step, plotBottom, h, 0, 1, colors.greenOnAsphalt);
    }

    // Steering, centred: up is right.
    const steer = has ? this.steer[newest] : 0;
    this.reading(ctx, left, right, pedalLane + 11, t('tele.wheel'), steerText(steer));
    plotTop = pedalLane + 17;
    plotBottom = bottom - 2;
    const middle = (plotTop + plotBottom) / 2;
    ctx.fillStyle = colors.faint;
    ctx.fillRect(left, Math.round(middle), right - left, 1);
    if (n > 1) this.line(ctx, this.steer, n, right, step, middle, (plotBottom - plotTop) / 2, -1, 1, colors.purpleOnAsphalt);
  }

  /** One trace from a ring, newest at `right`, values clamped to [min, max] and drawn up from `zero`. */
  private line(
    ctx: CanvasRenderingContext2D,
    ring: Float32Array,
    n: number,
    right: number,
    step: number,
    zero: number,
    scale: number,
    min: number,
    max: number,
    color: string,
  ): void {
    ctx.beginPath();
    for (let age = 0; age < n; age++) {
      const x = right - age * step;
      const y = zero - clamp(ring[this.at(age)], min, max) * scale;
      if (age === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  /** Shift lights, gear and speed. */
  private drawMotor(ctx: CanvasRenderingContext2D, b: Box, car: Car): void {
    const { shiftUpRpm } = this.cfg.car;
    this.title(ctx, b, t('tele.engine'), `${Math.round(car.rpm)} rpm`);
    const left = b.x + 10;
    const right = b.x + b.w - 10;

    const lit = Math.round(clamp((car.rpm - LED_FROM_RPM) / (shiftUpRpm - LED_FROM_RPM), 0, 1) * LEDS);
    const spacing = (right - left) / LEDS;
    const radius = Math.max(1, Math.min(4.5, spacing * 0.36));
    const ledY = b.y + 31;
    for (let i = 0; i < LEDS; i++) {
      ctx.beginPath();
      ctx.arc(left + spacing * (i + 0.5), ledY, radius, 0, Math.PI * 2);
      ctx.fillStyle = i < lit ? LED_COLORS[Math.floor((i * 3) / LEDS)] : LED_OFF;
      ctx.fill();
    }

    // Big numbers, sized to what is left of the tile.
    const space = b.y + b.h - (ledY + radius) - 16;
    const big = Math.round(clamp(space * 0.92, 22, 44));
    const baseline = ledY + radius + 4 + big * 0.86;
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${big}px ${FONT}`;
    ctx.fillStyle = colors.paper;
    ctx.textAlign = 'left';
    ctx.fillText(String(car.gear), left, baseline);
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round(car.speed * 3.6)), right, baseline);
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.fillText('km/h', right, baseline + 13);
    ctx.textAlign = 'left';
    ctx.fillText(t('tele.gear'), left, baseline + 13);
  }

  /** DRS (available, open) and the aerodynamic loads. */
  private drawAero(ctx: CanvasRenderingContext2D, b: Box, car: Car, track: Track): void {
    this.title(ctx, b, t('tele.aero'), t('tele.drag', { n: decimal(car.drag / 1000, 1) }));
    const left = b.x + 10;
    const right = b.x + b.w - 10;
    const canOpen = track.drs[car.index] === 1 && car.vx >= DRS_MIN_SPEED;

    // Left: the pill lights up green when the flap opens, and is outlined in green where it may
    // open (a DRS zone, fast enough). Right: downforce, in newtons and as a multiple of the car's
    // weight (the ratio that makes an F1 corner).
    const pillH = 18;
    const pillW = 42;
    const spare = Math.max(0, b.h - 66) * 0.3;
    const pillY = b.y + 23 + spare;
    ctx.beginPath();
    ctx.roundRect(left + 0.5, pillY + 0.5, pillW, pillH, 3);
    if (car.drs > 0.02) {
      ctx.globalAlpha = 0.35 + 0.65 * car.drs;
      ctx.fillStyle = colors.greenOnAsphalt;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = car.drs > 0.02 || canOpen ? colors.greenOnAsphalt : colors.faint;
    ctx.stroke();
    ctx.font = `700 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = car.drs > 0.5 ? colors.ink : canOpen ? colors.greenOnAsphalt : colors.dim;
    ctx.fillText('DRS', left + pillW / 2 + 0.5, pillY + 13.5);
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = car.drs > 0.5 || canOpen ? colors.greenOnAsphalt : colors.dim;
    ctx.fillText(t(car.drs > 0.5 ? 'tele.drsOpen' : canOpen ? 'tele.drsCanOpen' : 'tele.drsClosed'), left, pillY + pillH + 17);

    const weight = (this.cfg.car.mass + car.fuel) * this.cfg.car.gravity;
    ctx.textAlign = 'right';
    ctx.fillStyle = colors.dim;
    ctx.fillText(t('tele.downforce'), right, pillY + 9);
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = colors.paper;
    ctx.fillText(`${decimal(car.downforce / 1000, 1)} kN`, right, pillY + 23);
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = colors.purpleOnAsphalt;
    ctx.fillText(t('tele.weight', { n: decimal(car.downforce / weight, 1) }), right, pillY + pillH + 17);
  }

  /** ERS battery, the MGU-K deploying or harvesting, and fuel. */
  private drawEnergy(ctx: CanvasRenderingContext2D, b: Box, car: Car): void {
    const { batteryCapacity, ersPower, startFuel } = this.cfg.car;
    this.title(ctx, b, t('tele.energy'));
    const left = b.x + 10;
    const right = b.x + b.w - 10;
    const rows = b.h - 24;
    const rowH = rows / 3;
    let y = b.y + 24 + Math.min(14, rowH * 0.42);

    // Battery: a cell drawn as a battery, filled amber.
    this.reading(ctx, left, right, y, t('tele.battery'), `${decimal(car.battery, 1)} MJ`);
    const cellY = y + 6;
    const cellW = right - left - 4;
    ctx.strokeStyle = colors.dim;
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, cellY + 0.5, cellW, 10);
    ctx.fillStyle = colors.dim;
    ctx.fillRect(left + cellW + 1, cellY + 3, 3, 5);
    ctx.fillStyle = colors.deploy;
    ctx.fillRect(left + 2, cellY + 2, (cellW - 3) * clamp(car.battery / batteryCapacity, 0, 1), 7);

    // MGU-K: one bar from the middle, harvest to the left, deploy to the right, named under it.
    y += rowH;
    const kw = car.ersPower / 1000;
    const deploying = kw > 1;
    const harvesting = kw < -1;
    const flowColor = deploying ? colors.deploy : harvesting ? colors.harvest : colors.dim;
    this.reading(ctx, left, right, y, 'MGU-K', `${Math.round(Math.abs(kw))} kW`, flowColor);
    const barY = y + 6;
    const middle = Math.round((left + right) / 2);
    ctx.fillStyle = colors.faint;
    ctx.fillRect(left, barY, right - left, 6);
    const share = clamp(car.ersPower / ersPower, -1, 1);
    ctx.fillStyle = share > 0 ? colors.deploy : colors.harvest;
    const reach = share * (right - middle);
    ctx.fillRect(Math.min(middle, middle + reach), barY, Math.abs(reach), 6);
    ctx.fillStyle = colors.paper;
    ctx.fillRect(middle, barY - 2, 1, 10);
    ctx.font = `10.5px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = harvesting ? colors.harvest : colors.quiet;
    ctx.fillText(t('tele.harvest'), left, barY + 18);
    ctx.textAlign = 'right';
    ctx.fillStyle = deploying ? colors.deploy : colors.quiet;
    ctx.fillText(t('tele.deploy'), right, barY + 18);

    // Fuel.
    y += rowH;
    this.reading(ctx, left, right, y, t('tele.fuel'), `${decimal(car.fuel, 1)} kg`);
    this.gauge(ctx, left, y + 7, right - left, 6, car.fuel / startFuel, colors.paper);
  }

  /** Plan view of the car: tyres coloured by temperature, with load and wear; brake discs below. */
  private drawTyres(ctx: CanvasRenderingContext2D, b: Box, car: Car): void {
    this.title(ctx, b, t('tele.tyres'));
    // Each tyre's read-out is three lines centred on its axle: keep the front ones under the
    // title and the rear ones over the brake line, and leave room for them at the sides.
    // The front wing (a metre ahead of the axle) also stays clear of the title.
    const last = b.y + b.h - 38;
    // Never below a few pixels per metre, however small the tile: the outline's ellipse refuses a
    // negative radius, and a tile too small for its read-outs is still drawn, only crowded.
    let scale = Math.max(MIN_PLAN_SCALE, Math.min((last - b.y - 24) / 4.6, (b.w - 2 * 62) / 2.1, 28));
    const first = b.y + Math.max(42, 24 + scale);
    scale = Math.max(MIN_PLAN_SCALE, Math.min(scale, (last - first) / 3.6));
    const cx = Math.round(b.x + b.w / 2);
    const frontY = Math.round(first + (last - first - 3.6 * scale) / 2);
    const rearY = frontY + 3.6 * scale;
    const half = 0.8 * scale;

    if (!this.carOutline) this.carOutline = carPlan(scale);
    ctx.save();
    ctx.translate(cx, frontY);
    ctx.fillStyle = 'rgba(244, 245, 240, 0.08)';
    ctx.fill(this.carOutline);
    ctx.strokeStyle = 'rgba(244, 245, 240, 0.34)';
    ctx.lineWidth = 1;
    ctx.stroke(this.carOutline);
    ctx.restore();

    // Tyres at their real proportions, a little wider so their colour reads.
    const tyreH = Math.max(14, 0.72 * scale * 1.05);
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const leftSide = i % 2 === 0;
      const w = Math.max(front ? 8 : 10, (front ? 0.305 : 0.405) * scale * 1.45);
      const x = cx + (leftSide ? -half : half);
      const y = front ? frontY : rearY;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - tyreH / 2, w, tyreH, 2.5);
      ctx.fillStyle = pick(TYRE_RAMP, car.tyreTemp[i], TYRE_FROM, TYRE_TO);
      ctx.fill();

      // Load as a bar beside the tyre, read-outs beyond it.
      const outward = leftSide ? -1 : 1;
      const barX = x + outward * (w / 2 + 4);
      const barH = tyreH + 6;
      const load = clamp(car.wheelLoad[i] / LOAD_SCALE, 0, 1);
      ctx.fillStyle = colors.faint;
      ctx.fillRect(barX - 1.5, y - barH / 2, 3, barH);
      ctx.fillStyle = colors.paper;
      ctx.fillRect(barX - 1.5, y + barH / 2 - barH * load, 3, barH * load);

      const textX = barX + outward * 6;
      ctx.textAlign = leftSide ? 'right' : 'left';
      ctx.font = `600 13px ${FONT}`;
      ctx.fillStyle = colors.paper;
      ctx.fillText(`${Math.round(car.tyreTemp[i])}°`, textX, y - 8);
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = colors.dim;
      ctx.fillText(`${decimal(car.wheelLoad[i] / 1000, 1)} kN`, textX, y + 5);
      ctx.fillText(t('tele.wear', { n: decimal(car.tyreWear[i] * 100, 1) }), textX, y + 17);
    }

    // Brake discs, front and rear, glowing with their temperature.
    const footY = b.y + b.h - 9;
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = colors.dim;
    ctx.fillText(t('tele.brakes'), b.x + 10, footY);
    let x = b.x + b.w - 10;
    ctx.textAlign = 'right';
    for (let k = 1; k >= 0; k--) {
      const temp = car.brakeTemp[k];
      const label = t(k === 0 ? 'tele.front' : 'tele.rear');
      ctx.font = `600 12px ${FONT}`;
      ctx.fillStyle = colors.paper;
      const value = `${Math.round(temp)}°`;
      ctx.fillText(value, x, footY);
      x -= ctx.measureText(value).width + 4;
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = colors.dim;
      ctx.fillText(label, x, footY);
      x -= ctx.measureText(label).width + 9;
      ctx.beginPath();
      ctx.arc(x, footY - 4, 5, 0, Math.PI * 2);
      ctx.fillStyle = pick(DISC_RAMP, temp, DISC_FROM, DISC_TO);
      ctx.fill();
      x -= 16;
    }
  }

  /** The g-g circle: where the tyres' force points, with a short trail. */
  private drawForces(ctx: CanvasRenderingContext2D, b: Box, car: Car): void {
    this.title(ctx, b, t('tele.forces'), `${t(b.w > 165 ? 'tele.vertical' : 'tele.vert')} ${decimal(car.az / G, 1)} g`);
    const top = b.y + 24;
    const bottom = b.y + b.h - 22;
    const radius = Math.max(20, Math.min((b.w - 28) / 2, (bottom - top) / 2));
    const cx = b.x + b.w / 2;
    const cy = (top + bottom) / 2;
    const perG = radius / G_SCALE;

    ctx.strokeStyle = colors.faint;
    ctx.lineWidth = 1;
    for (let g = 1; g <= G_SCALE; g++) {
      ctx.beginPath();
      ctx.arc(cx, cy, g * perG, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'left';
    ctx.fillText('5 g', cx + 3, cy - radius + 10);

    // Right turns to the right; acceleration up, braking down.
    const n = Math.min(this.count, this.trail);
    if (n > 1) {
      ctx.beginPath();
      for (let age = 0; age < n; age++) {
        const k = this.at(age);
        const x = cx + clamp(this.ay[k] / G, -6, 6) * perG;
        const y = cy - clamp(this.ax[k] / G, -6, 6) * perG;
        if (age === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(185, 156, 255, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    const dx = cx + clamp(car.ay / G, -6, 6) * perG;
    const dy = cy - clamp(car.ax / G, -6, 6) * perG;
    ctx.beginPath();
    ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.purpleOnAsphalt;
    ctx.fill();
    ctx.strokeStyle = colors.paper;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Read-outs under the circle: lateral on the left, longitudinal on the right, each label
    // beside its value, in a smaller type when the tile is too narrow for both at full size.
    const footY = b.y + b.h - 8;
    const longitudinal = car.ax / G;
    const latValue = `${decimal(Math.abs(car.ay / G), 1)} g`;
    const longValue = `${decimal(Math.abs(longitudinal), 1)} g`;
    const latLabel = t('tele.lat');
    const longLabel = t(longitudinal < -0.05 ? 'tele.braking' : 'tele.traction');
    ctx.font = `600 12px ${FONT}`;
    const values = ctx.measureText(latValue).width + ctx.measureText(longValue).width;
    let size = 11;
    ctx.font = `${size}px ${FONT}`;
    const labels = ctx.measureText(latLabel).width + ctx.measureText(longLabel).width;
    const room = b.w - 20 - values - 14;
    if (labels > room) size = Math.max(8.5, Math.floor((11 * room) / labels));
    ctx.font = `${size}px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'left';
    ctx.fillText(latLabel, b.x + 10, footY);
    const latX = b.x + 10 + ctx.measureText(latLabel).width + 4;
    ctx.font = `600 12px ${FONT}`;
    const longWidth = ctx.measureText(longValue).width;
    ctx.fillStyle = colors.paper;
    ctx.fillText(latValue, latX, footY);
    ctx.textAlign = 'right';
    ctx.fillText(longValue, b.x + b.w - 10, footY);
    ctx.font = `${size}px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.fillText(longLabel, b.x + b.w - 10 - longWidth - 4, footY);
  }

  /** Elevation along the whole lap, the DRS zones, and where the car in focus is now. */
  private drawProfile(ctx: CanvasRenderingContext2D, b: Box, track: Track, car: Car): void {
    const slope = Math.tan(car.pitch) * 100;
    const slopeText = Math.abs(slope) < 0.8 ? t('tele.flat') : t(slope > 0 ? 'tele.uphill' : 'tele.downhill', { n: Math.abs(slope).toFixed(0) });
    const relief = t('tele.relief', { n: Math.round(track.maxZ - track.minZ) });
    const area = this.profileArea(b);
    const { left, top, width, height } = area;

    // Wide: the labels stand in a column on the left. Narrow: in a row above the profile.
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.fillText(t('tele.profile'), b.x + 10, b.y + 17);
    ctx.font = `600 12px ${FONT}`;
    ctx.fillStyle = colors.paper;
    if (this.narrow) {
      ctx.textAlign = 'right';
      ctx.fillText(slopeText, b.x + b.w - 10, b.y + 17);
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = colors.dim;
      ctx.fillText(relief, b.x + b.w - 10 - ctx.measureText(slopeText).width - 30, b.y + 17);
    } else {
      ctx.fillText(slopeText, b.x + 10, b.y + 33);
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = colors.dim;
      ctx.fillText(relief, b.x + 10, b.y + Math.min(48, b.h - 7));
    }

    ctx.save();
    ctx.translate(left, top);
    ctx.fillStyle = 'rgba(95, 208, 142, 0.16)';
    ctx.fill(this.drsBands!);
    ctx.fillStyle = 'rgba(244, 245, 240, 0.13)';
    ctx.fill(this.profileFill!);
    ctx.strokeStyle = 'rgba(244, 245, 240, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.stroke(this.profileLine!);
    ctx.restore();
    if (this.drsLabelX >= 0) {
      ctx.font = `600 10px ${FONT}`;
      ctx.fillStyle = colors.greenOnAsphalt;
      ctx.textAlign = 'left';
      ctx.fillText('DRS', left + this.drsLabelX + 3, top + 10);
    }

    // A tick per kilometre; the lap starts and ends at the line.
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = colors.dim;
    ctx.textAlign = 'center';
    for (let km = 1; km * 1000 < track.length - 300; km++) {
      const x = Math.round(left + ((km * 1000) / track.length) * width) + 0.5;
      ctx.fillRect(x, top + height, 1, 3);
      ctx.fillText(`${km} km`, x, top + height + 13);
    }

    const span = Math.max(4, track.maxZ - track.minZ);
    const px = left + (car.s / track.length) * width;
    const py = top + height - ((car.z - track.minZ) / span) * height;
    ctx.fillStyle = 'rgba(185, 156, 255, 0.4)';
    ctx.fillRect(Math.round(px), top, 1, height);
    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.purpleOnAsphalt;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors.paper;
    ctx.stroke();
  }

  private profileArea(b: Box): { left: number; top: number; width: number; height: number } {
    if (this.narrow) return { left: b.x + 10, top: b.y + 26, width: b.w - 20, height: b.h - 26 - 17 };
    const left = b.x + 150;
    return { left, top: b.y + 9, width: b.x + b.w - 12 - left, height: b.h - 9 - 17 };
  }

  /** The profile and the DRS bands depend only on the track and the tile, so they are built once. */
  private buildProfile(track: Track): void {
    const { width, height } = this.profileArea(this.profile);
    const span = Math.max(4, track.maxZ - track.minZ);
    const xOf = (i: number) => (i / track.n) * width;
    const yOf = (z: number) => height - ((z - track.minZ) / span) * height;
    const fill = new Path2D();
    const line = new Path2D();
    fill.moveTo(0, height);
    for (let i = 0; i <= track.n; i++) {
      const x = xOf(i);
      const y = yOf(track.cz[i % track.n]);
      fill.lineTo(x, y);
      if (i === 0) line.moveTo(x, y);
      else line.lineTo(x, y);
    }
    fill.lineTo(width, height);
    fill.closePath();

    const bands = new Path2D();
    this.drsLabelX = -1;
    let label = -1;
    let start = -1;
    for (let i = 0; i <= track.n; i++) {
      const open = i < track.n && track.drs[i] === 1;
      if (open && start < 0) start = i;
      if (!open && start >= 0) {
        bands.rect(xOf(start), 0, xOf(i) - xOf(start), height);
        // Label the widest band, where the word fits best.
        if (label < 0 || xOf(i) - xOf(start) > label) {
          label = xOf(i) - xOf(start);
          this.drsLabelX = xOf(start);
        }
        start = -1;
      }
    }
    this.profileFill = fill;
    this.profileLine = line;
    this.drsBands = bands;
    if (label < 24) this.drsLabelX = -1;
    this.profileTrack = track;
  }
}

/** The car seen from above, in metres scaled to pixels, with the front axle at the origin. */
function carPlan(scale: number): Path2D {
  // Half-outline from the nose tip back to the gearbox (x to the side, y towards the rear):
  // a slim nose, the monocoque, sidepods with an undercut, and the coke-bottle taper.
  const half: Array<[number, number]> = [
    [0.06, -1.0], [0.11, -0.55], [0.16, 0.0], [0.22, 0.55], [0.3, 1.0], [0.36, 1.25],
    [0.7, 1.4], [0.74, 1.6], [0.74, 2.3], [0.62, 2.75], [0.4, 3.1], [0.26, 3.45], [0.2, 3.9],
  ];
  const path = new Path2D();
  path.moveTo(0, -1.04 * scale);
  for (const [x, y] of half) path.lineTo(x * scale, y * scale);
  for (let i = half.length - 1; i >= 0; i--) path.lineTo(-half[i][0] * scale, half[i][1] * scale);
  path.closePath();
  // Front wing ahead of the front wheels, rear wing behind the rear axle.
  path.rect(-0.98 * scale, -1.0 * scale, 1.96 * scale, 0.26 * scale);
  path.rect(-0.5 * scale, 3.95 * scale, 1.0 * scale, 0.42 * scale);
  // Cockpit opening.
  path.moveTo(0.17 * scale, 1.45 * scale);
  path.ellipse(0, 1.45 * scale, 0.17 * scale, 0.36 * scale, 0, 0, Math.PI * 2);
  return path;
}
