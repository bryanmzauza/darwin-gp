/**
 * "My drivers": the saved drivers, one row each, with their checked times, and the button that
 * saves the training's champion. This file only builds and updates the section; saving, watching
 * and the queue of checks are wired in main.ts, which knows the training.
 *
 * Every text that comes from storage (a driver's name, a circuit id) goes in through textContent:
 * storage is shared with every tab of the page and may hold a hand edit.
 */
import type { SimConfig } from '../core/config';
import { CHECK_TRACK_IDS, overallOf, poleTimes, type CircuitResult } from '../core/evaluation';
import { NAME_MAX, validateName } from '../core/names';
import { decimal, formatLap } from './canvas';
import { t, trackName, type TextKey } from './i18n';
import { MAX_PILOTS, pilotGenome, type PilotStore, type SavedPilot, type SaveOutcome } from './pilotStore';
import type { TimeChecks } from './timeChecks';

/** What the section asks of the page, which holds the training. */
export interface PilotActions {
  /** Saves the training's champion. */
  save(): void;
  /** The section changed the list itself (a rename, a deletion): the Save button may need another state. */
  changed(): void;
  /** Puts the driver alone on the circuit on screen, while the training waits. */
  watch(pilot: SavedPilot): void;
  /** Starts the training over from the driver: the drivers saved from then on descend from it. */
  trainFrom(pilot: SavedPilot): void;
}

/**
 * The Save button: no champion yet, its champion already in the list, the list full, or ready.
 * Only `ready` saves; the others say why in the button's title, and in the note when clicked.
 */
export type SaveState = 'wait' | 'ready' | 'done' | 'full';

/** Why the Save button does nothing, by state, as the note and the button's title say it. */
const SAVE_REASONS: Record<Exclude<SaveState, 'ready'>, { key: TextKey; params: Record<string, string | number> }> = {
  wait: { key: 'pilots.saveWait', params: {} },
  done: { key: 'pilots.saveDone', params: {} },
  full: { key: 'pilots.full', params: { n: MAX_PILOTS } },
};

/** How long a first click on Delete, or on a Train-from that would lose the champion, waits for the second one, ms. */
const CONFIRM_MS = 4000;

/** The buttons a first click arms: their text, and what they say while armed. */
type Confirmable = 'delete' | 'trainFrom';
const CONFIRM_TEXT: Record<Confirmable, readonly [TextKey, TextKey]> = {
  delete: ['pilots.delete', 'pilots.deleteConfirm'],
  trainFrom: ['pilots.trainFrom', 'pilots.trainFromConfirm'],
};

/** Only one row is renamed at a time, so its hint can have a fixed id. */
const NAME_HINT_ID = 'pilot-name-hint';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

/** A circuit by its id, as stored: a real one, a drawn `seed-N`, or whatever a hand edit left there. */
const circuitName = (id: string) => trackName({ id, name: id });

/** How far off pole, on average, as "+12,3 %"; a driver faster than pole gets a minus sign, not "+-". */
function gapText(meanGap: number): string {
  return `${meanGap < 0 ? '−' : '+'}${decimal(Math.abs(meanGap) * 100, 1)} %`;
}

export class PilotsPanel {
  private readonly saveButton: HTMLButtonElement;
  private readonly note: HTMLElement;
  private readonly list: HTMLOListElement;
  private readonly poles = poleTimes();

  private saveState: SaveState = 'wait';
  /**
   * The last notice of a save, or of a click on Save that could not save, as a key, so that a
   * language switch writes it again. Renaming or deleting a driver clears it: it would speak of an
   * old name, or of a full list.
   */
  private message: { key: TextKey; params: Record<string, string | number> } | null = null;
  /** Set by a save, until the Save button leaves `done`: a click then leaves "Salvo: <name>." in place. */
  private justSaved = false;
  /** Set once storage has refused a write: from then on the note says so, for the rest of the visit. */
  private storageLost = false;
  /** How many circuits are checked so far, by driver, while it is checked. */
  private readonly checked = new Map<string, number>();
  /** The rename in progress: its driver, what has been typed, and whether a save was refused. */
  private editing: { id: string; value: string; refused: boolean } | null = null;
  /** The driver whose Delete or Train-from was clicked once, and the timer that disarms it. */
  private armed: { id: string; action: Confirmable; timer: number } | null = null;
  /** Set while the list is rebuilt: the buttons taken out are not losing the focus to the visitor. */
  private rendering = false;
  /** The rows on screen: each driver's line of times, its checked times and the buttons that arm, by control key. */
  private timeLines = new Map<string, HTMLElement>();
  private timeBoxes = new Map<string, HTMLDetailsElement>();
  private armButtons = new Map<string, HTMLButtonElement>();

  constructor(
    section: HTMLElement,
    private readonly store: PilotStore,
    private readonly checks: TimeChecks,
    private readonly cfg: SimConfig,
    private readonly actions: PilotActions,
  ) {
    this.saveButton = section.querySelector<HTMLButtonElement>('#pilot-save')!;
    this.note = section.querySelector<HTMLElement>('#pilot-note')!;
    this.list = section.querySelector<HTMLOListElement>('#pilot-list')!;
    // The list takes the focus when the control that had it goes away with its row.
    this.list.tabIndex = -1;
    this.saveButton.addEventListener('click', () => {
      if (this.saveState === 'ready') {
        // Saved, the champion is no longer lost by a Train-from: an armed one goes back to plain.
        this.disarm();
        this.actions.save();
        return;
      }
      // A second click right after a save: "Salvo: <name>." already says why, and stays.
      if (this.saveState === 'done' && this.justSaved && this.message?.key === 'pilots.saved') return;
      // A title is never seen on a touch screen: the note says why the click did nothing.
      this.message = SAVE_REASONS[this.saveState];
      this.showNote();
    });
    this.showSaveState();
  }

  /** Builds the whole list again, in the page's current language. */
  render(): void {
    this.draw();
  }

  /** `done` of the `total` circuits of driver `id` are checked. */
  progress(id: string, done: number, total: number): void {
    this.checked.set(id, done);
    const line = this.timeLines.get(id);
    if (line) line.textContent = t('pilots.checking', { n: done, total });
  }

  setSaveState(state: SaveState): void {
    // A reason given for another state no longer holds ("wait" once the generation has ended).
    const reason = state === 'ready' ? null : SAVE_REASONS[state];
    if (this.message && this.message !== reason && Object.values(SAVE_REASONS).includes(this.message)) {
      this.message = null;
      this.showNote();
    }
    if (state !== 'done') this.justSaved = false;
    this.saveState = state;
    this.showSaveState();
  }

  /**
   * What became of a send to the ranking, or of a rename it could not follow. Nothing to show yet:
   * the list has no button that sends, so no note can come.
   */
  rankingNote(): void {}

  /** What became of a save. Storage refusing it is said for the rest of the visit. */
  notice(outcome: SaveOutcome, name: string): void {
    if (outcome === 'kept') {
      this.storageLost = true;
      this.message = null;
    } else if (outcome === 'saved') {
      this.message = { key: 'pilots.saved', params: { name } };
      this.justSaved = true;
    } else {
      this.message = SAVE_REASONS.full;
    }
    this.showNote();
  }

  private showSaveState(): void {
    const state = this.saveState;
    // aria-disabled rather than disabled: the button keeps the focus it had (it was just clicked,
    // and saving makes it `done`) and can still be reached, and clicked, to learn why it does nothing.
    this.saveButton.setAttribute('aria-disabled', String(state !== 'ready'));
    if (state === 'ready') this.saveButton.removeAttribute('title');
    else this.saveButton.title = t(SAVE_REASONS[state].key, SAVE_REASONS[state].params);
  }

  /** The storage notice first, once, then the last save's notice. */
  private showNote(): void {
    const parts: string[] = [];
    if (this.storageLost) parts.push(t('pilots.noStorage'));
    if (this.message) parts.push(t(this.message.key, this.message.params));
    const text = parts.join(' ');
    // Written only when it changes: the note is a live region, and the same text would be read again.
    if (this.note.textContent !== text) this.note.textContent = text;
  }

  /**
   * Rebuilds the list. The control that had the focus gets it back in its new row (or `focus`, a
   * control's key, gets it), so that a check ending while a name is typed does not take the field away.
   */
  private draw(focus?: string): void {
    const pilots = this.store.list().slice(0, MAX_PILOTS);
    // Any write may have been the first one storage refused: a check's times as much as a save.
    if (!this.store.persistent) this.storageLost = true;
    this.showNote();
    this.showSaveState();

    // Every driver's name now, by id: an ancestor still in the list goes by its current name.
    const names = new Map(pilots.map((pilot) => [pilot.id, pilot.name]));
    if (this.editing && !names.has(this.editing.id)) this.editing = null;
    if (this.armed && !names.has(this.armed.id)) this.disarm();
    for (const pilot of pilots) if (pilot.results) this.checked.delete(pilot.id);

    const active = document.activeElement;
    const had = active instanceof HTMLElement && this.list.contains(active) ? active : null;
    const key = focus ?? had?.dataset.control;
    const selection = had instanceof HTMLInputElement ? ([had.selectionStart, had.selectionEnd] as const) : null;
    // Read from the rows on screen, not kept from toggle events: those come a task later, and a
    // render in between would fold the times away again.
    const unfolded = new Set([...this.timeBoxes].filter(([, details]) => details.open).map(([id]) => id));

    this.timeLines = new Map();
    this.timeBoxes = new Map();
    this.armButtons = new Map();
    this.rendering = true;
    try {
      this.list.replaceChildren(
        ...(pilots.length > 0 ? pilots.map((pilot) => this.row(pilot, unfolded.has(pilot.id), names)) : [element('li', 'empty', t('pilots.empty'))]),
      );
    } finally {
      this.rendering = false;
    }

    if (!key) return;
    const target = [...this.list.querySelectorAll<HTMLElement>('[data-control]')].find((el) => el.dataset.control === key);
    if (!target) {
      if (had) this.list.focus({ preventScroll: true });
      return;
    }
    target.focus({ preventScroll: true });
    if (target instanceof HTMLInputElement) {
      // The same field again keeps its caret; a field just opened has its text selected, to be typed over.
      if (selection && key === had?.dataset.control) target.setSelectionRange(selection[0], selection[1]);
      else target.select();
    }
  }

  private row(pilot: SavedPilot, unfolded: boolean, names: ReadonlyMap<string, string>): HTMLLIElement {
    const item = element('li', 'pilot');
    // A driver of another simulator, or one whose weights do not read, cannot race: name and Delete only.
    if (!pilotGenome(pilot, this.cfg)) {
      item.classList.add('old');
      item.append(element('strong', 'pilot-name', pilot.name), element('p', 'pilot-line', t('pilots.oldVersion')), this.actionRow(pilot, false));
      return item;
    }
    const editing = this.editing?.id === pilot.id ? this.editing : null;
    item.append(editing ? this.renameForm(pilot.id, editing) : element('strong', 'pilot-name', pilot.name));
    const origin = t('pilots.origin', { track: circuitName(pilot.trackId), algo: t(`algo.${pilot.algorithm}`), n: pilot.generation });
    const times = element('p', 'pilot-line pilot-times', this.timesText(pilot));
    item.append(element('p', 'pilot-line', origin));
    if (pilot.ancestor) {
      // Once deleted, it goes by the stored name: its last one, as a rename carries into its descendants.
      const name = names.get(pilot.ancestor.id) ?? pilot.ancestor.name;
      item.append(element('p', 'pilot-line', t('pilots.ancestor', { name })));
    }
    item.append(times);
    if (pilot.results) item.append(this.timesTable(pilot.id, pilot.results, unfolded));
    else this.timeLines.set(pilot.id, times);
    if (!editing) item.append(this.actionRow(pilot, true));
    return item;
  }

  private timesText(pilot: SavedPilot): string {
    if (!pilot.results) return t('pilots.checking', { n: this.checked.get(pilot.id) ?? 0, total: CHECK_TRACK_IDS.length });
    const overall = overallOf(pilot.results, this.poles);
    if (overall.meanGap === null) return t('pilots.overallNone');
    return t('pilots.overall', { n: overall.completed, total: pilot.results.length, gap: gapText(overall.meanGap) });
  }

  /** Every circuit's lap, folded away: the line above already sums them up. */
  private timesTable(id: string, results: readonly CircuitResult[], open: boolean): HTMLDetailsElement {
    const details = element('details', 'pilot-checked');
    details.open = open;
    this.timeBoxes.set(id, details);
    const summary = element('summary', '', t('pilots.times'));
    summary.dataset.control = `times:${id}`;
    const grid = element('dl');
    for (const result of results) {
      const lap = result.lapTime === null ? null : formatLap(result.lapTime);
      grid.append(element('dt', '', circuitName(result.trackId)), element('dd', lap === null ? 'out' : '', lap ?? t('pilots.notFinished')));
    }
    details.append(summary, grid);
    return details;
  }

  /** A button with its text and the key its focus is found by after a render. */
  private button(key: TextKey, control: string, onClick?: () => void): HTMLButtonElement {
    const button = element('button', '', t(key));
    button.type = 'button';
    button.dataset.control = control;
    if (onClick) button.addEventListener('click', onClick);
    return button;
  }

  private actionRow(pilot: SavedPilot, runs: boolean): HTMLElement {
    const row = element('div', 'pilot-actions');
    if (runs) {
      row.append(
        this.button('pilots.watch', `watch:${pilot.id}`, () => {
          this.disarm();
          this.actions.watch(pilot);
        }),
        this.armable(pilot.id, 'trainFrom', () => this.trainFrom(pilot)),
        this.button('pilots.rename', `rename:${pilot.id}`, () => this.startRename(pilot)),
      );
    }
    row.append(this.armable(pilot.id, 'delete', () => this.remove(pilot.id)));
    return row;
  }

  // ---------- Delete, and Train-from while the champion is not saved: a first click arms the button
  // for a few seconds, a second one acts ----------

  /**
   * A button that a first click may arm, until its timer ends. Delete, the last button of the row,
   * also disarms when it loses the focus. Train-from does not: it comes before Rename and Delete and
   * is wider while armed, so shrinking it on the press of one of those would move that button out from
   * under the pointer before the release, and lose the click. Their own clicks disarm it.
   */
  private armable(id: string, action: Confirmable, onClick: () => void): HTMLButtonElement {
    const button = this.button(CONFIRM_TEXT[action][0], `${action}:${id}`, onClick);
    if (action === 'delete') {
      button.addEventListener('blur', () => {
        if (!this.rendering && this.armed?.id === id && this.armed.action === action) this.disarm();
      });
    }
    this.armButtons.set(`${action}:${id}`, button);
    this.labelArmable(id, action);
    return button;
  }

  /** True on the second click; the first one arms the button and says what a second one would do. */
  private confirmed(id: string, action: Confirmable): boolean {
    const second = this.armed?.id === id && this.armed.action === action;
    this.disarm();
    if (second) return true;
    this.armed = { id, action, timer: window.setTimeout(() => this.disarm(), CONFIRM_MS) };
    this.labelArmable(id, action);
    return false;
  }

  /** Training from a driver drops the training's champion: when it is not saved, that takes a second click. */
  private trainFrom(pilot: SavedPilot): void {
    const unsaved = this.saveState === 'ready' || this.saveState === 'full';
    if (unsaved && !this.confirmed(pilot.id, 'trainFrom')) return;
    this.disarm();
    this.actions.trainFrom(pilot);
  }

  private remove(id: string): void {
    if (!this.confirmed(id, 'delete')) return;
    this.store.remove(id);
    // A driver deleted while it is checked must not come back with its times.
    this.checks.cancel(id);
    this.checked.delete(id);
    // The last save's notice may name this driver, or a list that is full no longer; the storage notice stays.
    this.message = null;
    this.draw();
    this.actions.changed();
  }

  /**
   * Back to the plain button. Written in place, not by a render: a render on the way to another
   * button would replace that button between the press and the release, and lose the click.
   */
  private disarm(): void {
    if (!this.armed) return;
    const { id, action, timer } = this.armed;
    window.clearTimeout(timer);
    this.armed = null;
    this.labelArmable(id, action);
  }

  private labelArmable(id: string, action: Confirmable): void {
    const button = this.armButtons.get(`${action}:${id}`);
    if (!button) return;
    const armed = this.armed?.id === id && this.armed.action === action;
    button.textContent = t(CONFIRM_TEXT[action][armed ? 1 : 0]);
    button.classList.toggle('armed', armed);
  }

  // ---------- Rename: the name becomes a field; Enter saves, Esc cancels ----------

  private startRename(pilot: SavedPilot): void {
    this.disarm();
    this.editing = { id: pilot.id, value: pilot.name, refused: false };
    this.draw(`name:${pilot.id}`);
  }

  private renameForm(id: string, editing: { value: string; refused: boolean }): HTMLFormElement {
    const form = element('form', 'pilot-rename');
    const input = element('input');
    input.type = 'text';
    input.maxLength = NAME_MAX;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = editing.value;
    input.setAttribute('aria-label', t('pilots.nameLabel'));
    input.dataset.control = `name:${id}`;
    input.addEventListener('input', () => {
      if (this.editing?.id === id) this.editing.value = input.value;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      // Spent here: the page's own Esc (back to the leader) skips it.
      event.preventDefault();
      this.endRename(id);
    });
    // A submit button: Enter in the field submits the form too.
    const save = this.button('pilots.renameSave', `renameSave:${id}`);
    save.type = 'submit';
    const cancel = this.button('pilots.renameCancel', `renameCancel:${id}`, () => this.endRename(id));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.rename(id, input.value);
    });
    form.append(input, save, cancel);
    if (editing.refused) {
      // The rule, not the reason: a blocked word is never quoted back.
      const hint = element('p', 'hint', t('pilots.nameHint'));
      hint.id = NAME_HINT_ID;
      input.setAttribute('aria-describedby', NAME_HINT_ID);
      input.setAttribute('aria-invalid', 'true');
      form.append(hint);
    }
    return form;
  }

  private rename(id: string, text: string): void {
    if (this.editing?.id !== id) return;
    const name = validateName(text);
    if (name === null) {
      // The old name stays; the field stays open, with what was typed, to be put right.
      this.editing.value = text;
      this.editing.refused = true;
      this.draw(`name:${id}`);
      return;
    }
    this.editing = null;
    this.store.update(id, { name });
    // The last save's notice may name this driver by its old name; the storage notice stays.
    this.message = null;
    this.draw(`rename:${id}`);
    this.actions.changed();
  }

  private endRename(id: string): void {
    this.editing = null;
    this.draw(`rename:${id}`);
  }
}
