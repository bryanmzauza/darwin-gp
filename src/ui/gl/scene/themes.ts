import type { CircuitTheme, Track } from '../../../core/track';
import type { RGB } from './geometry';
import { fbm, ridged } from './noise';

/**
 * Light and air, in linear light (see renderer3d.ts). `sun` is the irradiance on a surface facing
 * the sun; the sky colours are radiance. `haze` scales every camera's fog density.
 */
export interface Atmosphere {
  sunDirection: readonly [number, number, number];
  sun: readonly [number, number, number];
  zenith: readonly [number, number, number];
  horizon: readonly [number, number, number];
  ground: readonly [number, number, number];
  exposure: number;
  haze: number;
}

/** Tree shapes the vegetation builder knows. */
export type Species = 'spruce' | 'pine' | 'broadleaf' | 'poplar' | 'palm' | 'shrub' | 'umbrella';

export type ThemeId = CircuitTheme | 'neutral';

/**
 * Everything that makes one landscape different from another: light, colours, relief, how much
 * of the land is wooded and with what, how much room is left between the road and its barriers.
 */
export interface Theme {
  id: ThemeId;
  atmosphere: Atmosphere;
  /** Mown grass beside the track, and the land further out. */
  verge: RGB;
  land: RGB;
  dryLand: RGB;
  /** Woodland seen from afar (terrain under and beyond the individual trees). */
  canopy: RGB;
  gravel: RGB;
  /** Terrain is sand (dunes, desert) rather than grass. */
  sandy: boolean;
  sand: RGB;
  /** Fraction of the land that is wooded, how far from the track trees are modelled one by one. */
  woodland: number;
  treeBand: number;
  /** Mean spacing of trees inside a wood (m). */
  treeSpacing: number;
  species: ReadonlyArray<readonly [Species, number]>;
  /** Lone trees and bushes scattered over open land, per hectare. */
  scattered: number;
  /** Grass verge between the road edge and the barriers, m. */
  vergeWidth: number;
  /** Run-off areas are this much of their nominal size (streets have almost none). */
  runoff: number;
  /** Relief of the land around the circuit, added to the circuit's own elevation. */
  relief(x: number, z: number, distance: number): number;
  /** Colour of the bare land at height h (relative to the lowest point of the lap) and slope. */
  tint?(h: number, slope: number, x: number, z: number): RGB | null;
}

const DEFAULT_SUN = normalized([0.52, 0.6, 0.6]);

const DEFAULT_ATMOSPHERE: Atmosphere = {
  sunDirection: DEFAULT_SUN,
  sun: [3.1, 2.95, 2.7],
  zenith: [0.09, 0.22, 0.68],
  horizon: [0.5, 0.62, 0.8],
  ground: [0.1, 0.11, 0.075],
  exposure: 0.8,
  haze: 1,
};

function normalized(v: readonly [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

const ramp = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const THEMES: Record<ThemeId, Theme> = {
  neutral: {
    id: 'neutral',
    atmosphere: DEFAULT_ATMOSPHERE,
    verge: [0.36, 0.49, 0.25],
    land: [0.41, 0.51, 0.28],
    dryLand: [0.55, 0.56, 0.33],
    canopy: [0.17, 0.3, 0.14],
    gravel: [0.7, 0.66, 0.57],
    sandy: false,
    sand: [0.8, 0.74, 0.6],
    woodland: 0.3,
    treeBand: 260,
    treeSpacing: 9,
    species: [['broadleaf', 3], ['poplar', 1], ['pine', 1]],
    scattered: 0.6,
    vergeWidth: 9,
    runoff: 1,
    relief: (x, z, d) => 10 * fbm(x / 700, z / 700, 3, 5) * ramp(150, 900, d),
  },
  park: {
    id: 'park',
    atmosphere: DEFAULT_ATMOSPHERE,
    verge: [0.35, 0.49, 0.24],
    land: [0.4, 0.51, 0.27],
    dryLand: [0.53, 0.56, 0.31],
    canopy: [0.16, 0.29, 0.13],
    gravel: [0.7, 0.66, 0.57],
    sandy: false,
    sand: [0.8, 0.74, 0.6],
    woodland: 0.48,
    treeBand: 280,
    treeSpacing: 8.5,
    species: [['broadleaf', 6], ['poplar', 1], ['pine', 1]],
    scattered: 2.5,
    vergeWidth: 9,
    runoff: 1,
    relief: (x, z, d) => 12 * fbm(x / 800, z / 800, 3, 11) * ramp(150, 1000, d),
  },
  forest: {
    id: 'forest',
    atmosphere: {
      ...DEFAULT_ATMOSPHERE,
      sunDirection: normalized([0.35, 0.62, 0.7]),
      sun: [2.85, 2.78, 2.65],
      zenith: [0.1, 0.22, 0.58],
      horizon: [0.55, 0.64, 0.78],
      ground: [0.08, 0.1, 0.07],
      haze: 1.35,
    },
    verge: [0.32, 0.46, 0.23],
    land: [0.35, 0.47, 0.25],
    dryLand: [0.45, 0.52, 0.28],
    canopy: [0.11, 0.21, 0.12],
    gravel: [0.68, 0.65, 0.58],
    sandy: false,
    sand: [0.8, 0.74, 0.6],
    woodland: 0.72,
    treeBand: 300,
    treeSpacing: 6.5,
    species: [['spruce', 6], ['broadleaf', 2], ['pine', 1]],
    scattered: 0.6,
    vergeWidth: 8,
    runoff: 1,
    // Ardennes: rolling ridges and valleys around the circuit's own valley.
    relief: (x, z, d) => (75 * fbm(x / 1500, z / 1500, 4, 23) + 18 * fbm(x / 400, z / 400, 2, 29)) * ramp(120, 900, d),
  },
  alpine: {
    id: 'alpine',
    atmosphere: {
      ...DEFAULT_ATMOSPHERE,
      sunDirection: normalized([-0.45, 0.68, 0.58]),
      sun: [3.25, 3.1, 2.85],
      zenith: [0.06, 0.18, 0.64],
      horizon: [0.46, 0.6, 0.84],
      haze: 0.55,
    },
    verge: [0.36, 0.5, 0.23],
    land: [0.42, 0.53, 0.27],
    dryLand: [0.52, 0.56, 0.32],
    canopy: [0.11, 0.23, 0.12],
    gravel: [0.7, 0.67, 0.6],
    sandy: false,
    sand: [0.8, 0.74, 0.6],
    woodland: 0.34,
    treeBand: 240,
    treeSpacing: 7,
    species: [['spruce', 8], ['broadleaf', 1]],
    scattered: 0.8,
    vergeWidth: 9,
    runoff: 1,
    // Meadow hills around the circuit, then the ranges of the Alps a few kilometres out.
    relief: (x, z, d) =>
      45 * fbm(x / 900, z / 900, 3, 41) * ramp(100, 700, d) +
      1350 * ridged(x / 5200, z / 5200, 5, 43) * ramp(1400, 5500, d) +
      220 * ridged(x / 1800, z / 1800, 3, 47) * ramp(900, 3000, d),
    tint: (h, slope) => {
      if (h > 1150 && slope < 0.9) return [0.9, 0.92, 0.95];
      if (h > 650 || slope > 0.75) return [0.52, 0.51, 0.48];
      return null;
    },
  },
  city: {
    id: 'city',
    atmosphere: {
      ...DEFAULT_ATMOSPHERE,
      sunDirection: normalized([0.25, 0.72, 0.65]),
      sun: [3.3, 3.05, 2.72],
      zenith: [0.07, 0.2, 0.66],
      horizon: [0.55, 0.66, 0.82],
      haze: 0.9,
    },
    verge: [0.38, 0.47, 0.27],
    land: [0.4, 0.4, 0.39],
    dryLand: [0.37, 0.37, 0.36],
    canopy: [0.2, 0.3, 0.16],
    gravel: [0.7, 0.66, 0.58],
    sandy: false,
    sand: [0.8, 0.75, 0.62],
    woodland: 0.12,
    treeBand: 160,
    treeSpacing: 10,
    species: [['palm', 3], ['umbrella', 2], ['broadleaf', 1]],
    scattered: 0,
    vergeWidth: 0.8,
    runoff: 0,
    relief: () => 0,
    tint: (h, slope) => (h > 60 && slope > 0.55 ? [0.6, 0.56, 0.48] : h > 120 ? [0.36, 0.42, 0.25] : null),
  },
  coast: {
    id: 'coast',
    atmosphere: {
      ...DEFAULT_ATMOSPHERE,
      sunDirection: normalized([0.6, 0.58, 0.55]),
      sun: [3.05, 2.98, 2.85],
      zenith: [0.11, 0.25, 0.62],
      horizon: [0.62, 0.7, 0.83],
      haze: 1.15,
    },
    verge: [0.37, 0.5, 0.26],
    land: [0.5, 0.54, 0.34],
    dryLand: [0.62, 0.6, 0.42],
    canopy: [0.16, 0.27, 0.16],
    gravel: [0.74, 0.7, 0.58],
    sandy: true,
    sand: [0.86, 0.8, 0.64],
    woodland: 0.12,
    treeBand: 220,
    treeSpacing: 9,
    species: [['pine', 3], ['shrub', 4]],
    scattered: 3,
    vergeWidth: 8,
    runoff: 1,
    // Dunes: short, steep-sided sand hills.
    relief: (x, z, d) => (14 * Math.max(-0.3, fbm(x / 260, z / 260, 3, 61)) + 4 * fbm(x / 70, z / 70, 2, 67)) * ramp(60, 260, d),
  },
  desert: {
    id: 'desert',
    atmosphere: {
      ...DEFAULT_ATMOSPHERE,
      sunDirection: normalized([-0.7, 0.42, 0.55]),
      sun: [3.25, 2.6, 1.9],
      zenith: [0.1, 0.2, 0.5],
      horizon: [0.76, 0.66, 0.56],
      ground: [0.16, 0.12, 0.08],
      haze: 1.45,
    },
    verge: [0.8, 0.68, 0.5],
    land: [0.84, 0.71, 0.52],
    dryLand: [0.76, 0.62, 0.45],
    canopy: [0.26, 0.32, 0.18],
    gravel: [0.82, 0.71, 0.54],
    sandy: true,
    sand: [0.85, 0.71, 0.51],
    woodland: 0,
    treeBand: 0,
    treeSpacing: 12,
    species: [['palm', 1]],
    scattered: 0.05,
    vergeWidth: 10,
    runoff: 1.2,
    // Flat sand with rocky table hills (jebels) standing out of it further away.
    relief: (x, z, d) => {
      const mesa = ramp(0.25, 0.4, fbm(x / 1600, z / 1600, 3, 71));
      return 3 * fbm(x / 500, z / 500, 2, 73) * ramp(60, 400, d) + 28 * mesa * ramp(500, 1200, d);
    },
    tint: (h, slope) => (h > 18 || slope > 0.5 ? [0.66, 0.52, 0.38] : null),
  },
};

/** Sea or harbour next to a circuit: a polygon on the map (x, y), and the sea level. */
export interface Water {
  polygon: ReadonlyArray<readonly [number, number]>;
  level: number;
  color: RGB;
  /** The edge is a quay wall (city) rather than a beach. */
  quay: boolean;
  /** Pleasure boats moored in the water near the circuit. */
  boats: boolean;
}

/**
 * Where the water is, for the circuits beside it. The shore lines are traced from the circuit
 * layouts (the plan's x east, y south, metres): Monaco's harbour lies east of the swimming-pool
 * section and south of the quay after the tunnel, with the open sea beyond the tunnel road;
 * Zandvoort's beach runs along the west side of the dunes, parallel to the main straight.
 */
function waterOf(track: Track): Water | null {
  const id = track.info?.id;
  if (id === 'monaco') {
    return {
      polygon: [
        [620, -560], [470, -300], [400, -110], [275, 30], [120, 125], [-20, 140], [-128, 150], [-112, 300], [-92, 440],
        [-55, 580], [80, 690], [400, 760], [9000, 900], [9000, -9000], [1500, -9000],
      ],
      level: -2,
      color: [0.05, 0.2, 0.3],
      quay: true,
      boats: true,
    };
  }
  if (id === 'zandvoort') {
    // A straight shore parallel to the main straight, about 330 m west of the circuit.
    const dx = track.tx[0];
    const dy = track.ty[0];
    let west = Infinity;
    for (let i = 0; i < track.n; i++) west = Math.min(west, track.cx[i] * -dy + track.cy[i] * dx);
    // Normal pointing west of the straight's direction (the straight runs north-north-east).
    const off = west - 330;
    const far = 20000;
    const point = (along: number, across: number): [number, number] => [dx * along - dy * across, dy * along + dx * across];
    return {
      polygon: [point(-far, off), point(far, off), point(far, off - far), point(-far, off - far)],
      level: -2,
      color: [0.12, 0.24, 0.27],
      quay: false,
      boats: false,
    };
  }
  return null;
}

export interface ThemeChoice {
  theme: Theme;
  water: Water | null;
  /** Monaco: the land rises steeply away from the sea, towards the mountains behind. */
  inland: ((x: number, z: number) => number) | null;
}

export function themeOf(track: Track): ThemeChoice {
  const id: ThemeId = track.info?.theme ?? 'neutral';
  let theme = THEMES[id];
  // Southern hemisphere: the midday sun stands in the north.
  if (track.info?.countryCode === 'BR') {
    const [x, y, z] = theme.atmosphere.sunDirection;
    theme = { ...theme, atmosphere: { ...theme.atmosphere, sunDirection: [x, y, -z] } };
  }
  const water = waterOf(track);
  let inland: ThemeChoice['inland'] = null;
  if (track.info?.id === 'monaco') {
    // The slopes of Monte Carlo and the mountains behind rise to the north-west of the harbour.
    inland = (x, z) => {
      const along = (-(x - 300) * 0.55 - (z - 100) * 0.83);
      return Math.max(0, along - 250) * 0.22 + 380 * ramp(1400, 4200, along) * (0.7 + 0.3 * ridged(x / 1500, z / 1500, 3, 83));
    };
  }
  return { theme, water, inland };
}

export function insidePolygon(polygon: ReadonlyArray<readonly [number, number]>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the polygon's boundary (m). */
export function polygonDistance(polygon: ReadonlyArray<readonly [number, number]>, x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[j];
    const [bx, by] = polygon[i];
    const ex = bx - ax;
    const ey = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
    best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
  }
  return best;
}

export { DEFAULT_ATMOSPHERE };
