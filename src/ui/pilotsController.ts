/**
 * What "My drivers" does with the training: saving its champion, the Save button's state, the
 * saved driver a training started from, and the queue of checks for drivers without times. Pure
 * (no DOM), so it runs under Node with a fake Storage and a fake training; main.ts wires it to the
 * page, and keeps what touches the training and the screen.
 */
import type { SimConfig } from '../core/config';
import { encodeGenome } from '../core/genomeCodec';
import { generateName } from '../core/names';
import type { Rng } from '../core/rng';
import { BRAIN_VERSION } from '../core/version';
import type { AlgorithmId } from '../evolution';
import type { SaveState } from './pilotsPanel';
import { MAX_PILOTS, PILOTS_KEY, pilotGenome, type PilotStore, type SavedPilot, type SaveOutcome } from './pilotStore';
import type { TimeChecks } from './timeChecks';

/** The training as the controller needs to read it. */
export interface TrainingView {
  readonly champion: { genome: Float32Array; generation: number } | null;
  readonly history: readonly { generation: number; algorithm: AlgorithmId }[];
  readonly algorithm: AlgorithmId;
  readonly track: { id: string };
}

/** What the controller tells the section: the subset of PilotsPanel it uses. */
export interface PilotsView {
  render(): void;
  notice(outcome: SaveOutcome, name: string): void;
  setSaveState(state: SaveState): void;
}

/** The saved driver a training started from. */
export interface Lineage {
  id: string;
  name: string;
}

export class PilotsController {
  /**
   * The saved driver this training started from, written into every driver saved from it. Only a
   * start from zero clears it: another circuit or algorithm goes on from the same driver. Its name
   * follows the driver's renames while it is in the list (`refreshLineage`), so that once deleted it
   * still goes by its last one.
   */
  private ancestor: Lineage | null = null;

  constructor(
    private readonly deps: {
      store: PilotStore;
      checks: TimeChecks;
      view: PilotsView;
      training: TrainingView;
      /** The simulator the drivers race in: a stored genome is read with its network's shape. */
      cfg: SimConfig;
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
    if (this.ancestor) pilot.ancestor = { id: this.ancestor.id, name: this.ancestor.name };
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

  /** The training started over from a saved driver: the drivers saved from now on descend from it. */
  startedFrom(ancestor: Lineage): void {
    this.ancestor = { ...ancestor };
  }

  /** The training started over from zero: the drivers saved from now on descend from none. */
  startedFresh(): void {
    this.ancestor = null;
  }

  /**
   * The list changed, here or in another tab: the training's ancestor takes the name it has now,
   * while it is still listed. Once deleted it keeps the last one seen.
   */
  private refreshLineage(): void {
    const ancestor = this.ancestor;
    if (!ancestor) return;
    const listed = this.deps.store.list().find((pilot) => pilot.id === ancestor.id);
    if (listed) ancestor.name = listed.name;
  }
}
