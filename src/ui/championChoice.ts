/**
 * Which shipped champion goes with the circuit on screen. No DOM here, so the tests run it under
 * Node; main.ts and the circuit card show it.
 */
import { UNIVERSAL_ID, type ChampionEntry } from '../core/champions';
import type { SimConfig } from '../core/config';
import { decodeGenome } from '../core/genomeCodec';
import { genomeSize } from '../core/network';
import { netShape } from '../core/simulation';
import type { Track } from '../core/track';
import { BRAIN_VERSION } from '../core/version';

export interface ChampionPick {
  genome: Float32Array;
  /** The driver trained on the real circuits for the drawn tracks, rather than this circuit's own. */
  universal: boolean;
  /** Its checked lap on this circuit, s; null for the universal driver. */
  lapTime: number | null;
}

/**
 * A real circuit's own champion, or the universal driver on a drawn track. A real circuit never
 * gets the universal driver: its card compares the champion's lap with that circuit's pole. Null
 * when none ships, or when the one that ships was trained in another simulator or does not read:
 * the same weights would drive another race there.
 */
export function pickChampion(track: Pick<Track, 'id' | 'info'>, entries: readonly ChampionEntry[], cfg: SimConfig): ChampionPick | null {
  const universal = track.info === undefined;
  const id = universal ? UNIVERSAL_ID : track.id;
  const entry = entries.find((candidate) => candidate.trackId === id);
  if (!entry || entry.brainVersion !== BRAIN_VERSION) return null;
  const genome = decodeGenome(entry.genome, genomeSize(netShape(cfg)));
  if (!genome) return null;
  return { genome, universal, lapTime: entry.lapTime };
}
