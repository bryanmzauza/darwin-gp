/**
 * The order of the online ranking. Pure (no Node, no DOM), so the server that keeps the ranking and
 * any page that shows one order drivers alike.
 */
import type { AlgorithmId } from '../evolution';
import { compareOverall, overallOf, poleTimes, type CircuitResult, type Overall } from './evaluation';
import type { CircuitRow, OverallRow } from './rankingProtocol';
import { BRAIN_VERSION } from './version';

/** A driver the ranking orders. */
export interface RankedEntry {
  id: string;
  name: string;
  /** Order of arrival, from the first driver ever sent: the earlier one wins a tie. */
  seq: number;
  brainVersion: string;
  algorithm: AlgorithmId;
  trackId: string;
  generation: number;
  /** Its checked times, one per circuit. */
  results: CircuitResult[];
  ancestor?: { id: string; name: string };
}

/**
 * Only drivers of this simulator. One of another version raced in different physics, so its times
 * say nothing next to these; it stays stored, but it is never ranked.
 */
function current(entries: readonly RankedEntry[]): RankedEntry[] {
  return entries.filter((entry) => entry.brainVersion === BRAIN_VERSION);
}

/**
 * The ancestor, if any. Rows are built field by field, this one too, so that nothing else a stored
 * entry carries (the server's records hold the edit token's hash) ever reaches the public.
 */
function ancestorOf(entry: RankedEntry): Pick<OverallRow, 'ancestor'> {
  return entry.ancestor ? { ancestor: { id: entry.ancestor.id, name: entry.ancestor.name } } : {};
}

/** The whole overall ranking, best first. */
function overallOrder(entries: readonly RankedEntry[]): Array<{ entry: RankedEntry; overall: Overall }> {
  const poles = poleTimes();
  return current(entries)
    .map((entry) => ({ entry, overall: overallOf(entry.results, poles) }))
    .sort((a, b) => compareOverall(a.overall, b.overall) || a.entry.seq - b.entry.seq);
}

/**
 * The first `limit` rows of the overall ranking: more circuits completed first, then the smaller
 * mean gap to pole, then the earlier arrival.
 */
export function overallRanking(entries: readonly RankedEntry[], limit: number): OverallRow[] {
  return overallOrder(entries)
    .slice(0, Math.max(0, limit))
    .map(({ entry, overall }, index) => ({
      position: index + 1,
      id: entry.id,
      name: entry.name,
      completed: overall.completed,
      meanGap: overall.meanGap,
      algorithm: entry.algorithm,
      trackId: entry.trackId,
      generation: entry.generation,
      ...ancestorOf(entry),
    }));
}

/**
 * The first `limit` rows of one circuit's ranking: only drivers that completed it, the quicker lap
 * first, then the earlier arrival.
 */
export function circuitRanking(entries: readonly RankedEntry[], trackId: string, limit: number): CircuitRow[] {
  const laps: Array<{ entry: RankedEntry; lapTime: number }> = [];
  for (const entry of current(entries)) {
    const result = entry.results.find((candidate) => candidate.trackId === trackId);
    // A result read back from storage could say completed without a time: it has nothing to rank.
    if (result?.completed && result.lapTime !== null) laps.push({ entry, lapTime: result.lapTime });
  }
  return laps
    .sort((a, b) => a.lapTime - b.lapTime || a.entry.seq - b.entry.seq)
    .slice(0, Math.max(0, limit))
    .map(({ entry, lapTime }, index) => ({
      position: index + 1,
      id: entry.id,
      name: entry.name,
      lapTime,
      algorithm: entry.algorithm,
      trackId: entry.trackId,
      generation: entry.generation,
      ...ancestorOf(entry),
    }));
}

/** Where a driver stands in the whole overall ranking, from 1; null if it is not ranked. */
export function overallPosition(entries: readonly RankedEntry[], id: string): number | null {
  const index = overallOrder(entries).findIndex(({ entry }) => entry.id === id);
  return index < 0 ? null : index + 1;
}
