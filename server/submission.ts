/**
 * The check on a driver sent to the ranking, before anything is raced or stored. A body comes from
 * anyone, so every field is read as unknown and refused with the first rule it breaks.
 */
import { createHash } from 'node:crypto';
import type { SimConfig } from '../src/core/config';
import { CHECK_TRACK_IDS } from '../src/core/evaluation';
import { decodeGenome, encodeGenome } from '../src/core/genomeCodec';
import { genomeSize } from '../src/core/network';
import type { RankingError, SubmissionBody } from '../src/core/rankingProtocol';
import { netShape } from '../src/core/simulation';
import { BRAIN_VERSION } from '../src/core/version';
import { algorithms, type AlgorithmId } from '../src/evolution';

export interface Submission extends Omit<SubmissionBody, 'genome' | 'name'> {
  genome: Float32Array;
  /** encodeGenome of the genome: one text for one genome, whatever base64 it came in. */
  genomeText: string;
  /** SHA-256, in hex, of the weights' bytes: what tells a brain sent twice. */
  hash: string;
  /** As sent, unchecked; null when none was. */
  name: string | null;
}

/** A training circuit generated from a seed, as the page names it. */
const SEED_TRACK = /^seed-[0-9]{1,9}$/;
/** A ranked driver's id: 9 random bytes in base64url. */
const PILOT_ID = /^[A-Za-z0-9_-]{12}$/;
const MAX_GENERATION = 10_000_000;
/**
 * Only a bound on the work, in characters as the name rules count them: those rules come later, and
 * a name they refuse is replaced by a generated one rather than refusing the driver.
 */
const MAX_NAME = 200;

const isAlgorithm = (value: unknown): value is AlgorithmId => algorithms.some((algorithm) => algorithm.id === value);

const isTrackId = (value: unknown): value is string =>
  typeof value === 'string' && (CHECK_TRACK_IDS.includes(value) || SEED_TRACK.test(value));

/**
 * SHA-256 of the bytes encodeGenome writes, never of its text. Every -0 is written as 0 first:
 * the two race alike, so they are one brain, while their bytes differ.
 */
function genomeHash(genome: Float32Array): string {
  const plain = genome.map((weight) => (weight === 0 ? 0 : weight));
  return createHash('sha256').update(Buffer.from(encodeGenome(plain), 'base64')).digest('hex');
}

/**
 * The driver in a submission's body, or the error code of the first check it fails: JSON, then
 * each field, then the simulator version, then the genome itself.
 */
export function parseSubmission(body: string, cfg: SimConfig): Submission | { error: RankingError } {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { error: 'bad-json' };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { error: 'bad-json' };
  const { genome, brainVersion, algorithm, trackId, generation, name, ancestorId } = data as Record<string, unknown>;

  const fieldsValid =
    typeof genome === 'string' &&
    typeof brainVersion === 'string' &&
    isAlgorithm(algorithm) &&
    isTrackId(trackId) &&
    typeof generation === 'number' &&
    Number.isInteger(generation) &&
    generation >= 1 &&
    generation <= MAX_GENERATION &&
    (name === undefined || (typeof name === 'string' && [...name].length <= MAX_NAME)) &&
    (ancestorId === undefined || (typeof ancestorId === 'string' && PILOT_ID.test(ancestorId)));
  if (!fieldsValid) return { error: 'bad-field' };

  // A tab left open across a change of the physics sends a brain trained in the old one.
  if (brainVersion !== BRAIN_VERSION) return { error: 'old-version' };

  const weights = decodeGenome(genome, genomeSize(netShape(cfg)));
  if (!weights) return { error: 'bad-genome' };

  return {
    genome: weights,
    genomeText: encodeGenome(weights),
    hash: genomeHash(weights),
    brainVersion,
    algorithm,
    trackId,
    generation,
    name: name ?? null,
    ...(ancestorId === undefined ? {} : { ancestorId }),
  };
}
