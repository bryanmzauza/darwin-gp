/**
 * Saved drivers, kept in this browser's localStorage. Pure (no DOM), so it runs under Node with a
 * fake Storage; the page passes its own.
 *
 * Storage is shared with every other tab of the page, can refuse writes at any moment (a private
 * window, a full quota) and holds whatever an older page or a hand edit left there. So every call
 * reads it again, everything read is checked, and a refused write keeps the visit's drivers in
 * memory instead of losing them.
 */
import type { SimConfig } from '../core/config';
import { CHECK_TRACK_IDS, type CircuitResult } from '../core/evaluation';
import { decodeGenome } from '../core/genomeCodec';
import { genomeSize } from '../core/network';
import { netShape } from '../core/simulation';
import { BRAIN_VERSION } from '../core/version';
import { algorithms, type AlgorithmId } from '../evolution';
import { readItem, writeItem } from './storage';

/** The format is in the key, so a later one can sit beside this one instead of misreading it. */
export const PILOTS_KEY = 'darwin-gp:pilotos:v1';

/**
 * A driver takes about 3 kB once its times are checked, more than half of it its genome: 50 of
 * them, some 150 kB, stay far inside any storage quota.
 */
export const MAX_PILOTS = 50;

export interface SavedPilot {
  id: string;
  name: string;
  /** Its weights, as encodeGenome writes them. */
  genome: string;
  /** The BRAIN_VERSION it was trained in: in another simulator the same weights drive another race. */
  brainVersion: string;
  algorithm: AlgorithmId;
  /** The circuit it was trained on. */
  trackId: string;
  generation: number;
  /** When it was saved, ISO 8601. */
  savedAt: string;
  /** The saved driver its training started from, if any. */
  ancestor?: { id: string; name: string };
  /** Its checked times, one per circuit of CHECK_TRACK_IDS in that order; absent until checked. */
  results?: CircuitResult[];
}

/**
 * What became of a driver given to `add`:
 *  - saved: written to storage;
 *  - kept: kept in memory only, because storage refused it;
 *  - full: refused, MAX_PILOTS are saved already.
 */
export type SaveOutcome = 'saved' | 'kept' | 'full';

export class PilotStore {
  /**
   * The list as JSON once storage has refused a write, null until then. From that write on it lives
   * here until the visit ends: storage no longer holds it, so reading storage again would lose the
   * drivers it refused.
   */
  private memory: string | null = null;

  /** `storage` defaults to localStorage; null means there is none. */
  constructor(private readonly storage?: Storage | null) {}

  /** False once storage has refused a write: the drivers are lost when the page closes. */
  get persistent(): boolean {
    return this.memory === null;
  }

  /** Every saved driver, newest first. */
  list(): SavedPilot[] {
    return this.read();
  }

  add(pilot: SavedPilot): SaveOutcome {
    const pilots = this.read();
    if (pilots.length >= MAX_PILOTS) return 'full';
    return this.write([pilot, ...pilots]) ? 'saved' : 'kept';
  }

  /** Renames a driver or records its times; false when it is not there, another tab may have deleted it. */
  update(id: string, change: { name?: string; results?: CircuitResult[] }): boolean {
    const pilots = this.read();
    const pilot = pilots.find((candidate) => candidate.id === id);
    if (!pilot) return false;
    if (change.name !== undefined) {
      pilot.name = change.name;
      // Its descendants name it by its last name once it is deleted, not by the one it had when they were saved.
      for (const other of pilots) if (other.ancestor?.id === id) other.ancestor.name = change.name;
    }
    if (change.results !== undefined) pilot.results = change.results;
    this.write(pilots);
    return true;
  }

  /** False when the driver is not there. */
  remove(id: string): boolean {
    const pilots = this.read();
    const rest = pilots.filter((pilot) => pilot.id !== id);
    if (rest.length === pilots.length) return false;
    this.write(rest);
    return true;
  }

  /**
   * The list as it stands now. Read again before every change, so that what another tab saved or
   * deleted meanwhile is never written over with this tab's older copy.
   */
  private read(): SavedPilot[] {
    const text = this.memory ?? readItem(PILOTS_KEY, this.storage);
    return text === null ? [] : parsePilots(text);
  }

  /** Stores the list; false when it could only be kept in memory. */
  private write(pilots: SavedPilot[]): boolean {
    const text = JSON.stringify(pilots);
    if (this.memory === null && writeItem(PILOTS_KEY, text, this.storage)) return true;
    this.memory = text;
    return false;
  }
}

/**
 * The genome of a driver that can race in this simulator, or null: one from another BRAIN_VERSION
 * would drive another race than the one it was saved with, and a genome that does not read is no driver.
 */
export function pilotGenome(pilot: SavedPilot, cfg: SimConfig): Float32Array | null {
  if (pilot.brainVersion !== BRAIN_VERSION) return null;
  return decodeGenome(pilot.genome, genomeSize(netShape(cfg)));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isAlgorithm = (value: unknown): value is AlgorithmId => algorithms.some((algorithm) => algorithm.id === value);

/** The valid drivers in stored text: anything else is dropped, and of two with one id the first stays. */
function parsePilots(text: string): SavedPilot[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const pilots: SavedPilot[] = [];
  const ids = new Set<string>();
  for (const entry of data) {
    const pilot = pilotFrom(entry);
    if (!pilot || ids.has(pilot.id)) continue;
    ids.add(pilot.id);
    pilots.push(pilot);
  }
  return pilots;
}

/**
 * The driver in one stored entry, or null if any field it needs is missing or of the wrong type.
 * Built field by field, so nothing else in the entry comes along. Another brainVersion is kept:
 * the page still lists it, as a driver that no longer runs.
 */
function pilotFrom(entry: unknown): SavedPilot | null {
  if (!isRecord(entry)) return null;
  const { id, name, genome, brainVersion, algorithm, trackId, generation, savedAt, ancestor, results } = entry;
  if (!isText(id) || !isText(name) || !isText(genome) || !isText(brainVersion) || !isText(trackId) || !isText(savedAt)) return null;
  if (!isAlgorithm(algorithm)) return null;
  if (!isNumber(generation) || !Number.isInteger(generation) || generation < 1) return null;
  const pilot: SavedPilot = { id, name, genome, brainVersion, algorithm, trackId, generation, savedAt };
  if (ancestor !== undefined) {
    if (!isRecord(ancestor) || !isText(ancestor.id) || !isText(ancestor.name)) return null;
    pilot.ancestor = { id: ancestor.id, name: ancestor.name };
  }
  // Times that cannot be trusted are forgotten rather than the driver: without them it is checked again.
  const times = resultsFrom(results);
  if (times) pilot.results = times;
  return pilot;
}

/**
 * Stored times, or null unless they are the times of exactly the circuits of CHECK_TRACK_IDS, in
 * that order, each with a lap time exactly when it completed. The page lists them against those
 * circuits and compares each lap with its circuit's pole: a time for a circuit with no pole, or a
 * completed circuit with no time, leaves nothing sound to compare.
 */
function resultsFrom(value: unknown): CircuitResult[] | null {
  if (!Array.isArray(value) || value.length !== CHECK_TRACK_IDS.length) return null;
  const results: CircuitResult[] = [];
  for (let i = 0; i < value.length; i++) {
    const result: unknown = value[i];
    if (!isRecord(result)) return null;
    const { trackId, completed, lapTime, distance } = result;
    if (trackId !== CHECK_TRACK_IDS[i] || typeof completed !== 'boolean' || !isNumber(distance)) return null;
    let lap: number | null = null;
    if (isNumber(lapTime)) lap = lapTime;
    else if (lapTime !== null) return null;
    if (completed !== (lap !== null)) return null;
    results.push({ trackId: CHECK_TRACK_IDS[i], completed, lapTime: lap, distance });
  }
  return results;
}
