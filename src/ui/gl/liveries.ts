/**
 * Paint schemes in the spirit of the current grid: two or three colours each, laid out by a few
 * sweeping lines, with no lettering of any kind. `car.id` picks one, so a car keeps its colours
 * from generation to generation.
 *
 * Colours are sRGB (as a designer would pick them); the shader linearises them. Where a part's
 * colour is a "slot": 0 is bare carbon, 1 primary, 2 secondary, 3 detail.
 */
type RGB = readonly [number, number, number];

interface Livery {
  primary: RGB;
  secondary: RGB;
  detail: RGB;
  /**
   * Bodywork below the line y = splitY + splitSlope · x (car metres, x forward) takes
   * `lowerSlot`: the dark lower flanks most cars have.
   */
  splitY: number;
  splitSlope: number;
  lowerSlot: number;
  /** A stripe of half-width `bandWidth` around y = bandY + bandSlope · x, in `bandSlot`. */
  bandY: number;
  bandSlope: number;
  bandWidth: number;
  bandSlot: number;
  /** Nose tip, front and rear wing elements, wing endplates, halo and airbox. */
  noseSlot: number;
  wingSlot: number;
  endplateSlot: number;
  accentSlot: number;
}

const WHITE: RGB = [0.94, 0.94, 0.95];
const BLACK: RGB = [0.07, 0.07, 0.08];

export const LIVERIES: readonly Livery[] = [
  // Racing red, black flanks, a thin white sweep.
  { primary: [0.74, 0.02, 0.03], secondary: WHITE, detail: BLACK, splitY: 0.3, splitSlope: 0.05, lowerSlot: 0, bandY: 0.36, bandSlope: 0.05, bandWidth: 0.018, bandSlot: 2, noseSlot: 1, wingSlot: 1, endplateSlot: 1, accentSlot: 1 },
  // Matt midnight blue with a red sweep and a yellow nose.
  { primary: [0.11, 0.14, 0.32], secondary: [0.86, 0.1, 0.16], detail: [1.0, 0.8, 0.02], splitY: 0.2, splitSlope: 0, lowerSlot: 1, bandY: 0.42, bandSlope: -0.07, bandWidth: 0.04, bandSlot: 2, noseSlot: 3, wingSlot: 1, endplateSlot: 2, accentSlot: 1 },
  // Silver over black with a teal pinstripe.
  { primary: [0.74, 0.76, 0.79], secondary: [0.08, 0.08, 0.09], detail: [0.0, 0.8, 0.72], splitY: 0.45, splitSlope: 0.1, lowerSlot: 2, bandY: 0.47, bandSlope: 0.1, bandWidth: 0.016, bandSlot: 3, noseSlot: 1, wingSlot: 0, endplateSlot: 3, accentSlot: 2 },
  // Papaya orange, anthracite flanks, sky-blue accents.
  { primary: [1.0, 0.5, 0.04], secondary: [0.13, 0.14, 0.16], detail: [0.24, 0.7, 0.96], splitY: 0.34, splitSlope: 0.06, lowerSlot: 2, bandY: 0.37, bandSlope: 0.06, bandWidth: 0.018, bandSlot: 3, noseSlot: 1, wingSlot: 1, endplateSlot: 2, accentSlot: 1 },
  // Deep racing green with lime.
  { primary: [0.0, 0.34, 0.29], secondary: [0.78, 0.95, 0.12], detail: BLACK, splitY: 0.28, splitSlope: 0.0, lowerSlot: 3, bandY: 0.33, bandSlope: 0.03, bandWidth: 0.022, bandSlot: 2, noseSlot: 1, wingSlot: 1, endplateSlot: 2, accentSlot: 1 },
  // Pink over blue.
  { primary: [0.96, 0.44, 0.7], secondary: [0.02, 0.3, 0.78], detail: WHITE, splitY: 0.4, splitSlope: -0.08, lowerSlot: 2, bandY: 0.42, bandSlope: -0.08, bandWidth: 0.014, bandSlot: 3, noseSlot: 2, wingSlot: 2, endplateSlot: 1, accentSlot: 2 },
  // Navy with an electric-blue lower half.
  { primary: [0.03, 0.12, 0.4], secondary: [0.0, 0.62, 0.95], detail: WHITE, splitY: 0.38, splitSlope: 0.12, lowerSlot: 2, bandY: 0.4, bandSlope: 0.12, bandWidth: 0.016, bandSlot: 3, noseSlot: 2, wingSlot: 1, endplateSlot: 2, accentSlot: 1 },
  // White and navy with a red stripe.
  { primary: WHITE, secondary: [0.1, 0.18, 0.55], detail: [0.88, 0.1, 0.15], splitY: 0.36, splitSlope: 0.08, lowerSlot: 2, bandY: 0.385, bandSlope: 0.08, bandWidth: 0.018, bandSlot: 3, noseSlot: 2, wingSlot: 2, endplateSlot: 3, accentSlot: 2 },
  // Black with a neon-green sweep.
  { primary: [0.08, 0.08, 0.09], secondary: [0.33, 0.95, 0.2], detail: WHITE, splitY: 0.2, splitSlope: 0, lowerSlot: 1, bandY: 0.44, bandSlope: -0.05, bandWidth: 0.035, bandSlot: 2, noseSlot: 2, wingSlot: 2, endplateSlot: 2, accentSlot: 1 },
  // White, black flanks, red accents.
  { primary: WHITE, secondary: [0.08, 0.08, 0.09], detail: [0.86, 0.08, 0.1], splitY: 0.33, splitSlope: 0.0, lowerSlot: 2, bandY: 0.355, bandSlope: 0.0, bandWidth: 0.02, bandSlot: 3, noseSlot: 3, wingSlot: 2, endplateSlot: 3, accentSlot: 2 },
  // Yellow and black.
  { primary: [0.98, 0.8, 0.05], secondary: [0.08, 0.08, 0.09], detail: WHITE, splitY: 0.32, splitSlope: 0.05, lowerSlot: 2, bandY: 0.345, bandSlope: 0.05, bandWidth: 0.014, bandSlot: 3, noseSlot: 2, wingSlot: 2, endplateSlot: 1, accentSlot: 2 },
];

/** vec4s per scheme in the shader's livery table. */
export const LIVERY_VEC4S = 6;

/** The table the shaders read: per scheme, three colours then the pattern numbers. */
export function liveryTable(): Float32Array {
  const out = new Float32Array(LIVERIES.length * LIVERY_VEC4S * 4);
  LIVERIES.forEach((l, i) => {
    out.set(
      [
        ...l.primary, 0,
        ...l.secondary, 0,
        ...l.detail, 0,
        l.splitY, l.splitSlope, l.bandY, l.bandSlope,
        l.bandWidth, l.noseSlot, l.lowerSlot, l.bandSlot,
        l.wingSlot, l.endplateSlot, l.accentSlot, 0,
      ],
      i * LIVERY_VEC4S * 4,
    );
  });
  return out;
}

export function liveryOf(carId: number): number {
  return carId % LIVERIES.length;
}
