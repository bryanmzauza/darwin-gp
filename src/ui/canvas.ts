import { LIVERIES, liveryOf } from './gl/liveries';
import { getLang, t } from './i18n';

export const FONT = "'Bahnschrift', 'DIN Alternate', 'Roboto Condensed', 'Segoe UI', system-ui, sans-serif";

export const colors = {
  grass: '#b7c4a1',
  asphalt: '#2f3237',
  paper: '#f4f5f0',
  ink: '#1b1f24',
  muted: '#5e6670',
  rule: '#d5d8cf',
  purple: '#6d3fe0',
  purpleOnAsphalt: '#b99cff',
  amber: '#c27a00',
  green: '#1f8f54',
  greenOnAsphalt: '#5fd08e',
  red: '#c9342c',
  redOnAsphalt: '#ff7a70',
  kerb: '#d8372f',
  /** On the dark panels: tiles a shade darker than the asphalt; text and rules fading from dim to faint. */
  tile: '#26292d',
  dim: 'rgba(244, 245, 240, 0.62)',
  faint: 'rgba(244, 245, 240, 0.16)',
  quiet: 'rgba(244, 245, 240, 0.36)',
  /** ERS: deploying is amber, harvesting is cyan. */
  deploy: '#ffc24a',
  harvest: '#5cc8ff',
};

export interface Surface {
  ctx: CanvasRenderingContext2D;
  /** Size in CSS pixels. */
  width: number;
  height: number;
  dpr: number;
}

/** Keeps the canvas backing store matched to its CSS size and returns a context in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement): Surface {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height, dpr };
}

export function formatLap(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return minutes > 0 ? `${minutes}:${rest.toFixed(2).padStart(5, '0')}` : `${rest.toFixed(2)} s`;
}

/** A number with the page language's decimal mark: 3,2 in Portuguese, 3.2 in English. */
export function decimal(value: number, digits: number): string {
  const text = value.toFixed(digits);
  return getLang() === 'pt' ? text.replace('.', ',') : text;
}

/** The steering wheel in words: straight, or how far and which way ("21% right"). */
export function steerText(steer: number): string {
  if (Math.abs(steer) < 0.03) return t('steer.straight');
  return t(steer > 0 ? 'steer.right' : 'steer.left', { n: Math.round(Math.abs(steer) * 100) });
}

type RGB = readonly [number, number, number];

/**
 * A colour scale sampled once into CSS strings, `steps` of them evenly from `from` to `to`.
 * Drawing then picks a string by index instead of building one per element per frame.
 */
export function colorRamp(stops: ReadonlyArray<readonly [number, RGB]>, from: number, to: number, steps: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < steps; i++) {
    const value = from + ((to - from) * i) / (steps - 1);
    let k = 0;
    while (k < stops.length - 2 && value > stops[k + 1][0]) k++;
    const [v0, c0] = stops[k];
    const [v1, c1] = stops[k + 1];
    const t = Math.max(0, Math.min(1, (value - v0) / (v1 - v0)));
    const channel = (j: number) => Math.round(c0[j] + (c1[j] - c0[j]) * t);
    out.push(`rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`);
  }
  return out;
}

/** `rgba()` strings of one colour at `steps` opacities from `min` to `max`. */
export function alphaRamp(rgb: string, min: number, max: number, steps: number): string[] {
  return Array.from({ length: steps }, (_, i) => `rgba(${rgb}, ${(min + ((max - min) * i) / (steps - 1)).toFixed(3)})`);
}

/** Picks from a ramp built over [from, to]. */
export function pick(ramp: readonly string[], value: number, from: number, to: number): string {
  const i = Math.round(((value - from) / (to - from)) * (ramp.length - 1));
  return ramp[i < 0 ? 0 : i >= ramp.length ? ramp.length - 1 : i];
}

const css = (c: RGB) => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;

/** The CSS colours of each paint scheme, so the timing tower can show a car's livery. */
const LIVERY_CSS = LIVERIES.map((l) => ({ primary: css(l.primary), secondary: css(l.secondary) }));

export function liveryColors(carId: number): { primary: string; secondary: string } {
  return LIVERY_CSS[liveryOf(carId)];
}
