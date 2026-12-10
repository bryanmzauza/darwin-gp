/**
 * What the ranking server and the page say to each other: paths, limits, bodies and error codes.
 * Types and constants only, so both sides build on one contract and neither carries the other's code.
 * Paths are in Portuguese, the site's language; JSON field names are the code's own, as below.
 */
import type { AlgorithmId } from '../evolution';
import type { CircuitResult } from './evaluation';

export const RANKING_PATHS = {
  health: '/api/saude',
  pilots: '/api/pilotos',
  overall: '/api/ranking/geral',
  /** Followed by a circuit's id. */
  circuit: '/api/ranking/',
} as const;

/** A genome of 338 weights is about 1.8 kB of base64; the rest of a body is a few short fields. */
export const MAX_BODY_BYTES = 16384;
/** Rows of a ranking when `?limite=` is not given, and the most it may ask for. */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;

/** Every refusal or failure, as `{ "error": "<code>" }`. */
export type RankingError =
  | 'too-large'
  | 'bad-json'
  | 'bad-field'
  | 'bad-genome'
  | 'old-version'
  | 'bad-name'
  | 'not-found'
  | 'bad-method'
  | 'forbidden'
  | 'rate-limited'
  | 'busy'
  | 'internal';

/**
 * A driver sent to the ranking. No times: the server races the driver itself, and what the
 * browser timed never counts.
 */
export interface SubmissionBody {
  /** encodeGenome of its weights. */
  genome: string;
  brainVersion: string;
  algorithm: AlgorithmId;
  /** The circuit it was trained on: a real circuit's id, or `seed-<n>` for a generated one. */
  trackId: string;
  generation: number;
  /** The name it has on the page; the server makes one up when this one is refused or missing. */
  name?: string;
  /** The ranked driver its training started from, when there is one. */
  ancestorId?: string;
}

/** A ranked driver as anyone may see it. */
export interface PublicPilot {
  id: string;
  name: string;
  brainVersion: string;
  algorithm: AlgorithmId;
  trackId: string;
  generation: number;
  /** ISO 8601. */
  submittedAt: string;
  /** The server's own times, one per circuit. */
  results: CircuitResult[];
  completed: number;
  meanGap: number | null;
  ancestor?: { id: string; name: string };
}

/** A row of the overall ranking. */
export interface OverallRow {
  /** From 1. */
  position: number;
  id: string;
  name: string;
  completed: number;
  meanGap: number | null;
  algorithm: AlgorithmId;
  trackId: string;
  generation: number;
  ancestor?: { id: string; name: string };
}

/** A row of one circuit's ranking. */
export interface CircuitRow {
  /** From 1. */
  position: number;
  id: string;
  name: string;
  /** Its checked lap on that circuit, s. */
  lapTime: number;
  algorithm: AlgorithmId;
  trackId: string;
  generation: number;
  ancestor?: { id: string; name: string };
}

/** The answer to a submission. */
export interface SubmitResult {
  pilot: PublicPilot;
  /** Its place in the overall ranking, from 1; null if it is not ranked. */
  position: number | null;
  /** True when the same brain was already ranked: the answer is that driver. */
  duplicate: boolean;
  /** The proof of who sent it, shown once; null on a duplicate, which belongs to its first sender. */
  editToken: string | null;
}

export interface HealthBody {
  ok: true;
  brainVersion: string;
}
