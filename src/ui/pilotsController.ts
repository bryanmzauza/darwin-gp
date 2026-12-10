/**
 * What "My drivers" does with the training: saving its champion, the Save button's state, the
 * driver a training started from, the queue of checks for drivers without times, and sending a
 * saved driver to the online ranking. Pure (no DOM), so it runs under Node with a fake Storage, a
 * fake training and a fake server; main.ts wires it to the page, and keeps what touches the training
 * and the screen.
 */
import type { SimConfig } from '../core/config';
import { encodeGenome } from '../core/genomeCodec';
import { generateName } from '../core/names';
import type { SubmissionBody } from '../core/rankingProtocol';
import type { Rng } from '../core/rng';
import { BRAIN_VERSION } from '../core/version';
import type { AlgorithmId } from '../evolution';
import type { SaveState } from './pilotsPanel';
import { MAX_PILOTS, PILOTS_KEY, pilotGenome, type PilotStore, type SavedPilot, type SaveOutcome } from './pilotStore';
import type { RankingClient, RankingFailure } from './rankingApi';
import type { TimeChecks } from './timeChecks';

/** The training as the controller needs to read it. */
export interface TrainingView {
  readonly champion: { genome: Float32Array; generation: number } | null;
  readonly history: readonly { generation: number; algorithm: AlgorithmId }[];
  readonly algorithm: AlgorithmId;
  readonly track: { id: string };
}

/**
 * What became of a send to the ranking, or of a rename the ranking could not follow:
 *  - sent: ranked under `name`, at `position` overall (null when it is not ranked there);
 *  - duplicate: the same brain was ranked already, as `name`, by another send;
 *  - failed: not sent, and why;
 *  - renamedHereOnly: the new name is this list's only, the ranking still shows `name`.
 */
export type RankingNote =
  | { kind: 'sent'; name: string; position: number | null }
  | { kind: 'duplicate'; name: string }
  | { kind: 'failed'; failure: RankingFailure }
  | { kind: 'renamedHereOnly'; name: string };

/** What the controller tells the section: the subset of PilotsPanel it uses. */
export interface PilotsView {
  render(): void;
  notice(outcome: SaveOutcome, name: string): void;
  setSaveState(state: SaveState): void;
  rankingNote(note: RankingNote): void;
}

/**
 * The driver a training started from: a saved one, by its id in the list, or a ranked one, as
 * `ranking:<its ranking id>`. `rankingId` is its id in the ranking, when it has one.
 */
export interface Lineage {
  id: string;
  name: string;
  rankingId?: string;
}

export class PilotsController {
  /**
   * The saved driver this training started from, written into every driver saved from it. Only a
   * start from zero clears it: another circuit or algorithm goes on from the same driver. Its name
   * follows the driver's renames while it is in the list (`refreshLineage`), so that once deleted it
   * still goes by its last one.
   */
  private ancestor: Lineage | null = null;
  /** The drivers being sent: a second click while the first send runs must not send it twice. */
  private readonly sending = new Set<string>();

  constructor(
    private readonly deps: {
      store: PilotStore;
      checks: TimeChecks;
      view: PilotsView;
      training: TrainingView;
      /** The simulator the drivers race in: a stored genome is read with its network's shape. */
      cfg: SimConfig;
      /** The online ranking; null when the page has no server's address, and asks nothing of the network. */
      ranking: RankingClient | null;
      /** Draws the new drivers' names. Never the training's own generator: saving must not change the training a seed gives. */
      nameRng: Rng;
      now: () => Date;
      newId: () => string;
    },
  ) {}

  /** The saved driver the training started from, by its last name; null after a start from zero. */
  get lineage(): Lineage | null {
    // A copy: changing it must not change the ancestor of the drivers saved from now on.
    return this.ancestor && { ...this.ancestor };
  }

  /** Saves the training's champion. */
  save(): void {
    const { store, checks, view, training } = this.deps;
    const champion = training.champion;
    if (!champion) return;
    const saved = store.list();
    const taken = new Set(saved.map((pilot) => pilot.name));
    // The champion may come from before an algorithm switch: its own generation says which one trained it.
    const record = training.history.find((entry) => entry.generation === champion.generation);
    const pilot: SavedPilot = {
      id: this.deps.newId(),
      name: generateName(this.deps.nameRng, taken),
      genome: encodeGenome(champion.genome),
      brainVersion: BRAIN_VERSION,
      algorithm: record?.algorithm ?? training.algorithm,
      trackId: training.track.id,
      generation: champion.generation,
      savedAt: this.deps.now().toISOString(),
    };
    // By its last name, which `ancestor` follows: the one it has now, or the one it had when deleted.
    if (this.ancestor) {
      const { id, name, rankingId } = this.ancestor;
      pilot.ancestor = rankingId === undefined ? { id, name } : { id, name, rankingId };
    }
    const outcome = store.add(pilot);
    view.notice(outcome, pilot.name);
    if (outcome !== 'full') checks.enqueue(pilot.id, champion.genome);
    view.render();
    this.refreshSaveState();
  }

  /** The Save button's state, from the champion and the list as they stand now. */
  refreshSaveState(): void {
    const { store, view } = this.deps;
    const champion = this.deps.training.champion;
    if (!champion) {
      view.setSaveState('wait');
      return;
    }
    const pilots = store.list();
    const genome = encodeGenome(champion.genome);
    if (pilots.some((pilot) => pilot.genome === genome)) view.setSaveState('done');
    else view.setSaveState(pilots.length >= MAX_PILOTS ? 'full' : 'ready');
  }

  /** The section changed the list itself (a rename, a deletion). */
  listChanged(): void {
    this.refreshLineage();
    this.refreshSaveState();
  }

  /** Puts in the queue every driver that can race here and has no times yet. */
  queueUnchecked(): void {
    for (const pilot of this.deps.store.list()) {
      if (pilot.results) continue;
      const genome = pilotGenome(pilot, this.deps.cfg);
      if (genome) this.deps.checks.enqueue(pilot.id, genome);
    }
  }

  /** Another tab of the page saved, renamed or deleted a driver (a null key: it cleared the storage). */
  storageChanged(key: string | null): void {
    if (key !== PILOTS_KEY && key !== null) return;
    this.queueUnchecked();
    this.refreshLineage();
    this.deps.view.render();
    this.refreshSaveState();
  }

  /**
   * The training started over from a driver: the drivers saved from now on descend from it. A saved
   * driver sent already passes its ranking id; a ranked one passes its own, with `ranking:` + it as id.
   */
  startedFrom(ancestor: Lineage): void {
    const { id, name, rankingId } = ancestor;
    this.ancestor = rankingId === undefined ? { id, name } : { id, name, rankingId };
    // The click may come from a row drawn before the driver was sent or renamed, here or in another
    // tab: the list as it stands now has the last word, so a sent driver is always declared.
    this.refreshLineage();
  }

  /** The training started over from zero: the drivers saved from now on descend from none. */
  startedFresh(): void {
    this.ancestor = null;
  }

  /** Whether the driver can be sent: there is a server, it is not in the ranking yet, and it races in this simulator. */
  canSend(pilot: SavedPilot): boolean {
    return this.deps.ranking !== null && !pilot.ranking && pilotGenome(pilot, this.deps.cfg) !== null;
  }

  /** Whether the driver is on its way to the ranking: the section shows its button as sending. */
  isSending(id: string): boolean {
    return this.sending.has(id);
  }

  /**
   * Sends a saved driver to the ranking and records the entry it gets there. The driver is read
   * again first: the click came from a list drawn earlier, and another tab may have sent, renamed or
   * deleted it since. The section is drawn as the send starts and again when it ends, either way:
   * whether a driver is being sent is known here alone.
   */
  async send(id: string): Promise<void> {
    const { store, view, ranking } = this.deps;
    const pilot = store.list().find((candidate) => candidate.id === id);
    if (!ranking || !pilot || !this.canSend(pilot) || this.sending.has(id)) return;
    this.sending.add(id);
    view.render();
    try {
      // Its own fields alone: the times checked here never count, the server races the driver itself.
      const body: SubmissionBody = {
        genome: pilot.genome,
        brainVersion: pilot.brainVersion,
        algorithm: pilot.algorithm,
        trackId: pilot.trackId,
        generation: pilot.generation,
        name: pilot.name,
      };
      if (pilot.ancestor?.rankingId !== undefined) body.ancestorId = pilot.ancestor.rankingId;
      const outcome = await ranking.submit(body);
      if (!outcome.ok) {
        // No longer sending before the list is drawn: its button comes back, to be tried again.
        this.sending.delete(id);
        view.rankingNote({ kind: 'failed', failure: outcome.failure });
        view.render();
        return;
      }
      const { pilot: entry, position, duplicate, editToken } = outcome.value;
      // Sent from two tabs at once, one answer carries the token and the other is a duplicate: the
      // token stays, whichever answer comes last.
      const now = store.list().find((candidate) => candidate.id === id);
      const token = editToken ?? (now?.ranking?.id === entry.id ? now.ranking.token : null);
      store.update(id, { ranking: { id: entry.id, name: entry.name, token } });
      view.rankingNote(duplicate ? { kind: 'duplicate', name: entry.name } : { kind: 'sent', name: entry.name, position });
      // The training may descend from this driver: the drivers saved from now on carry its ranking id.
      this.refreshLineage();
      view.render();
      // Renamed here while it was on its way: the ranking had no entry to rename then, and took the
      // name that was sent. Compared with that name, not the ranking's: a name the server chose
      // itself is no rename of the visitor's.
      if (now && now.name !== body.name) await this.renamed(id, now.name);
    } finally {
      this.sending.delete(id);
    }
  }

  /**
   * The section renamed a driver: its name in the ranking follows, when this browser holds its edit
   * token and the server takes the name. Otherwise the note says the ranking keeps its own.
   */
  async renamed(id: string, name: string): Promise<void> {
    const { store, view, ranking } = this.deps;
    const entry = store.list().find((candidate) => candidate.id === id)?.ranking;
    // Not in the ranking, or under that name there already: the rename here is all there is.
    if (!entry || entry.name === name) return;
    if (ranking && entry.token !== null) {
      const outcome = await ranking.rename(entry.id, name, entry.token);
      if (outcome.ok) {
        // Read again: the list may have changed while the server answered.
        const now = store.list().find((candidate) => candidate.id === id)?.ranking;
        if (now?.id === entry.id) store.update(id, { ranking: { ...now, name: outcome.value.name } });
        view.render();
        return;
      }
    }
    view.rankingNote({ kind: 'renamedHereOnly', name: entry.name });
  }

  /**
   * The list changed, here or in another tab: the training's ancestor takes the name it has now,
   * while it is still listed, and its ranking id once it is sent. Once deleted it keeps the last
   * ones seen.
   */
  private refreshLineage(): void {
    const ancestor = this.ancestor;
    if (!ancestor) return;
    const listed = this.deps.store.list().find((pilot) => pilot.id === ancestor.id);
    if (!listed) return;
    ancestor.name = listed.name;
    if (listed.ranking) ancestor.rankingId = listed.ranking.id;
  }
}
