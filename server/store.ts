/**
 * The ranked drivers, kept in one JSON file in the server's data folder.
 *
 * The file is written whole after every change, to a temporary file then renamed over the old one:
 * a rename swaps the file at once, so a server stopped in the middle of a write leaves the old file
 * or the new one, never part of one. Memory changes only once that write is done, so what the
 * server answers is always what a restart would read.
 *
 * A file it cannot read stops the server at the start instead of starting it empty, since the
 * first write would then replace every stored driver with nothing.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECK_TRACK_IDS, type CircuitResult } from '../src/core/evaluation';
import type { RankedEntry } from '../src/core/ranking';
import { BRAIN_VERSION } from '../src/core/version';
import { algorithms } from '../src/evolution';

/** A ranked driver as the server keeps it: what the ranking orders, and what only the server sees. */
export interface PilotRecord extends RankedEntry {
  /** Its weights, as encodeGenome writes them. */
  genome: string;
  /** Submission.hash: what tells a brain sent twice. */
  hash: string;
  /** When it arrived, ISO 8601. */
  submittedAt: string;
  /** SHA-256, in hex, of its edit token: the token itself is shown once and never kept. */
  tokenHash: string;
}

/** Another format gets another number, so that this server refuses it rather than misreading it. */
const FORMAT = 1;
/** The file in the data folder. */
export const FILE_NAME = 'ranking.json';

interface DataFile {
  format: typeof FORMAT;
  /** The seq of the next driver: one never comes back, not even a removed driver's. */
  nextSeq: number;
  pilots: readonly PilotRecord[];
}

export class PilotRecords {
  private pilots: readonly PilotRecord[];

  private constructor(
    private readonly dir: string,
    private readonly file: string,
    pilots: readonly PilotRecord[],
    private nextSeq: number,
  ) {
    this.pilots = frozen(pilots);
  }

  /** Reads DATA_DIR/ranking.json, or starts empty when there is no file; throws on a file it cannot read. */
  static load(dir: string): PilotRecords {
    const file = join(dir, FILE_NAME);
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      // No driver was ever stored here: the first write makes the file, and the folder if need be.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new PilotRecords(dir, file, [], 1);
      throw new Error(`cannot read ${file}: ${(error as Error).message}`, { cause: error });
    }
    const data = parseData(text);
    if (typeof data === 'string') throw new Error(`cannot read ${file}: ${data}`);
    return new PilotRecords(dir, file, data.pilots, data.nextSeq);
  }

  /** Every stored driver, of every BRAIN_VERSION, in order of arrival. */
  list(): readonly PilotRecord[] {
    return this.pilots;
  }

  byId(id: string): PilotRecord | undefined {
    return this.pilots.find((pilot) => pilot.id === id);
  }

  byHash(hash: string): PilotRecord | undefined {
    return this.pilots.find((pilot) => pilot.hash === hash);
  }

  /** Gives the record its seq, stores it and writes the file. */
  add(record: Omit<PilotRecord, 'seq'>): PilotRecord {
    const value = { ...record, seq: this.nextSeq };
    // Whatever is written must read back: a driver `load` refuses would keep the server from starting.
    const problem = recordProblem(value);
    if (problem) throw new Error(`refusing a malformed driver: ${problem}`);
    if (this.byId(record.id)) throw new Error(`refusing a second driver with id ${record.id}`);
    const pilot = copyRecord(value);
    this.commit([...this.pilots, pilot], this.nextSeq + 1);
    return pilot;
  }

  /** Renames it and every descendant's `ancestor.name`, as the page's store does; writes the file. */
  rename(id: string, name: string): PilotRecord | undefined {
    const pilot = this.byId(id);
    if (!pilot) return undefined;
    const renamed = { ...pilot, name };
    // A descendant names its ancestor by the ancestor's last name, and keeps it once that one is removed.
    this.commit(
      this.pilots.map((other) => {
        if (other === pilot) return renamed;
        return other.ancestor?.id === id ? { ...other, ancestor: { id, name } } : other;
      }),
      this.nextSeq,
    );
    return renamed;
  }

  /** False when there is no such driver. Its descendants keep its id and name as their ancestor. */
  remove(id: string): boolean {
    const pilots = this.pilots.filter((pilot) => pilot.id !== id);
    if (pilots.length === this.pilots.length) return false;
    this.commit(pilots, this.nextSeq);
    return true;
  }

  /**
   * Writes the new state, then takes it. A write that fails throws before anything here changed,
   * so no driver is ranked that a restart would not find, and no seq is used up.
   */
  private commit(pilots: readonly PilotRecord[], nextSeq: number): void {
    const data: DataFile = { format: FORMAT, nextSeq, pilots };
    const text = `${JSON.stringify(data)}\n`;
    const tmp = `${this.file}.tmp`;
    try {
      mkdirSync(this.dir, { recursive: true });
      // The data is on disk before the rename points the file at it: after a power loss the disk
      // could otherwise hold the rename without the data, an empty file. 0o600: it keeps token hashes.
      const fd = openSync(tmp, 'w', 0o600);
      try {
        writeFileSync(fd, text);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.file);
    } catch (error) {
      throw new Error(`cannot write ${this.file}: ${(error as Error).message}`, { cause: error });
    }
    syncFolder(this.dir);
    this.pilots = frozen(pilots);
    this.nextSeq = nextSeq;
  }
}

/**
 * Puts the folder's rename itself on disk. Best effort, so a failure is ignored: the new file is
 * whole on disk already, at worst a power loss brings back the old one, and Windows cannot open a
 * folder to sync it.
 */
function syncFolder(dir: string): void {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Nothing to do: see above.
  }
}

/**
 * The stored drivers, frozen. Callers get these very objects, and a change made to one of them
 * would reach the answers without ever reaching the file.
 */
function frozen(pilots: readonly PilotRecord[]): readonly PilotRecord[] {
  for (const pilot of pilots) {
    // Those kept from the last state are frozen already, results and ancestor included.
    if (Object.isFrozen(pilot)) continue;
    for (const result of pilot.results) Object.freeze(result);
    Object.freeze(pilot.results);
    if (pilot.ancestor) Object.freeze(pilot.ancestor);
    Object.freeze(pilot);
  }
  return Object.freeze(pilots);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
// JSON reads 1e999 as Infinity.
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const TEXT_FIELDS = ['id', 'name', 'brainVersion', 'trackId', 'genome', 'hash', 'submittedAt', 'tokenHash'] as const;

/** The drivers in a data file's text, or what keeps it from being read. */
function parseData(text: string): { nextSeq: number; pilots: PilotRecord[] } | string {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return `not JSON (${(error as Error).message})`;
  }
  if (!isObject(data)) return 'not a JSON object';
  if (data.format !== FORMAT) return `format ${JSON.stringify(data.format) ?? 'missing'}, this server reads format ${FORMAT}`;
  const { nextSeq, pilots: entries } = data;
  if (!isCount(nextSeq)) return 'nextSeq is not a whole number from 1';
  if (!Array.isArray(entries)) return 'pilots is not a list';
  const pilots: PilotRecord[] = [];
  const ids = new Set<string>();
  const seqs = new Set<number>();
  for (const [index, value] of entries.entries()) {
    const problem = recordProblem(value);
    if (problem) return `pilots[${index}]: ${problem}`;
    const pilot = copyRecord(value as PilotRecord);
    // An id names one driver to rename or remove; a seq at or past nextSeq would come round again.
    if (ids.has(pilot.id)) return `pilots[${index}]: id ${pilot.id} is used twice`;
    if (seqs.has(pilot.seq) || pilot.seq >= nextSeq) return `pilots[${index}]: seq ${pilot.seq} is used twice or not below nextSeq`;
    ids.add(pilot.id);
    seqs.add(pilot.seq);
    pilots.push(pilot);
  }
  return { nextSeq, pilots };
}

/** What is wrong with a stored driver, field by field; null when it reads as a PilotRecord. */
function recordProblem(value: unknown): string | null {
  if (!isObject(value)) return 'not an object';
  for (const field of TEXT_FIELDS) if (typeof value[field] !== 'string') return `${field} is not text`;
  if (!isCount(value.seq)) return 'seq is not a whole number from 1';
  if (!algorithms.some((algorithm) => algorithm.id === value.algorithm)) return 'algorithm is not a known one';
  if (!isCount(value.generation)) return 'generation is not a whole number from 1';
  const { ancestor, results } = value;
  if (ancestor !== undefined && !(isObject(ancestor) && typeof ancestor.id === 'string' && typeof ancestor.name === 'string')) {
    return 'ancestor is not an id and a name';
  }
  if (!Array.isArray(results)) return 'results is not a list';
  // A driver of this simulator is ranked, its laps compared with these circuits' poles: one on any
  // other circuit has none, and would make its mean gap NaN. Other versions are only kept.
  const current = value.brainVersion === BRAIN_VERSION;
  for (const [index, result] of results.entries()) {
    const problem = resultProblem(result, current);
    if (problem) return `results[${index}]: ${problem}`;
  }
  return null;
}

function resultProblem(value: unknown, current: boolean): string | null {
  if (!isObject(value)) return 'not an object';
  const { trackId, completed, lapTime, distance } = value;
  if (typeof trackId !== 'string') return 'trackId is not text';
  if (current && !CHECK_TRACK_IDS.includes(trackId)) return `trackId ${JSON.stringify(trackId)} is not a circuit of this simulator`;
  if (typeof completed !== 'boolean') return 'completed is not true or false';
  if (lapTime !== null && !isNumber(lapTime)) return 'lapTime is not a number or null';
  if (!isNumber(distance)) return 'distance is not a number';
  return null;
}

/**
 * A fresh copy of a checked record, field by field: nothing else an entry carries is kept, and the
 * caller's objects never become the stored ones.
 */
function copyRecord(record: PilotRecord): PilotRecord {
  const { id, name, seq, brainVersion, algorithm, trackId, generation, ancestor, genome, hash, submittedAt, tokenHash } = record;
  return {
    id,
    name,
    seq,
    brainVersion,
    algorithm,
    trackId,
    generation,
    results: record.results.map((result): CircuitResult => ({
      trackId: result.trackId,
      completed: result.completed,
      lapTime: result.lapTime,
      distance: result.distance,
    })),
    ...(ancestor ? { ancestor: { id: ancestor.id, name: ancestor.name } } : {}),
    genome,
    hash,
    submittedAt,
    tokenHash,
  };
}
