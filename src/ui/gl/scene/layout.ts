import type { Track } from '../../../core/track';
import { clamp, type Field } from './field';
import type { Theme } from './themes';

/** Kinds of barrier, in the order the builder draws them. */
export const Barrier = {
  /** Steel guard-rail on posts. */
  Armco: 0,
  /** Stacked tyres behind a conveyor-belt face: the back of gravel traps. */
  Tyres: 1,
  /** Interlocking energy-absorbing blocks: the back of asphalt run-off. */
  Blocks: 2,
  /** Concrete wall: streets, the main straight, in front of the public. */
  Wall: 3,
  /** No barrier here (the pit wall takes its place). */
  None: 4,
} as const;

export const Runoff = { None: 0, Gravel: 1, Asphalt: 2 } as const;

export interface Corner {
  /** First and last sample of the bend, and its tightest point. */
  start: number;
  apex: number;
  end: number;
  /** +1 turns right (positive curvature), −1 turns left. */
  sign: number;
  radius: number;
  /** Estimated speed through the apex and before braking for it (m/s). */
  speed: number;
  entrySpeed: number;
  /** Where braking for it begins. */
  brake: number;
  heavy: boolean;
}

/** What lies beside the road on one side, per sample. Lateral distances are from the centreline. */
export interface Side {
  /** +1 left of the racing direction, −1 right. */
  sign: number;
  room: Float32Array;
  barrier: Float32Array;
  barrierType: Uint8Array;
  /** Debris fence on top of the barrier (in front of the public). */
  fence: Uint8Array;
  runoffFrom: Float32Array;
  runoffTo: Float32Array;
  runoffType: Uint8Array;
  kerb: Float32Array;
  /** Ground stays level with the road out to here. */
  platform: Float32Array;
  /** Something built stands here (stands, pits): no trees, posts or boards. */
  busy: Uint8Array;
  /** How far out the strips laid beside the road reach (set by the road builder). */
  cover: Float32Array;
}

export interface Pit {
  sign: number;
  /** Along the lap (m from the line; negative = before it): lane, wall and garages. */
  from: number;
  to: number;
  wallFrom: number;
  wallTo: number;
  garageFrom: number;
  garageTo: number;
  /** Lateral distances from the centreline. */
  wallIn: number;
  wallOut: number;
  laneOut: number;
  buildingOut: number;
  paddockOut: number;
}

export interface Stand {
  sign: number;
  /** Samples, `to` may run past n (wraps). */
  from: number;
  to: number;
  front: number;
  depth: number;
  height: number;
  roof: boolean;
}

export interface Spot {
  i: number;
  sign: number;
  lat: number;
}

/** A TV camera position: on a scaffold tower by the track, or on the roof of a stand or the pits. */
export interface CameraSpot extends Spot {
  /** Height of the spot above the ground under it (the renderer raises the lens 5 m higher). */
  height: number;
  tower: boolean;
}

export interface Layout {
  speed: Float32Array;
  braking: Float32Array;
  racingLine: Float32Array;
  corners: Corner[];
  sides: [Side, Side];
  pit: Pit | null;
  stands: Stand[];
  /** Distance boards before heavy braking: sample, side, metres to the corner. */
  boards: Array<Spot & { metres: number }>;
  drsBoards: Spot[];
  marshals: Spot[];
  tvSpots: CameraSpot[];
  bridges: number[];
  /** Sign of the inside of the lap: −1 right (clockwise), +1 left. */
  inside: number;
}

const TOP_SPEED = 92;

/** Speed an F1 car can hold through a curve of radius r (m): grip grows with downforce. */
function cornerSpeed(r: number): number {
  if (r >= 255) return TOP_SPEED;
  return Math.min(TOP_SPEED, Math.sqrt((17.6 * r) / (1 - r / 260)));
}

export function wrap(i: number, n: number): number {
  return ((i % n) + n) % n;
}

/** Circular moving average with a window of ±radius samples. */
export function smoothLap(values: Float32Array, radius: number): void {
  const n = values.length;
  const copy = Float32Array.from(values);
  let sum = 0;
  for (let k = -radius; k <= radius; k++) sum += copy[wrap(k, n)];
  for (let i = 0; i < n; i++) {
    values[i] = sum / (2 * radius + 1);
    sum += copy[wrap(i + radius + 1, n)] - copy[wrap(i - radius, n)];
  }
}

export function planLayout(track: Track, field: Field, theme: Theme): Layout {
  const { n, spacing: ds, curvature, halfWidth: hw } = track;
  const at = (i: number) => wrap(i, n);
  const samples = (metres: number) => Math.max(1, Math.round(metres / ds));

  // ---------- Speed profile: what an F1 car would do here ----------
  const k3 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += curvature[at(i + k)];
    k3[i] = sum / 7;
  }
  const limit = Float32Array.from(k3, (k) => cornerSpeed(1 / Math.max(1e-6, Math.abs(k))));
  let slowest = 0;
  for (let i = 1; i < n; i++) if (limit[i] < limit[slowest]) slowest = i;
  const forward = Float32Array.from(limit);
  const speed = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 1; k <= n; k++) {
      const i = at(slowest + k);
      const prev = forward[at(i - 1)];
      forward[i] = Math.min(limit[i], Math.sqrt(prev * prev + 2 * Math.max(3, 16 - 0.15 * prev) * ds));
    }
  }
  speed.set(forward);
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 1; k <= n; k++) {
      const i = at(slowest - k);
      const next = speed[at(i + 1)];
      speed[i] = Math.min(speed[i], Math.sqrt(next * next + 2 * (25 + 0.25 * next) * ds));
    }
  }
  const braking = Float32Array.from(speed, (v, i) => clamp((forward[i] - v) / 30, 0, 1));

  // ---------- Corners ----------
  const corners: Corner[] = [];
  const bend = (i: number) => (Math.abs(k3[i]) > 1 / 230 ? Math.sign(k3[i]) : 0);
  let first = 0;
  while (first < n && bend(first) !== 0) first++;
  for (let k = 0; k < n; ) {
    const i = at(first + k);
    const sign = bend(i);
    if (sign === 0) {
      k++;
      continue;
    }
    let len = 0;
    while (len < n && bend(at(i + len)) === sign) len++;
    if (len >= 2) {
      let apex = i;
      for (let j = 0; j < len; j++) if (speed[at(i + j)] < speed[apex] || (speed[at(i + j)] === speed[apex] && Math.abs(k3[at(i + j)]) > Math.abs(k3[apex]))) apex = at(i + j);
      let brake = i;
      for (let j = 1; j < samples(450); j++) {
        const b = at(i - j);
        if (forward[b] - speed[b] < 1) break;
        brake = b;
      }
      // Braking may start inside the bend (a fast entry tightening up).
      if (brake === i) {
        for (let j = 0; j < len && at(i + j) !== apex; j++) {
          if (forward[at(i + j)] - speed[at(i + j)] > 1) {
            brake = at(i + j);
            break;
          }
        }
      }
      const entrySpeed = Math.max(speed[brake], speed[at(brake - 1)]);
      corners.push({
        start: i,
        apex,
        end: at(i + len - 1),
        sign,
        radius: 1 / Math.max(1e-6, Math.abs(k3[apex])),
        speed: speed[apex],
        entrySpeed,
        brake,
        heavy: entrySpeed - speed[apex] > 26,
      });
    }
    k += len;
  }

  // ---------- Racing line: outside at turn-in and exit, inside at the apex ----------
  const racingLine = new Float32Array(n);
  {
    const keys: Array<[number, number]> = [];
    const edge = hw - 1.3;
    for (const c of corners) {
      const tight = clamp((260 - c.radius) / 160, 0.25, 1);
      keys.push([c.start, c.sign * edge * tight], [c.apex, -c.sign * edge * tight], [c.end, c.sign * edge * tight]);
    }
    keys.sort((a, b) => a[0] - b[0]);
    if (keys.length) {
      for (let k = 0; k < keys.length; k++) {
        const [a, va] = keys[k];
        const [b0, vb] = keys[(k + 1) % keys.length];
        const b = b0 <= a ? b0 + n : b0;
        for (let j = a; j < b; j++) racingLine[at(j)] = va + ((vb - va) * (j - a)) / (b - a);
      }
      smoothLap(racingLine, 5);
      for (let i = 0; i < n; i++) racingLine[i] = clamp(racingLine[i], -hw + 1.1, hw - 1.1);
    }
  }

  // ---------- Each side: room, run-off, kerbs, barriers ----------
  const makeSide = (sign: number): Side => ({
    sign,
    room: Float32Array.from({ length: n }, (_, i) => field.room(i, sign, 160)),
    barrier: new Float32Array(n),
    barrierType: new Uint8Array(n),
    fence: new Uint8Array(n),
    runoffFrom: new Float32Array(n).fill(hw + 1.6),
    runoffTo: new Float32Array(n).fill(hw + 1.6),
    runoffType: new Uint8Array(n),
    kerb: new Float32Array(n),
    platform: new Float32Array(n),
    busy: new Uint8Array(n),
    cover: new Float32Array(n).fill(hw),
  });
  const sides: [Side, Side] = [makeSide(1), makeSide(-1)];
  const sideOf = (sign: number) => (sign > 0 ? sides[0] : sides[1]);
  for (const side of sides) smoothMin(side.room, 3);

  // Run-off on the outside of every corner taken at speed: gravel where it is fast, asphalt
  // where it is slow (as the modern circuits do), sized by the speed it has to absorb.
  const width = [new Float32Array(n), new Float32Array(n)];
  const kind = [new Uint8Array(n), new Uint8Array(n)];
  for (const c of corners) {
    if (theme.runoff <= 0 && !c.heavy) continue;
    const outside = c.sign > 0 ? 0 : 1;
    const slow = c.speed < 31 || theme.id === 'desert';
    const w = clamp(4 + 0.34 * c.entrySpeed, 9, 40) * (theme.runoff > 0 ? theme.runoff : 0.4);
    // From part-way down the braking zone (or a little before a corner taken without braking)
    // to beyond the exit, where a car that ran wide would still be sliding.
    const braking = wrap(c.start - c.brake, n);
    const from = c.heavy ? at(c.brake + Math.round(braking * 0.45)) : at(c.start - samples(25));
    const total = wrap(c.end - from, n) + samples(clamp(c.speed * 1.1, 25, 90));
    for (let j = 0; j <= total; j++) {
      const i = at(from + j);
      const t = j / total;
      const ramp = Math.min(clamp(t / 0.25, 0, 1), clamp((1 - t) / 0.35, 0, 1));
      const value = w * ramp * ramp * (3 - 2 * ramp);
      if (value > width[outside][i]) {
        width[outside][i] = value;
        kind[outside][i] = slow ? Runoff.Asphalt : Runoff.Gravel;
      }
    }
  }

  // Kerbs: inside at the apex, outside where the car turns in and where it runs out wide.
  for (const c of corners) {
    if (c.radius > 400) continue;
    const inside = sideOf(-c.sign);
    const outside = sideOf(c.sign);
    const len = wrap(c.end - c.start, n);
    const half = clamp(Math.round(len * 0.35), 2, 9);
    const w = c.radius < 150 ? 1.5 : 1.1;
    for (let j = -half; j <= half; j++) inside.kerb[at(c.apex + j)] = Math.max(inside.kerb[at(c.apex + j)], w);
    for (let j = -4; j <= 2; j++) outside.kerb[at(c.end + j)] = Math.max(outside.kerb[at(c.end + j)], w + 0.4);
    if (c.heavy) for (let j = -2; j <= 1; j++) outside.kerb[at(c.start + j)] = Math.max(outside.kerb[at(c.start + j)], w);
  }
  // No kerbs on the grid and the line.
  for (let j = -40; j <= 6; j++) for (const side of sides) side.kerb[at(j)] = 0;

  const inside = (() => {
    let turn = 0;
    for (let i = 0; i < n; i++) turn += curvature[i];
    return turn > 0 ? -1 : 1;
  })();

  // ---------- Pit lane, garages and paddock beside the start/finish straight ----------
  let back = 0;
  while (back < samples(420) && Math.abs(k3[at(-back - 1)]) < 1 / 220) back++;
  let ahead = 0;
  while (ahead < samples(260) && Math.abs(k3[at(ahead + 1)]) < 1 / 220) ahead++;
  let pit: Pit | null = null;
  const pitRoom = (sign: number, a: number, b: number) => {
    const side = sideOf(sign);
    let low = Infinity;
    for (let i = a; i <= b; i++) low = Math.min(low, side.room[at(i)]);
    return low;
  };
  {
    const a = -back + samples(30);
    const b = ahead - samples(20);
    if (b - a >= samples(150)) {
      const inRoom = pitRoom(inside, a + samples(60), b - samples(40));
      const outRoom = pitRoom(-inside, a + samples(60), b - samples(40));
      // Pits go on the inside of the lap, as on most circuits, unless it is too cramped there.
      const sign = inRoom >= hw + 26 || inRoom >= outRoom ? inside : -inside;
      const room = sign === inside ? inRoom : outRoom;
      const wallIn = hw + 0.9;
      const wallOut = hw + 1.5;
      const lane = clamp(room - wallOut - 12, 7.5, 12.5);
      const laneOut = wallOut + lane;
      const building = clamp(room - laneOut - 4, 7, 17);
      const buildingOut = laneOut + building;
      const paddockOut = buildingOut + clamp(room - buildingOut - 4, 0, 36);
      const from = a * ds;
      const to = b * ds;
      const taper = Math.min(90, (to - from) * 0.22);
      const garageFrom = from + taper + 20;
      const garageTo = to - taper * 0.8;
      pit = {
        sign, from, to, wallFrom: from + taper, wallTo: to - taper * 0.6, garageFrom, garageTo,
        wallIn, wallOut, laneOut, buildingOut, paddockOut,
      };
    }
  }

  // ---------- Barriers ----------
  for (let s = 0; s < 2; s++) {
    const side = sides[s];
    for (let i = 0; i < n; i++) {
      const w = width[s][i];
      side.runoffType[i] = w > 1 ? kind[s][i] : Runoff.None;
      side.runoffTo[i] = side.runoffFrom[i] + w;
      const verge = theme.vergeWidth;
      side.barrier[i] = w > 1 ? side.runoffTo[i] + 4 : hw + verge;
      side.barrierType[i] = theme.id === 'city' ? Barrier.Wall : w > 1 ? (side.runoffType[i] === Runoff.Gravel ? Barrier.Tyres : Barrier.Blocks) : Barrier.Armco;
    }
    // Keep barriers off the other stretches of road, then smooth their line.
    for (let i = 0; i < n; i++) side.barrier[i] = Math.min(side.barrier[i], side.room[i] - 2.5);
    smoothLap(side.barrier, 4);
    for (let i = 0; i < n; i++) {
      side.barrier[i] = Math.max(hw + 0.6, Math.min(side.barrier[i], side.room[i] - 2));
      side.runoffTo[i] = Math.max(side.runoffFrom[i], Math.min(side.runoffTo[i], side.barrier[i] - 1.5));
      if (side.runoffTo[i] - side.runoffFrom[i] < 2) side.runoffType[i] = Runoff.None;
    }
    smoothLap(side.runoffTo, 1);
    // Short runs of one barrier kind look like mistakes: absorb them into their neighbours.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const t = side.barrierType[i];
        let len = 0;
        while (len < 6 && side.barrierType[at(i + len)] === t) len++;
        if (len < 4 && side.barrierType[at(i - 1)] === side.barrierType[at(i + len)]) {
          for (let j = 0; j < len; j++) side.barrierType[at(i + j)] = side.barrierType[at(i - 1)];
        }
      }
    }
  }

  // The pit wall replaces the barrier on its side; the other side gets a wall and fence.
  if (pit) {
    const side = sideOf(pit.sign);
    const other = sideOf(-pit.sign);
    for (let s = Math.floor(pit.from / ds); s <= Math.ceil(pit.to / ds); s++) {
      const i = at(s);
      const metres = s * ds;
      side.runoffType[i] = Runoff.None;
      side.runoffTo[i] = side.runoffFrom[i];
      side.kerb[i] = 0;
      side.busy[i] = 1;
      if (metres >= pit.wallFrom && metres <= pit.wallTo) {
        side.barrierType[i] = Barrier.None;
        side.barrier[i] = pit.wallIn;
      } else {
        // Tapers: the barrier steps out behind the pit lane as it opens.
        side.barrier[i] = Math.max(side.barrier[i], Math.min(pit.laneOut + 2, side.room[i] - 2));
        side.barrierType[i] = Barrier.Wall;
      }
      if (metres > pit.garageFrom - 40 && metres < pit.garageTo + 30) {
        other.barrierType[i] = Barrier.Wall;
        other.fence[i] = 1;
      }
    }
  }

  // ---------- Grandstands ----------
  const stands: Stand[] = [];
  const free = (side: Side, a: number, b: number) => {
    for (let i = a; i <= b; i++) if (side.busy[at(i)]) return false;
    return true;
  };
  const addStand = (sign: number, a: number, b: number, maxDepth: number, height: number, roof: boolean) => {
    const side = sideOf(sign);
    if (!free(side, a, b)) return false;
    let front = 0;
    let room = Infinity;
    for (let i = a; i <= b; i++) {
      front = Math.max(front, side.barrier[at(i)] + 4.5);
      room = Math.min(room, side.room[at(i)]);
    }
    const depth = Math.min(maxDepth, room - front - 4);
    if (depth < 9) return false;
    stands.push({ sign, from: wrap(a, n), to: wrap(a, n) + (b - a), front, depth, height: Math.min(height, depth * 0.75), roof });
    for (let i = a - 2; i <= b + 2; i++) {
      side.busy[at(i)] = 1;
      if (side.barrierType[at(i)] !== Barrier.None) side.barrierType[at(i)] = Barrier.Wall;
      side.fence[at(i)] = 1;
    }
    return true;
  };
  {
    const mainSign = pit ? -pit.sign : -inside;
    const a = pit ? Math.round(pit.garageFrom / ds) - 4 : -samples(160);
    const b = pit ? Math.round(pit.garageTo / ds) + 2 : samples(60);
    // A long main grandstand in a few blocks, as real ones are, with gaps for stairs and exits.
    const blocks = Math.max(1, Math.round(((b - a) * ds) / 75));
    const per = Math.floor((b - a) / blocks);
    for (let k = 0; k < blocks; k++) addStand(mainSign, a + k * per, a + (k + 1) * per - 2, 26, 15, true);
  }
  const ranked = corners.filter((c) => c.entrySpeed - c.speed > 12).sort((p, q) => q.entrySpeed - q.speed - (p.entrySpeed - p.speed));
  let cornerStands = 0;
  for (const c of ranked) {
    if (cornerStands >= 5) break;
    const outside = c.sign;
    const a = c.start - samples(70);
    const b = c.apex + samples(10);
    if (addStand(outside, a, b, 20, 11, cornerStands % 2 === 0)) cornerStands++;
    else if (c.speed < 25 && addStand(-outside, c.apex - samples(30), c.apex + samples(30), 16, 9, false)) cornerStands++;
  }

  // Ground level out to the barriers, run-off, stands and pits.
  for (const side of sides) {
    for (let i = 0; i < n; i++) side.platform[i] = Math.max(hw + 14, side.barrier[i] + 9, side.runoffTo[i] + 7);
    for (const st of stands) {
      if (st.sign !== side.sign) continue;
      for (let i = st.from - 3; i <= st.to + 3; i++) side.platform[at(i)] = Math.max(side.platform[at(i)], st.front + st.depth + 6);
    }
    if (pit && pit.sign === side.sign) {
      for (let s = Math.floor(pit.from / ds) - 4; s <= Math.ceil(pit.to / ds) + 4; s++) {
        side.platform[at(s)] = Math.max(side.platform[at(s)], pit.paddockOut + 6);
      }
    }
    for (let i = 0; i < n; i++) side.platform[i] = Math.min(side.platform[i], Math.max(hw + 3, side.room[i] + 4));
    smoothMax(side.platform, 4);
  }

  // ---------- Boards, posts and camera spots ----------
  const boards: Layout['boards'] = [];
  for (const c of corners) {
    if (!c.heavy) continue;
    const side = sideOf(c.sign);
    for (const metres of [150, 100, 50]) {
      const i = at(c.start - samples(metres));
      // Only on the approach straight, not round another bend.
      if (Math.abs(k3[i]) > 1 / 300 || side.barrier[i] < hw + 3.2) continue;
      boards.push({ i, sign: c.sign, lat: hw + Math.min(2.6, (side.barrier[i] - hw) * 0.5), metres });
    }
  }
  const drsBoards: Spot[] = [];
  for (let i = 0; i < n; i++) {
    if (track.drs[i] && !track.drs[at(i - 1)]) {
      // On the side with more room, never in the pit lane.
      const sign = sides[1].busy[i] || (!sides[0].busy[i] && sides[0].barrier[i] >= sides[1].barrier[i]) ? 1 : -1;
      const side = sideOf(sign);
      if (!side.busy[i] && side.barrier[i] > hw + 2.6) drsBoards.push({ i, sign, lat: hw + Math.min(2.2, (side.barrier[i] - hw) * 0.5) });
    }
  }
  const marshals: Spot[] = [];
  const every = samples(280);
  for (let k = 0; k * every < n - every / 2; k++) {
    const i = at(k * every + samples(90));
    const sign = k % 2 ? 1 : -1;
    for (const s of [sign, -sign]) {
      const side = sideOf(s);
      const lat = side.barrier[i] + 3;
      if (!side.busy[i] && side.room[i] > lat + 4) {
        marshals.push({ i, sign: s, lat });
        side.busy[i] = 1;
        break;
      }
    }
  }
  const tvSpots: CameraSpot[] = [];
  const gap = samples(120);
  const standAt = (i: number, sign: number) => stands.find((st) => st.sign === sign && wrap(i - st.from, n) <= st.to - st.from);
  for (let i = 0; i < n; i += gap) {
    // Prefer the outside of the bend ahead, where a camera sees the car come towards it.
    let preferred = 1;
    for (const c of corners) {
      if (wrap(c.start - i, n) < samples(250)) {
        preferred = c.sign;
        break;
      }
    }
    for (const s of [preferred, -preferred]) {
      const side = sideOf(s);
      // In town the camera stands on the pavement between the barrier and the buildings.
      const street = theme.id === 'city';
      const lat = side.barrier[i] + (street ? 1.8 : 6);
      if (!side.busy[i] && side.room[i] > lat + 3) {
        tvSpots.push({ i, sign: s, lat, height: 7, tower: !street });
        break;
      }
      // Where the ground is taken, the camera stands on the roof (not right by the line, where
      // the start gantry would cut across its view).
      const nearLine = Math.min(i, n - i) * ds < 70;
      const st = nearLine ? undefined : standAt(i, s);
      if (st) {
        // At the front edge of the roof, or above the back row of an open stand.
        const lat = st.roof ? st.front - st.depth * 0.18 - 0.6 : st.front + st.depth + 0.5;
        const top = st.roof ? 2.2 + st.height + 5.5 : 2.2 + st.height + 1.3;
        tvSpots.push({ i, sign: s, lat, height: top + 3 - 5, tower: false });
        break;
      }
    }
  }
  // One bridge over the longest straight away from the pits, if both sides have room for its towers.
  const bridges: number[] = [];
  {
    let bestLen = 0;
    let best = -1;
    for (let i = 0; i < n; ) {
      if (Math.abs(k3[i]) < 1 / 600) {
        let len = 0;
        while (len < n && Math.abs(k3[at(i + len)]) < 1 / 600) len++;
        const mid = at(i + Math.floor(len / 2));
        const nearPit = pit && Math.abs(((mid * ds + track.length / 2) % track.length) - track.length / 2) < 400;
        if (len > bestLen && !nearPit && sides[0].room[mid] > sides[0].barrier[mid] + 5 && sides[1].room[mid] > sides[1].barrier[mid] + 5) {
          bestLen = len;
          best = mid;
        }
        i += Math.max(1, len);
      } else i++;
    }
    if (best >= 0 && bestLen * ds > 350) bridges.push(best);
  }

  return { speed, braking, racingLine, corners, sides, pit, stands, boards, drsBoards, marshals, tvSpots, bridges, inside };
}

/** Running minimum over ±radius, so a narrow spot narrows its neighbours too. */
function smoothMin(values: Float32Array, radius: number): void {
  const n = values.length;
  const copy = Float32Array.from(values);
  for (let i = 0; i < n; i++) {
    let m = Infinity;
    for (let k = -radius; k <= radius; k++) m = Math.min(m, copy[wrap(i + k, n)]);
    values[i] = m;
  }
}

/** Running maximum over ±radius, then a moving average, for smooth platform edges. */
function smoothMax(values: Float32Array, radius: number): void {
  const n = values.length;
  const copy = Float32Array.from(values);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let k = -radius; k <= radius; k++) m = Math.max(m, copy[wrap(i + k, n)]);
    values[i] = m;
  }
  smoothLap(values, radius);
}

/** Garage bays along the pit lane ([from, to], metres along the lap) and the race-control block. */
export function garageBays(pit: Pit): { bays: Array<[number, number]>; control: [number, number] } {
  const control: [number, number] = [pit.garageTo - 22, pit.garageTo];
  const length = control[0] - 2 - pit.garageFrom;
  const count = Math.max(1, Math.round(length / 13.5));
  const w = length / count;
  const bays: Array<[number, number]> = [];
  for (let k = 0; k < count; k++) bays.push([pit.garageFrom + k * w, pit.garageFrom + (k + 1) * w]);
  return { bays, control };
}
