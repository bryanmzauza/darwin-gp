/**
 * Imports the real circuits into src/core/circuits/.
 *
 *   npm run import:circuits              (all of them)
 *   npm run import:circuits -- monaco    (only the ones named)
 *
 * Centreline: the bacinger/f1-circuits data set (MIT licence), pinned to one commit. Elevation: a
 * public digital elevation model, through api.opentopodata.org. Everything ends up as static data
 * in the repository; nothing is fetched at runtime. Raw downloads are kept in .cache/circuits/,
 * so running it again works offline and stays far from the elevation API's limits.
 *
 * For each circuit:
 *  1. Project longitude/latitude onto a local plane in metres (x east, y south: north is up).
 *  2. Check the racing direction against what is known, and find the start/finish line.
 *  3. Smooth the hand-digitised polyline in the heading domain (see smoothLine).
 *  4. Sample the elevation every 20 m, drop spikes (bridges, trees, buildings) and smooth it.
 *  5. Resample every 5 m and scale to the official length.
 *  6. Cut down the crests left on fast straights that would lift the car (see limitCrests).
 *  7. Check corner radii, edges, slopes and relief, then write src/core/circuits/<id>.ts.
 *
 * The heights depend on the car (defaultConfig) and the reference driver, so a change to either
 * needs a re-import. A re-import that changes a circuit changes every stored driver's race on it
 * (tests/golden.test.ts says which circuit), so it goes in one commit with a new BRAIN_VERSION and
 * the golden race recorded again (see src/core/version.ts).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildCircuit, type CircuitData } from '../src/core/circuits/circuit';
import { defaultConfig } from '../src/core/config';
import { FAST_SPEED, referenceDrive } from '../src/core/referenceDriver';
import { inspectTrack, type CircuitInfo, type Track } from '../src/core/track';

const DATASET_COMMIT = 'fda4a2f74728fa033c81ba8d3b628966a4a095d2';
const DATASET_URL = `https://raw.githubusercontent.com/bacinger/f1-circuits/${DATASET_COMMIT}/circuits`;
const ELEVATION_URL = 'https://api.opentopodata.org/v1';
const CACHE = '.cache/circuits';
const OUT = 'src/core/circuits';
/** Plain requests: the services only ever see circuit coordinates. */
const HEADERS = { 'user-agent': 'node' };

/** Elevation is sampled this often along the lap, m. */
const ELEVATION_STEP = 20;
/** The public API takes at most 100 locations per call and one call per second. */
const ELEVATION_BATCH = 100;
const ELEVATION_INTERVAL_MS = 1100;
/** Output resolution, m. */
const POINT_STEP = 5;

type Dem = 'eudem25m' | 'ned10m' | 'srtm30m' | 'aster30m' | 'mapzen';

interface Source {
  file: string;
  info: Omit<CircuitInfo, 'officialLength'>;
  /**
   * Elevation model: EU-DEM in Europe, the USGS 10 m model in the US, SRTM elsewhere, unless the
   * notes say otherwise. 'manual' uses `profile` instead.
   */
  dem: Dem | 'manual';
  /** Relief known from the circuit's own figures, m: the imported profile is checked against it. */
  relief: number;
  /**
   * Where the start/finish line is, in metres along the data set's line from its first point.
   * Most files already begin there; the ones that do not are moved with this.
   */
  start?: number;
  /**
   * Hand-made profile, [metres from the start/finish line, elevation], for where no elevation
   * model can see the road.
   */
  profile?: ReadonlyArray<readonly [number, number]>;
  /** Extra banking: [from, to] in metres from the start/finish line, degrees inwards. */
  banking?: ReadonlyArray<readonly [number, number, number]>;
}

const sources: Source[] = [
  {
    file: 'br-1940',
    info: {
      id: 'interlagos', name: 'Interlagos', country: 'Brasil',
      countryCode: 'BR', turns: 15, direction: 'anticlockwise', width: 12, theme: 'park', poleReference: 70,
    },
    dem: 'srtm30m',
    relief: 43,
  },
  {
    file: 'it-1922',
    info: {
      id: 'monza', name: 'Monza', country: 'Itália', countryCode: 'IT',
      turns: 11, direction: 'clockwise', width: 12, theme: 'park', poleReference: 79,
    },
    // EU-DEM, SRTM and ASTER all read about 17.5 m of relief, a third more than the published
    // figure; the trees lining the Lesmo stretch are the likely surplus.
    dem: 'eudem25m',
    relief: 13,
  },
  {
    file: 'be-1925',
    info: {
      id: 'spa', name: 'Spa-Francorchamps', country: 'Bélgica',
      countryCode: 'BE', turns: 19, direction: 'clockwise', width: 12, theme: 'forest', poleReference: 101,
    },
    dem: 'eudem25m',
    relief: 100,
  },
  {
    file: 'gb-1948',
    info: {
      id: 'silverstone', name: 'Silverstone', country: 'Reino Unido',
      countryCode: 'GB', turns: 18, direction: 'clockwise', width: 14, theme: 'park', poleReference: 85,
    },
    dem: 'eudem25m',
    relief: 11,
    // The file starts on the old pit straight (Woodcote-Copse); the line moved to the straight
    // between Club and Abbey in 2011.
    start: 3200,
  },
  {
    file: 'mc-1929',
    info: {
      id: 'monaco', name: 'Mônaco', country: 'Mônaco', countryCode: 'MC',
      turns: 19, direction: 'clockwise', width: 10, theme: 'city', poleReference: 70,
    },
    dem: 'manual',
    relief: 42,
    // The file starts at Casino Square; the line is on the harbour-front straight, before turn 1.
    start: 2420,
    // Approximate, from the known heights of the corners. EU-DEM has no data in Monaco, and the
    // other models read rooftops: 55 m at Casino Square, 20 m over the tunnel.
    profile: [
      [0, 5], [220, 8], [260, 10], [700, 38], [850, 43], [930, 44], [1140, 34], [1280, 25], [1350, 19],
      [1450, 10], [1550, 9], [2050, 6], [2140, 4], [2390, 3], [2650, 2], [2930, 3], [3020, 4],
    ],
  },
  {
    file: 'at-1969',
    info: {
      id: 'spielberg', name: 'Spielberg', country: 'Áustria', countryCode: 'AT',
      turns: 10, direction: 'clockwise', width: 13, theme: 'alpine', poleReference: 64,
    },
    dem: 'eudem25m',
    relief: 65,
  },
  {
    file: 'nl-1948',
    info: {
      id: 'zandvoort', name: 'Zandvoort', country: 'Países Baixos', countryCode: 'NL',
      turns: 14, direction: 'clockwise', width: 10, theme: 'coast', poleReference: 69,
    },
    // EU-DEM smooths the dunes flat (5 m of relief); SRTM has the same shape with more of it.
    dem: 'srtm30m',
    relief: 10,
    // Turn 3 is banked at about 19° and turn 14 at about 18° since the 2020 rebuild; the
    // automatic tilt already gives them 3° and 1.5°.
    banking: [
      [860, 970, 16],
      [3700, 3970, 16.5],
    ],
  },
  {
    file: 'us-2012',
    info: {
      id: 'cota', name: 'Circuito das Américas', country: 'Estados Unidos',
      countryCode: 'US', turns: 20, direction: 'anticlockwise', width: 14, theme: 'park', poleReference: 92,
    },
    // Its 11.5 % climb to turn 1 matches the published 11 %. Like every other model (SRTM: 33 m),
    // it finds less relief than the published 41 m.
    dem: 'ned10m',
    relief: 41,
  },
  {
    file: 'es-1991',
    info: {
      id: 'barcelona', name: 'Barcelona', country: 'Espanha',
      countryCode: 'ES', turns: 14, direction: 'clockwise', width: 13, theme: 'park', poleReference: 71,
    },
    dem: 'eudem25m',
    relief: 30,
  },
  {
    file: 'hu-1986',
    info: {
      id: 'hungaroring', name: 'Hungaroring', country: 'Hungria', countryCode: 'HU',
      turns: 14, direction: 'clockwise', width: 11, theme: 'park', poleReference: 75,
    },
    dem: 'eudem25m',
    relief: 35,
  },
  {
    file: 'it-1953',
    info: {
      id: 'imola', name: 'Ímola', country: 'Itália',
      countryCode: 'IT', turns: 19, direction: 'anticlockwise', width: 11, theme: 'forest', poleReference: 75,
    },
    dem: 'eudem25m',
    relief: 30,
  },
  {
    file: 'bh-2002',
    info: {
      id: 'bahrain', name: 'Bahrein', country: 'Bahrein',
      countryCode: 'BH', turns: 15, direction: 'clockwise', width: 15, theme: 'desert', poleReference: 90,
    },
    // SRTM was flown in 2000, before the circuit was built; ASTER stacks images up to 2013.
    dem: 'aster30m',
    relief: 17,
  },
];

// ---------- Downloads, cached on disk ----------

function cached(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function store(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

async function download(url: string): Promise<string> {
  const response = await fetch(url, { headers: HEADERS });
  const text = await response.text();
  // Fail loudly instead of retrying: the elevation API has a daily quota.
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}\n${text.slice(0, 300)}`);
  return text;
}

interface Line {
  name: string;
  officialLength: number;
  /** [longitude, latitude] in degrees, without the closing duplicate. */
  coordinates: Array<[number, number]>;
}

async function loadLine(file: string): Promise<Line> {
  const path = `${CACHE}/geojson/${file}.geojson`;
  let text = cached(path);
  if (text === null) {
    text = await download(`${DATASET_URL}/${file}.geojson`);
    store(path, text);
  }
  const feature = JSON.parse(text).features[0];
  const coordinates: Array<[number, number]> = feature.geometry.coordinates.map((c: number[]) => [c[0], c[1]]);
  const [first, last] = [coordinates[0], coordinates[coordinates.length - 1]];
  if (first[0] === last[0] && first[1] === last[1]) coordinates.pop();
  return { name: feature.properties.Name, officialLength: feature.properties.length, coordinates };
}

let lastCall = 0;

/** Elevations (m) at [longitude, latitude] points, from the cache or the API. */
async function elevations(dem: Dem, points: Array<[number, number]>): Promise<number[]> {
  const out: number[] = [];
  for (let start = 0; start < points.length; start += ELEVATION_BATCH) {
    const batch = points.slice(start, start + ELEVATION_BATCH);
    const locations = batch.map(([lon, lat]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('|');
    const url = `${ELEVATION_URL}/${dem}?locations=${locations}`;
    const path = `${CACHE}/elevation/${dem}/${createHash('sha1').update(url).digest('hex').slice(0, 20)}.json`;
    let text = cached(path);
    if (text === null) {
      const wait = lastCall + ELEVATION_INTERVAL_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastCall = Date.now();
      text = await download(url);
      const status = JSON.parse(text).status;
      if (status !== 'OK') throw new Error(`Elevation API answered ${status} for ${dem}`);
      store(path, text);
    }
    for (const result of JSON.parse(text).results) {
      if (typeof result.elevation !== 'number') throw new Error(`${dem} has no data at ${JSON.stringify(result.location)}`);
      out.push(result.elevation);
    }
  }
  return out;
}

// ---------- Geometry ----------

/** Local tangent plane on the WGS84 ellipsoid: plenty accurate over a few kilometres. */
function planeFor(coordinates: Array<[number, number]>) {
  const a = 6378137;
  const f = 1 / 298.257223563;
  const e2 = f * (2 - f);
  const rad = Math.PI / 180;
  const lon0 = (coordinates.reduce((sum, c) => sum + c[0], 0) / coordinates.length) * rad;
  const lat0 = (coordinates.reduce((sum, c) => sum + c[1], 0) / coordinates.length) * rad;
  const w = 1 - e2 * Math.sin(lat0) ** 2;
  const east = (a / Math.sqrt(w)) * Math.cos(lat0); // metres per radian of longitude
  const north = (a * (1 - e2)) / w ** 1.5; // metres per radian of latitude
  return {
    toPlane: ([lon, lat]: [number, number]): [number, number] => [east * (lon * rad - lon0), -north * (lat * rad - lat0)],
    toLonLat: ([x, y]: [number, number]): [number, number] => [(lon0 + x / east) / rad, (lat0 - y / north) / rad],
  };
}

/** Positive when the loop runs clockwise on a north-up map (y grows southwards). */
function signedArea(xs: ArrayLike<number>, ys: ArrayLike<number>): number {
  let area = 0;
  for (let i = 0; i < xs.length; i++) {
    const j = (i + 1) % xs.length;
    area += xs[i] * ys[j] - xs[j] * ys[i];
  }
  return area / 2;
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Normal cumulative distribution (Abramowitz-Stegun 7.1.26, error below 1e-7). */
function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** How far each kink's turn is spread (standard deviation, m), from how far apart its points are. */
const SIGMA_PER_SPACING = 1.0;
const SIGMA_MIN = 12;
const SIGMA_MAX = 20;
/** Reach of the drift correction along the lap, m. */
const DRIFT_SIGMA = 150;

interface Smoothed {
  /** Positions every `step` metres along the lap, starting at the data set's first point. */
  x: Float64Array;
  y: Float64Array;
  step: number;
  /** Largest distance between a digitised point and the smoothed line, m. */
  deviation: number;
}

/**
 * The data set is a polyline clicked by hand on aerial imagery: points sit on the real
 * centreline, but every corner is a run of straight chords with kinks between them. Blurring the
 * positions would cut every corner and, worse, tighten hairpins (a blurred U-turn has to turn
 * round in less room). Instead the heading is smoothed: each kink's turn is spread over at least
 * 12 m (more where the points were sparse), like the transition into a real corner, and the line
 * is walked back from the headings. Corners keep their total angle and their radius: the Monaco
 * hairpin comes out at 12 m, against about 13 m on the real circuit. Spread any less and a kink
 * becomes a spike of curvature a few metres long, which no driver could follow smoothly.
 */
function smoothLine(px: number[], py: number[], step: number): Smoothed {
  const m = px.length;
  const segment: number[] = [];
  const heading: number[] = [];
  for (let j = 0; j < m; j++) {
    const k = (j + 1) % m;
    segment.push(Math.hypot(px[k] - px[j], py[k] - py[j]));
    heading.push(Math.atan2(py[k] - py[j], px[k] - px[j]));
  }
  const at: number[] = [0];
  for (let j = 1; j < m; j++) at.push(at[j - 1] + segment[j - 1]);
  const total = at[m - 1] + segment[m - 1];

  const n = Math.round(total / step);
  const h = total / n;
  // Polygon heading at the middle of every step, unwrapped, plus each kink's smoothing correction.
  const theta = new Float64Array(n);
  let current = heading[0];
  let j = 1;
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * h;
    while (j < m && at[j] <= s) {
      current += wrapAngle(heading[j] - heading[j - 1]);
      j++;
    }
    theta[i] = current;
  }
  for (let v = 0; v < m; v++) {
    const turn = wrapAngle(heading[v] - heading[(v - 1 + m) % m]);
    const spacing = Math.min(segment[v], segment[(v - 1 + m) % m]);
    const sigma = Math.max(SIGMA_MIN, Math.min(SIGMA_MAX, SIGMA_PER_SPACING * spacing));
    // The vertex and its copies one lap before and after, so turns near the start wrap round.
    for (const centre of [at[v] - total, at[v], at[v] + total]) {
      const from = Math.max(0, Math.floor((centre - 5 * sigma) / h));
      const to = Math.min(n - 1, Math.ceil((centre + 5 * sigma) / h));
      for (let i = from; i <= to; i++) {
        const s = (i + 0.5) * h;
        // Swap the sharp step the polygon heading already has for a smooth one.
        theta[i] += turn * (normalCdf((s - centre) / sigma) - (s >= centre ? 1 : 0));
      }
    }
  }

  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    x[i] = x[i - 1] + h * Math.cos(theta[i - 1]);
    y[i] = y[i - 1] + h * Math.sin(theta[i - 1]);
  }
  const gapX = x[n - 1] + h * Math.cos(theta[n - 1]);
  const gapY = y[n - 1] + h * Math.sin(theta[n - 1]);
  for (let i = 0; i < n; i++) {
    x[i] -= (gapX * i) / n;
    y[i] -= (gapY * i) / n;
  }

  // Walking the headings drifts a few metres away from the digitised points over a lap. Pull the
  // line back onto them with a correction so gradual (a blur of the misses over ~150 m) that it
  // bends no corner: it moves whole stretches, adding at most a radius of kilometres.
  const sample = (arr: Float64Array, s: number) => {
    const f = s / h;
    const i = Math.floor(f) % n;
    const u = f - Math.floor(f);
    return arr[i] * (1 - u) + arr[(i + 1) % n] * u;
  };
  const missX = px.map((value, v) => value - sample(x, at[v]));
  const missY = py.map((value, v) => value - sample(y, at[v]));
  const shiftX = new Float64Array(n);
  const shiftY = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let weights = 0;
    for (let v = 0; v < m; v++) {
      let d = Math.abs(i * h - at[v]);
      d = Math.min(d, total - d);
      const w = Math.exp(-(d * d) / (2 * DRIFT_SIGMA * DRIFT_SIGMA));
      shiftX[i] += w * missX[v];
      shiftY[i] += w * missY[v];
      weights += w;
    }
    shiftX[i] /= weights;
    shiftY[i] /= weights;
  }
  let deviation = 0;
  for (let i = 0; i < n; i++) {
    x[i] += shiftX[i];
    y[i] += shiftY[i];
  }
  for (let v = 0; v < m; v++) {
    deviation = Math.max(deviation, Math.hypot(px[v] - sample(x, at[v]), py[v] - sample(y, at[v])));
  }
  return { x, y, step: h, deviation };
}

/** `count` points evenly spread along the closed polyline (px, py), from its first point. */
function alongPolyline(px: number[], py: number[], count: number): Array<[number, number]> {
  const m = px.length;
  const at = [0];
  for (let j = 0; j < m; j++) at.push(at[j] + Math.hypot(px[(j + 1) % m] - px[j], py[(j + 1) % m] - py[j]));
  const out: Array<[number, number]> = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * at[m];
    while (at[j + 1] <= s) j++;
    const k = (j + 1) % m;
    const u = (s - at[j]) / (at[j + 1] - at[j]);
    out.push([px[j] + (px[k] - px[j]) * u, py[j] + (py[k] - py[j]) * u]);
  }
  return out;
}

/** Circular median filter, ±radius samples. */
function median(values: number[], radius: number): number[] {
  const n = values.length;
  return values.map((_, i) => {
    const window: number[] = [];
    for (let k = -radius; k <= radius; k++) window.push(values[(((i + k) % n) + n) % n]);
    return window.sort((a, b) => a - b)[radius];
  });
}

/** Circular Gaussian blur with a standard deviation of `sigma` samples. */
function gaussian(values: number[], sigma: number): number[] {
  const n = values.length;
  const radius = Math.ceil(sigma * 4);
  const weights: number[] = [];
  for (let k = -radius; k <= radius; k++) weights.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  const sum = weights.reduce((a, b) => a + b, 0);
  return values.map((_, i) => {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += weights[k + radius] * values[(((i + k) % n) + n) % n];
    return acc / sum;
  });
}

/** Periodic Catmull-Rom interpolation of evenly spaced samples, at fractional index t. */
function periodic(values: number[], t: number): number {
  const n = values.length;
  const i = Math.floor(t);
  const u = t - i;
  const p = (k: number) => values[(((i + k) % n) + n) % n];
  const [p0, p1, p2, p3] = [p(-1), p(0), p(1), p(2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
}

/** Elevation model profiles carry tree tops, roofs and bridges: drop spikes up to ~50 m long, then blur. */
const ELEVATION_MEDIAN_RADIUS = 2;
const ELEVATION_SIGMA = 2;

// ---------- Crests on fast straights ----------

/**
 * Most of the car's weight a crest may take off above FAST_SPEED, in g. The tests ask for 0.5 g
 * left: the rest covers the speed changing a little from lap to lap and once the crests are cut.
 */
const CREST_UNLOADING = 0.45;
/** A cut aims 10 % under the limit, as storing heights in whole centimetres moves it by up to ~0.02 g. */
const CREST_AIM = 0.9;
/** Rounds of cutting crests, rebuilding the track and driving it again, before giving up. */
const CREST_ROUNDS = 5;
/**
 * Samples driven slower than this, m/s (200 km/h), keep their height exactly. It sits below
 * FAST_SPEED because the track's smoothing carries the bend at a point some 30 m either way: with
 * the edge at 250 km/h, the convex kink where a lowered crest rejoins the road (Spielberg, 3578 m),
 * or a crest whose sharpest part is driven just under 250 km/h (Spa, 5129 m), still unloads the
 * car above 250 km/h. At 230 km/h Spielberg still failed; at 200 km/h every circuit passes.
 */
const CREST_ANCHOR_SPEED = 200 / 3.6;

interface Crests {
  /** Rounds of cutting it took: 0 when nothing had to change. */
  rounds: number;
  /** Stretches of road lowered, and the most any point went down, m. */
  cut: number;
  deepest: number;
  /** Most of the weight a crest above FAST_SPEED still takes off at the end, g, and where (m from the line). */
  worst: number;
  worstAt: number;
  /** Where the reference driver left the road on the last track it drove, m: past it nothing was checked. */
  offAt: number | null;
}

/** Runs of consecutive samples, out of `n` round the closed lap, where `inside` holds. */
function runs(n: number, inside: (k: number) => boolean): number[][] {
  const all = Array.from({ length: n }, (_, k) => k);
  const start = all.find((k) => !inside(k));
  if (start === undefined) return [all];
  const found: number[][] = [];
  let run: number[] = [];
  for (let j = 1; j <= n; j++) {
    const k = (start + j) % n;
    if (inside(k)) run.push(k);
    else if (run.length) {
      found.push(run);
      run = [];
    }
  }
  return found;
}

/**
 * Lowers `z` (one sample every `step` metres round the lap) on a run of consecutive samples to the
 * highest profile under it whose convex curvature at each sample k of the run is at most
 * `kappa(k)` (1/m), the samples either side of the run staying where they are. Taking away a
 * profile that bends down by exactly kappa leaves a condition of plain convexity, and the highest
 * convex profile under a set of points is their lower convex hull: so that is exact, in one pass.
 * Where z already keeps to the limit it touches the hull and does not move.
 */
function capCurvature(z: number[], run: number[], kappa: (k: number) => number, step: number): void {
  const n = z.length;
  const ks = [(run[0] - 1 + n) % n, ...run, (run[run.length - 1] + 1) % n];
  // A profile bending down by exactly kappa at every sample of the run, and what z has over it.
  const bend = [0, 0];
  for (let j = 1; j < ks.length - 1; j++) bend.push(2 * bend[j] - bend[j - 1] - kappa(ks[j]) * step * step);
  const over = ks.map((k, j) => z[k] - bend[j]);
  // Lower convex hull of the points (j, over[j]); both ends are always on it.
  const hull: number[] = [];
  for (let j = 0; j < ks.length; j++) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      if ((over[b] - over[a]) * (j - a) < (over[j] - over[a]) * (b - a)) break;
      hull.pop();
    }
    hull.push(j);
  }
  for (let h = 0; h + 1 < hull.length; h++) {
    const [a, b] = [hull[h], hull[h + 1]];
    for (let j = a + 1; j < b; j++) {
      const height = bend[j] + over[a] + ((over[b] - over[a]) * (j - a)) / (b - a);
      if (height < z[ks[j]] - 1e-9) z[ks[j]] = height;
    }
  }
}

/**
 * The elevation models leave bumps a few tens of centimetres high on straights that are flat in
 * reality, and at 350 km/h a crest of 1 km radius takes nearly all the weight off the car. So
 * wherever the reference driver goes faster than FAST_SPEED, the road may bend down by at most
 * CREST_UNLOADING g / v², v being the fastest it drives there. The driven speed, not its speed
 * plan: the plan has no acceleration limit and is back at top speed right after every slow
 * corner, so it would cut real hilltops the car crosses slowly, like the one at turn 1 of COTA.
 * Where the track as built (`build`) breaks that limit, the stretch around it driven above
 * CREST_ANCHOR_SPEED is lowered, in the profile `z` (one sample every `step` metres from the
 * line), to the highest profile under it that bends down at each sample by at most CREST_AIM
 * times the limit for the speed driven there (capCurvature). The samples either side, slower than
 * CREST_ANCHOR_SPEED, hold it in place: every sample driven below 200 km/h keeps its height
 * exactly, and so does every stretch that keeps to the limit. Between 200 and 250 km/h a sample
 * is held to the limit for its own speed, like the faster ones, which lets the lowered crest come
 * back down to the road; where the two meet the slope still breaks, on ground driven below
 * CREST_ANCHOR_SPEED (Spielberg, 3612 m, at 197 km/h: 0.37 g of unloading against 0.24 g before
 * the cut). Inside a stretch, the road goes down only around crests sharper than the aim. Lowering
 * a crest can change the speeds (more grip in a fast bend over it), so the track is rebuilt,
 * driven and checked again, at most CREST_ROUNDS times. Heights only go down and the slow samples
 * never move, so the lap still ends at the level it starts.
 */
function limitCrests(z: number[], step: number, build: () => Track): Crests {
  const g = defaultConfig.car.gravity;
  const n = z.length;
  const original = z.slice();
  for (let round = 0; ; round++) {
    const track = build();
    const { speedAt, offAt } = referenceDrive(track, defaultConfig, 3);
    const speed = (k: number) => speedAt[Math.round((k * track.n) / n) % track.n];
    // Samples of z under a point of the track as built that breaks the limit.
    const broken = new Uint8Array(n);
    let worst = 0;
    let worstAt = 0;
    for (let i = 0; i < track.n; i++) {
      const v = speedAt[i];
      if (v <= FAST_SPEED) continue;
      const unloading = (-track.vcurv[i] * v * v) / g;
      if (unloading > worst) [worst, worstAt] = [unloading, i * track.spacing];
      if (unloading <= CREST_UNLOADING) continue;
      // The two samplings differ in step by a fraction: mark the neighbours too.
      const k = Math.round((i * n) / track.n);
      for (let d = -1; d <= 1; d++) broken[(k + d + n) % n] = 1;
    }
    let changed = false;
    if (worst > CREST_UNLOADING && round < CREST_ROUNDS) {
      const stretches = runs(n, (k) => speed(k) > CREST_ANCHOR_SPEED);
      if (stretches.length === 1 && stretches[0].length === n) throw new Error('the reference driver never slowed below 200 km/h');
      const before = z.slice();
      for (const stretch of stretches) {
        if (!stretch.some((k) => broken[k])) continue;
        capCurvature(z, stretch, (k) => (CREST_AIM * CREST_UNLOADING * g) / speed(k) ** 2, step);
      }
      changed = z.some((height, k) => height !== before[k]);
    }
    if (!changed) {
      const cut = runs(n, (k) => z[k] < original[k] - 1e-9).length;
      const deepest = Math.max(0, ...z.map((height, k) => original[k] - height));
      return { rounds: round, cut, deepest, worst, worstAt, offAt };
    }
  }
}

// ---------- Import ----------

interface Imported {
  data: CircuitData;
  rawLength: number;
  deviation: number;
  absolute: [number, number];
  /** What limitCrests did, or null for a hand-made profile. */
  crests: Crests | null;
}

async function importCircuit(source: Source): Promise<Imported> {
  const line = await loadLine(source.file);
  const plane = planeFor(line.coordinates);
  let px: number[] = [];
  let py: number[] = [];
  for (const c of line.coordinates) {
    const [x, y] = plane.toPlane(c);
    // Drop repeated points: they carry no heading.
    if (px.length && Math.hypot(x - px[px.length - 1], y - py[py.length - 1]) < 0.5) continue;
    px.push(x);
    py.push(y);
  }
  const clockwise = signedArea(px, py) > 0;
  if (clockwise !== (source.info.direction === 'clockwise')) {
    console.log(`  ${source.info.id}: the data set runs the other way round; reversing it.`);
    px = [px[0], ...px.slice(1).reverse()];
    py = [py[0], ...py.slice(1).reverse()];
  }

  const smooth = smoothLine(px, py, 1);
  const n = smooth.x.length;
  const rawLength = n * smooth.step;

  // Elevation along the lap, on the same arc-length parameter as the smoothed line (which has the
  // polygon's length, since it is walked at unit speed).
  const samples = Math.round(rawLength / ELEVATION_STEP);
  let raw: number[];
  if (source.dem === 'manual') {
    const profile = source.profile;
    if (!profile) throw new Error(`${source.info.id}: a manual elevation needs a profile`);
    raw = Array.from({ length: samples }, (_, i) => {
      // Measured from the data set's first point here; the profile counts from the start line.
      const d = ((((i / samples) * rawLength - (source.start ?? 0)) % rawLength) + rawLength) % rawLength;
      const k = profile.findIndex(([at]) => at > d);
      const [a0, z0] = profile[k < 0 ? profile.length - 1 : k - 1];
      const [a1, z1] = k < 0 ? [rawLength, profile[0][1]] : profile[k];
      return z0 + ((z1 - z0) * (d - a0)) / (a1 - a0);
    });
  } else {
    raw = await elevations(source.dem, alongPolyline(px, py, samples).map((p) => plane.toLonLat(p)));
  }
  const clean = gaussian(median(raw, ELEVATION_MEDIAN_RADIUS), ELEVATION_SIGMA);
  const height = (s: number) => periodic(clean, (s / rawLength) * samples);

  // Resample from the start/finish line every ~5 m.
  const count = Math.round(rawLength / POINT_STEP);
  const startAt = source.start ?? 0;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (let k = 0; k < count; k++) {
    const s = (startAt + (k / count) * rawLength) % rawLength;
    const f = s / smooth.step;
    const i = Math.floor(f) % n;
    const u = f - Math.floor(f);
    xs.push(smooth.x[i] * (1 - u) + smooth.x[(i + 1) % n] * u);
    ys.push(smooth.y[i] * (1 - u) + smooth.y[(i + 1) % n] * u);
    zs.push(height(s));
  }

  // Scale the plan to the official length, measured exactly as the simulation will build it.
  const official = line.officialLength;
  const banking = source.banking ?? [];
  const { id, name, country, countryCode, ...rest } = source.info;
  const info: CircuitInfo = { id, name, country, countryCode, officialLength: official, ...rest };
  const encode = (scale: number): CircuitData => {
    const lowest = Math.min(...zs);
    const cm = (k: number) => [Math.round(xs[k] * scale * 100), Math.round(ys[k] * scale * 100), Math.round((zs[k] - lowest) * 100)];
    const points = cm(0);
    for (let k = 1; k < count; k++) {
      const [a, b, c] = [cm(k - 2), cm(k - 1), cm(k)];
      const [stepX, stepY] = k > 1 ? [b[0] - a[0], b[1] - a[1]] : [0, 0];
      points.push(c[0] - b[0] - stepX, c[1] - b[1] - stepY, c[2] - b[2]);
    }
    return { info, elevation: source.dem, banking, points };
  };
  // The length depends on x and y alone, so the elevation can still change after this.
  let scale = official / rawLength;
  for (let pass = 0; pass < 4; pass++) scale *= official / buildCircuit(encode(scale)).length;
  // A hand-made profile is not satellite noise: it stays as drawn.
  const crests = source.dem === 'manual' ? null : limitCrests(zs, official / count, () => buildCircuit(encode(scale)));
  return { data: encode(scale), rawLength, deviation: smooth.deviation, absolute: [Math.min(...zs), Math.max(...zs)], crests };
}

function writeCircuit(data: CircuitData, file: string): void {
  const name = data.info.id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
  const rows: string[] = [];
  for (let i = 0; i < data.points.length; i += 60) rows.push(`    ${data.points.slice(i, i + 60).join(',')},`);
  const text = `import type { CircuitData } from './circuit';

// ${data.info.name}. Centreline: bacinger/f1-circuits (MIT), ${file}.geojson at ${DATASET_COMMIT.slice(0, 7)}.
// Elevation: ${data.elevation === 'manual' ? 'hand-made profile (approximate), see scripts/import-circuits.ts' : `${data.elevation} via api.opentopodata.org`}.
// Written by \`npm run import:circuits\`: change the importer, not this file.
export const ${name}: CircuitData = {
  info: ${JSON.stringify(data.info, null, 2).replace(/\n/g, '\n  ').replace(/"(\w+)":/g, '$1:').replace(/"/g, "'")},
  elevation: '${data.elevation}',
  banking: ${JSON.stringify(data.banking)},
  points: [
${rows.join('\n')}
  ],
};
`;
  writeFileSync(`${OUT}/${data.info.id}.ts`, text);
}

const wanted = process.argv.slice(2);
const chosen = wanted.length ? sources.filter((s) => wanted.includes(s.info.id)) : sources;
if (chosen.length === 0) throw new Error(`No circuit called ${wanted.join(', ')}`);

console.log('| Circuito | Dados | Oficial | Antes da escala | Desvio máx. | Raio mín. | Borda interna | Rampa máx. | Desnível (conhecido) | Altitude | DRS | Lombadas rebaixadas |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const source of chosen) {
  const { data, rawLength, deviation, absolute, crests } = await importCircuit(source);
  const official = data.info.officialLength;
  const difference = (rawLength / official - 1) * 100;
  if (Math.abs(difference) > 3) throw new Error(`${source.info.id}: the line is ${difference.toFixed(1)} % off the official length; check the data`);
  const track = buildCircuit(data);
  const report = inspectTrack(track);
  const relief = track.maxZ - track.minZ;
  const zones: string[] = [];
  for (let i = 0; i < track.n; i++) {
    if (track.drs[i] && !track.drs[(i - 1 + track.n) % track.n]) {
      let j = i;
      while (track.drs[(j + 1) % track.n] && j - i < track.n) j++;
      zones.push(`${(i * track.spacing).toFixed(0)}-${(((j + 1) % track.n) * track.spacing).toFixed(0)}`);
    }
  }
  writeCircuit(data, source.file);
  console.log(
    `| ${source.info.name} | ${data.elevation} | ${official} m | ${difference >= 0 ? '+' : ''}${difference.toFixed(2)} % | ` +
      `${deviation.toFixed(1)} m | ${report.minRadius.toFixed(1)} m | ${report.minInnerRadius.toFixed(1)} m | ` +
      `${(report.maxGrade * 100).toFixed(1)} % | ${relief.toFixed(1)} m (${source.relief}) | ` +
      `${absolute[0].toFixed(0)}-${absolute[1].toFixed(0)} m | ${zones.join(', ')} | ` +
      `${crests === null ? 'perfil manual' : crests.cut ? `${crests.cut}, até ${crests.deepest.toFixed(2)} m, em ${crests.rounds} rodada(s)` : 'nenhuma'} |`,
  );
  if (crests && crests.worst > CREST_UNLOADING) {
    console.log(`  ${source.info.id}: a crest still takes ${crests.worst.toFixed(2)} g off the car at ${crests.worstAt.toFixed(0)} m after ${crests.rounds} rounds`);
  }
  if (crests && crests.offAt !== null) console.log(`  ${source.info.id}: the reference driver left the road at ${crests.offAt.toFixed(0)} m; crests past it were not checked`);
  if (!report.ok) console.log(`  ${source.info.id}: does not pass inspectTrack: ${JSON.stringify(report)}`);
  // More than a third off the known relief means the elevation model is seeing something else.
  if (Math.abs(relief / source.relief - 1) > 0.35) console.log(`  ${source.info.id}: relief ${relief.toFixed(1)} m is far from the known ${source.relief} m`);
}
