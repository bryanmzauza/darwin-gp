import { Material, type MaterialId } from '../mesh';
import { FINE, REACH, smooth, TILE, type Field } from './field';
import { Layer, mix, shade, type ChunkSink, type RGB } from './geometry';
import type { Layout } from './layout';
import { fbm, hash2 } from './noise';
import { polygonDistance, type Theme } from './themes';

/** Cells per tile at each level of detail: 5 m, 20 m, 80 m and 160 m. */
const LEVELS = [TILE / FINE, 8, 2, 1];

/**
 * How wooded the land is at (x, z): 0 open, 1 forest. Shared by the terrain (woodland is drawn
 * as canopy from afar) and the vegetation (trees one by one near the track), so they agree.
 */
export function woodland(theme: Theme, x: number, z: number, clear: number): number {
  if (theme.woodland <= 0) return 0;
  const m = fbm(x / 520, z / 520, 4, 101) * 0.5 + 0.5;
  const threshold = 1 - theme.woodland;
  return smooth(threshold - 0.05, threshold + 0.05, m) * clear;
}

/** Ground colour and surface of the land at a point (not the trackside, which the road builder lays). */
export function landCover(field: Field, theme: Theme, layout: Layout, x: number, z: number, h: number, slope: number): [MaterialId, RGB] {
  const node = field.nodeAt(x, z);
  const d = node >= 0 && field.index[node] >= 0 ? field.dist[node] : Math.max(REACH, field.macroDistanceAt(x, z));
  // Next to the track: the mown verge, out to a little behind the barriers.
  let barrier = 0;
  let platform = 0;
  if (node >= 0 && field.index[node] >= 0) {
    const side = field.lat[node] >= 0 ? layout.sides[0] : layout.sides[1];
    barrier = side.barrier[field.index[node]];
    platform = side.platform[field.index[node]];
  }
  if (field.isWater(x, z)) return [Material.Sand, theme.sandy ? shade(theme.sand, 0.75) : [0.32, 0.33, 0.3]];
  if (theme.id === 'city') {
    const tint = theme.tint?.(h, slope, x, z);
    if (tint) return [Material.Grass, tint];
    const v = hash2(Math.floor(x / 37), Math.floor(z / 37), 3);
    // Pavement and squares, with a few gardens.
    if (v > 0.86 && d > barrier + 6) return [Material.Grass, [0.33, 0.45, 0.24]];
    return [Material.Asphalt, shade(theme.land, 0.9 + 0.12 * v)];
  }
  const clear = smooth(platform + 4, platform + 30, d);
  const wood = woodland(theme, x, z, clear);
  const tint = theme.tint?.(h, slope, x, z);
  if (tint) return [Material.Grass, mix(tint, theme.canopy, wood * 0.6)];
  // Woods: the colour blends across the edge, so the switch of surface between two triangles
  // of a coarse tile does not show as a staircase from the air.
  const canopy = shade(theme.canopy, 0.9 + 0.2 * fbm(x / 150, z / 150, 2, 7));
  if (wood > 0.5) return [Material.Canopy, mix(canopy, theme.land, smooth(0.75, 0.5, wood) * 0.35)];
  const edge = smooth(0.25, 0.5, wood) * 0.6;
  if (d < barrier + 6) return [theme.sandy ? Material.Sand : Material.Grass, theme.verge];
  // Open land: a patchwork of meadows or fields further out, plainer close to the track.
  const patch = hash2(Math.floor((x * 0.8 + z * 0.6) / 140), Math.floor((-x * 0.6 + z * 0.8) / 95), 17);
  const far = smooth(250, 600, d);
  const dry = 0.5 + 0.5 * fbm(x / 400, z / 400, 3, 13);
  let c = mix(theme.land, theme.dryLand, dry * 0.7 + far * (patch > 0.7 ? 0.5 : 0) * patch);
  c = mix(shade(c, 1 + far * (patch - 0.5) * 0.18), canopy, edge);
  if (theme.id === 'coast') {
    // Dunes: marram grass over most of them, bare sand on the crests and along the beach.
    const beach = field.water ? smooth(260, 120, polygonDistance(field.water.polygon, x, z)) : 0;
    const bare = Math.max(beach, smooth(0.25, 0.55, fbm(x / 90, z / 90, 3, 19) + slope * 0.8));
    if (bare > 0.5) return [Material.Sand, mix(theme.sand, theme.dryLand, 0.25 * (1 - bare))];
    return [Material.Grass, mix(theme.land, theme.dryLand, 0.5 + 0.5 * fbm(x / 150, z / 150, 2, 23))];
  }
  if (theme.sandy) {
    const rough = smooth(0.1, 0.4, fbm(x / 60, z / 60, 2, 19));
    return [Material.Sand, mix(theme.sand, theme.dryLand, rough * 0.4)];
  }
  return [Material.Grass, c];
}

/**
 * The ground as tiles of 160 m. Tiles that the circuit touches use the 5 m grid; the ones around
 * them 20 m; then 80 m and 160 m out to the edge of the landscape. Where a tile meets a coarser
 * neighbour its edge vertices are put on the neighbour's straight edge, so there are no cracks.
 * A skirt runs from the edge of the tiles out to the horizon.
 */
export function buildTerrain(sink: ChunkSink, field: Field, theme: Theme, layout: Layout): void {
  const tiles = field.macroN - 1;
  const level = new Uint8Array(tiles * tiles);
  const fineX0 = Math.round((field.originX - field.macroOriginX) / TILE);
  const fineZ0 = Math.round((field.originZ - field.macroOriginZ) / TILE);
  const fineTX = Math.round(((field.nx - 1) * FINE) / TILE);
  const fineTZ = Math.round(((field.nz - 1) * FINE) / TILE);
  const chunkX0 = Math.round((sink.originX - field.macroOriginX) / TILE);
  const chunkZ0 = Math.round((sink.originZ - field.macroOriginZ) / TILE);
  const chunkTX = (sink.nx * sink.size) / TILE;
  const chunkTZ = (sink.nz * sink.size) / TILE;
  const perTile = TILE / FINE;
  for (let tz = 0; tz < tiles; tz++) {
    for (let tx = 0; tx < tiles; tx++) {
      let l = 3;
      const fx = tx - fineX0;
      const fz = tz - fineZ0;
      if (fx >= 0 && fz >= 0 && fx < fineTX && fz < fineTZ) {
        l = 1;
        // Fine where the circuit shapes the ground.
        for (let gz = fz * perTile; gz <= (fz + 1) * perTile && l === 1; gz += 4) {
          for (let gx = fx * perTile; gx <= (fx + 1) * perTile; gx += 4) {
            if (field.index[gz * field.nx + gx] >= 0) {
              l = 0;
              break;
            }
          }
        }
      } else if (tx >= chunkX0 && tz >= chunkZ0 && tx < chunkX0 + chunkTX && tz < chunkZ0 + chunkTZ) {
        l = 1;
      } else {
        const cx = field.macroOriginX + (tx + 0.5) * TILE - field.centerX;
        const cz = field.macroOriginZ + (tz + 0.5) * TILE - field.centerZ;
        l = Math.max(Math.abs(cx), Math.abs(cz)) < field.extent * 0.45 ? 2 : 3;
      }
      level[tz * tiles + tx] = l;
    }
  }
  const levelAt = (tx: number, tz: number) => (tx < 0 || tz < 0 || tx >= tiles || tz >= tiles ? 3 : level[tz * tiles + tx]);

  for (let tz = 0; tz < tiles; tz++) {
    for (let tx = 0; tx < tiles; tx++) {
      const l = levelAt(tx, tz);
      const cells = LEVELS[l];
      const step = TILE / cells;
      const x0 = field.macroOriginX + tx * TILE;
      const z0 = field.macroOriginZ + tz * TILE;
      // Coarser neighbours: how many cells their shared edge has.
      const west = LEVELS[Math.max(l, levelAt(tx - 1, tz))];
      const east = LEVELS[Math.max(l, levelAt(tx + 1, tz))];
      const north = LEVELS[Math.max(l, levelAt(tx, tz - 1))];
      const south = LEVELS[Math.max(l, levelAt(tx, tz + 1))];
      const height = (gx: number, gz: number): number => {
        const x = x0 + gx * step;
        const z = z0 + gz * step;
        if (gx === 0 && west < cells) return edge(x0, z0, z - z0, west, false);
        if (gx === cells && east < cells) return edge(x0 + TILE, z0, z - z0, east, false);
        if (gz === 0 && north < cells) return edge(x0, z0, x - x0, north, true);
        if (gz === cells && south < cells) return edge(x0, z0 + TILE, x - x0, south, true);
        return field.heightAt(x, z);
      };
      // A point on a coarse edge: straight between the coarse vertices on either side.
      const edge = (ex: number, ez: number, along: number, count: number, horizontal: boolean): number => {
        const coarse = TILE / count;
        const k = Math.min(count - 1, Math.floor(along / coarse));
        const t = (along - k * coarse) / coarse;
        const a = horizontal ? field.heightAt(ex + k * coarse, ez) : field.heightAt(ex, ez + k * coarse);
        const b = horizontal ? field.heightAt(ex + (k + 1) * coarse, ez) : field.heightAt(ex, ez + (k + 1) * coarse);
        return a + (b - a) * t;
      };
      const centerX = x0 + TILE / 2;
      const centerZ = z0 + TILE / 2;
      const inChunks = tx >= chunkX0 && tz >= chunkZ0 && tx < chunkX0 + chunkTX && tz < chunkZ0 + chunkTZ;
      const chunk = inChunks ? sink.chunkAt(centerX, centerZ) : sink.count - 1;
      const g = sink.of(Layer.Ground, chunk, Material.Grass);
      const first = g.vertexCount;
      const hs = new Float32Array((cells + 1) * (cells + 1));
      for (let gz = 0; gz <= cells; gz++) for (let gx = 0; gx <= cells; gx++) hs[gz * (cells + 1) + gx] = height(gx, gz);
      for (let gz = 0; gz <= cells; gz++) {
        for (let gx = 0; gx <= cells; gx++) {
          const x = x0 + gx * step;
          const z = z0 + gz * step;
          const k = gz * (cells + 1) + gx;
          let h = hs[k];
          const hl = gx > 0 ? hs[k - 1] : field.heightAt(x - step, z);
          const hr = gx < cells ? hs[k + 1] : field.heightAt(x + step, z);
          const hu = gz > 0 ? hs[k - cells - 1] : field.heightAt(x, z - step);
          const hd = gz < cells ? hs[k + cells + 1] : field.heightAt(x, z + step);
          const sx = -(hr - hl) / (2 * step);
          const sz = -(hd - hu) / (2 * step);
          const len = Math.hypot(sx, 1, sz);
          const [material, color] = landCover(field, theme, layout, x, z, h, Math.hypot(sx, sz));
          // Under the road and the strips laid beside it the ground drops a little, so they
          // always lie on top of it (averaging the road's edge height over a dip can leave the
          // ground a few centimetres proud of the asphalt).
          if (l === 0) {
            const node = field.nodeAt(x, z);
            if (node >= 0 && field.index[node] >= 0) {
              const d = field.dist[node];
              const i = field.index[node];
              const side = field.lat[node] >= 0 ? layout.sides[0] : layout.sides[1];
              const hw = field.track.halfWidth;
              let drop = 0.15 * (1 - smooth(side.cover[i] - 5, side.cover[i], d));
              if (d < hw - 3.6) drop = 0.4;
              else if (d < hw + 1) drop = Math.max(drop, 0.2);
              h -= drop;
            }
          }
          g.material = material;
          g.vertex(x, h, z, sx / len, 1 / len, sz / len, color);
        }
      }
      for (let gz = 0; gz < cells; gz++) {
        for (let gx = 0; gx < cells; gx++) {
          const a = first + gz * (cells + 1) + gx;
          // Alternate the diagonal so long slopes do not show a sawtooth.
          if ((gx + gz) & 1) {
            g.tri(a, a + cells + 1, a + 1);
            g.tri(a + 1, a + cells + 1, a + cells + 2);
          } else {
            g.tri(a, a + cells + 2, a + 1);
            g.tri(a, a + cells + 1, a + cells + 2);
          }
        }
      }
    }
  }

  // Skirt from the edge of the tiles to the horizon, sloping to the landscape's mean level.
  const g = sink.of(Layer.Ground, sink.count - 1, theme.sandy ? Material.Sand : Material.Grass);
  const size = tiles * TILE;
  const ox = field.macroOriginX;
  const oz = field.macroOriginZ;
  const horizon = 60000;
  const ring: Array<[number, number]> = [];
  for (let k = 0; k < tiles; k++) ring.push([ox + k * TILE, oz]);
  for (let k = 0; k < tiles; k++) ring.push([ox + size, oz + k * TILE]);
  for (let k = 0; k < tiles; k++) ring.push([ox + size - k * TILE, oz + size]);
  for (let k = 0; k < tiles; k++) ring.push([ox, oz + size - k * TILE]);
  const cx = ox + size / 2;
  const cz = oz + size / 2;
  const far = theme.sandy ? theme.sand : shade(theme.land, 0.92);
  const inner: number[] = [];
  const outer: number[] = [];
  for (const [x, z] of ring) {
    const h = field.heightAt(x, z);
    inner.push(g.vertex(x, h, z, 0, 1, 0, far));
    const dx = x - cx;
    const dz = z - cz;
    const scale = horizon / Math.max(Math.abs(dx), Math.abs(dz));
    const wet = field.isWater(cx + dx * 1.2, cz + dz * 1.2);
    outer.push(g.vertex(cx + dx * scale, wet ? (field.water?.level ?? 0) - 10 : Math.min(h, field.heightAt(cx, cz) + 40), cz + dz * scale, 0, 1, 0, far));
  }
  for (let k = 0; k < ring.length; k++) {
    const j = (k + 1) % ring.length;
    g.quad(inner[k], inner[j], outer[j], outer[k]);
  }

  // The sea: one plane at sea level; the land hides it everywhere but where it dips below.
  if (field.water) {
    const w = sink.of(Layer.Flat, sink.count - 1, Material.Water);
    const y = field.water.level;
    const c = field.water.color;
    const a = w.vertex(cx - horizon, y, cz - horizon, 0, 1, 0, c);
    const b = w.vertex(cx + horizon, y, cz - horizon, 0, 1, 0, c);
    const d = w.vertex(cx + horizon, y, cz + horizon, 0, 1, 0, c);
    const e = w.vertex(cx - horizon, y, cz + horizon, 0, 1, 0, c);
    w.quad(a, b, d, e);
  }
}
