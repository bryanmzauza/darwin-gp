import type { Track } from '../../../core/track';
import type { Vec3 } from '../math';
import { Field, TILE } from './field';
import { Frame } from './frame';
import { ChunkSink, pack, type PackedScene } from './geometry';
import { planLayout, type Layout } from './layout';
import { Occupancy } from './occupancy';
import { buildRoad } from './road';
import { buildCity, buildVenue } from './structures';
import { buildTerrain } from './terrain';
import { themeOf, type Atmosphere, type ThemeId } from './themes';
import { buildTrackside } from './trackside';
import { plant, PropSink, type PackedProps } from './vegetation';

export type { Atmosphere } from './themes';

/** What the cameras need to know about the ground. */
export interface Terrain {
  field: Field;
}

export interface TrackScene {
  terrain: Terrain;
  /** Trackside camera positions for the TV view (the renderer raises them onto their towers). */
  tvSpots: Vec3[];
  center: Vec3;
  radius: number;
  theme: ThemeId;
  atmosphere: Atmosphere;
  packed: PackedScene;
  props: PackedProps;
  layout: Layout;
  /** How long the build took and how big it came out, for diagnostics. */
  stats: { milliseconds: number; vertices: number; triangles: number; props: number; chunks: number };
}

/** Ground height at (x, z) in world metres (x east, z south). */
export function terrainHeight(t: Terrain, x: number, z: number): number {
  return t.field.heightAt(x, z);
}

/** Chunks for culling: 320 m squares over the circuit and the land a kilometre around it. */
const CHUNK = 2 * TILE;
const CHUNK_MARGIN = 6 * TILE;

/**
 * Builds everything static around a circuit, in this order: the field (where the track is from
 * any point), the layout (corners, run-off, barriers, pits, stands, posts), the ground's shape,
 * then the meshes (road, trackside, venue, town, terrain) and finally the trees.
 */
export function buildScene(track: Track): TrackScene {
  const started = performance.now();
  const { theme, water, inland } = themeOf(track);
  const field = new Field(track, theme, water, inland);
  const layout = planLayout(track, field, theme);
  field.shape((i, side) => (side > 0 ? layout.sides[0] : layout.sides[1]).platform[i]);
  const frame = new Frame(track, field);

  const width = (field.nx - 1) * 5 + 2 * CHUNK_MARGIN;
  const depth = (field.nz - 1) * 5 + 2 * CHUNK_MARGIN;
  const sink = new ChunkSink(field.originX - CHUNK_MARGIN, field.originZ - CHUNK_MARGIN, CHUNK, Math.ceil(width / CHUNK), Math.ceil(depth / CHUNK));
  const occupancy = new Occupancy(sink.originX, sink.originZ, sink.nx * CHUNK, sink.nz * CHUNK);

  buildRoad(sink, frame, layout, theme);
  buildTrackside(sink, frame, layout, theme, occupancy);
  buildVenue(sink, frame, layout, occupancy);
  if (theme.id === 'city') buildCity(sink, frame, field, layout, occupancy, 1100);
  buildTerrain(sink, field, theme, layout);
  const props = new PropSink(sink);
  const half = Math.max(track.maxX - track.minX, track.maxY - track.minY) / 2;
  plant(props, field, layout, theme, occupancy, half + theme.treeBand + 60);

  const packed = pack(sink);
  const packedProps = props.pack();
  const tvSpots: Vec3[] = layout.tvSpots.map((spot) => {
    const p = frame.ground(spot.i, spot.sign * spot.lat);
    return [p[0], p[1] + spot.height, p[2]];
  });
  let meanZ = 0;
  for (let i = 0; i < track.n; i++) meanZ += track.cz[i];
  meanZ /= track.n;
  return {
    terrain: { field },
    tvSpots,
    center: [(track.minX + track.maxX) / 2, meanZ, (track.minY + track.maxY) / 2],
    radius: half,
    theme: theme.id,
    atmosphere: theme.atmosphere,
    packed,
    props: packedProps,
    layout,
    stats: {
      milliseconds: performance.now() - started,
      vertices: packed.vertices.byteLength / 28,
      triangles: packed.indices.length / 3,
      props: packedProps.count,
      chunks: packed.chunks,
    },
  };
}
