/**
 * "Ranking": the drivers every visitor sent, overall or on one circuit, with the times the server
 * checked itself. Rows like My drivers' rather than a table, since the column is about 370 px wide;
 * the visitor's own drivers stand out. Each row can be watched or trained from, which main.ts does.
 *
 * The server is asked when the page opens, when another ranking is chosen, after a send or a
 * rename, and on Refresh: never on a timer, never per frame. Without a server's address the
 * section only says the ranking is unavailable, and nothing is asked of the network.
 *
 * Every text from the server (a name, an id) goes in through textContent or a data attribute.
 */
import { CHECK_TRACK_IDS, poleTimes } from '../core/evaluation';
import type { CircuitRow, OverallRow } from '../core/rankingProtocol';
import { ArmedButtons } from './armedButtons';
import { formatLap } from './canvas';
import { t, type TextKey } from './i18n';
import { circuitName, element, gapText, originText, overallText } from './pilotsPanel';
import type { RankingClient, RankingFailure } from './rankingApi';

/** Rows asked of the server: 20 fit in the column without turning it into a page of its own. */
export const RANKING_ROWS = 20;

/** The overall ranking in the choice of ranking; every other choice is a circuit's id. */
const OVERALL = '';

/** A ranked driver as a row passes it on. */
interface RankedRef {
  id: string;
  name: string;
}

/** What the section asks of the page, which holds the training. */
export interface RankingActions {
  /** Puts the ranked driver alone on the circuit on screen, while the training waits. */
  watch(row: RankedRef): void;
  /** Starts the training over from the ranked driver: the drivers saved from then on descend from it. */
  trainFrom(row: RankedRef): void;
  /** The ranking ids of the drivers sent from this browser. */
  mine(): ReadonlySet<string>;
  /** Whether a Train-from would lose the training's champion: there is one, and it is not saved. */
  championUnsaved(): boolean;
}

/** The rows of the last answer, and the ranking they are of. */
interface Board {
  board: string;
  rows: ReadonlyArray<OverallRow | CircuitRow>;
}

export class RankingPanel {
  private readonly select: HTMLSelectElement;
  private readonly status: HTMLElement;
  private readonly list: HTMLOListElement;
  private readonly poles = poleTimes();
  /** Train-from drops the training's champion: when it is not saved, that takes a second click. */
  private readonly arms = new ArmedButtons<'trainFrom'>({ trainFrom: ['pilots.trainFrom', 'pilots.trainFromConfirm'] });

  /** The ranking chosen. */
  private board = OVERALL;
  /** The last rows the server gave; null before the first answer and after a failure. */
  private shown: Board | null = null;
  /** Set while the server is asked. */
  private loading = false;
  /** Why the last answer did not come, until the next one. */
  private failure: RankingFailure | null = null;
  /**
   * What became of the last click on a row (its driver is coming, did not come, does not run here),
   * until the next load.
   */
  private note: TextKey | null = null;
  /** Counts the loads: only the answer to the last one is shown. */
  private loads = 0;

  constructor(
    root: HTMLElement,
    private readonly client: RankingClient | null,
    private readonly actions: RankingActions,
  ) {
    this.select = root.querySelector<HTMLSelectElement>('#ranking-board')!;
    this.status = root.querySelector<HTMLElement>('#ranking-status')!;
    this.list = root.querySelector<HTMLOListElement>('#ranking-list')!;
    // The list takes the focus when the control that had it goes away with its row.
    this.list.tabIndex = -1;
    // Nothing to choose and nothing to refresh without a server.
    root.querySelector<HTMLElement>('.ranking-bar')!.hidden = client === null;
    for (const id of [OVERALL, ...CHECK_TRACK_IDS]) {
      const option = element('option');
      option.value = id;
      this.select.append(option);
    }
    this.select.value = this.board;
    this.select.addEventListener('change', () => {
      this.board = this.select.value;
      void this.load();
    });
    root.querySelector<HTMLButtonElement>('#ranking-refresh')!.addEventListener('click', () => void this.load());
    this.refresh();
  }

  /** Asks the server for the chosen ranking again. Settles once its answer is shown; never rejects. */
  async load(): Promise<void> {
    const client = this.client;
    if (!client) return;
    const load = ++this.loads;
    const board = this.board;
    this.loading = true;
    this.note = null;
    this.draw();
    const outcome = board === OVERALL ? await client.overall(RANKING_ROWS) : await client.circuit(board, RANKING_ROWS);
    // Another ranking chosen, or Refresh clicked again, meanwhile: the later answer has the last word.
    if (load !== this.loads) return;
    this.loading = false;
    this.failure = outcome.ok ? null : outcome.failure;
    this.shown = outcome.ok ? { board, rows: outcome.value } : null;
    this.draw();
  }

  /** Draws the section again in the page's current language, with the rows it has. */
  refresh(): void {
    for (const option of this.select.options) option.textContent = option.value === OVERALL ? t('ranking.overall') : circuitName(option.value);
    this.draw();
  }

  /** Says what became of the last click on a row, as main.ts learns it; null takes the note away. */
  say(key: TextKey | null): void {
    this.note = key;
    this.showStatus();
  }

  private showStatus(): void {
    let key: TextKey | null = this.note;
    if (!this.client || this.failure) key = this.failure === 'old-version' ? 'ranking.oldVersion' : 'ranking.unavailable';
    if (this.loading) key = 'ranking.loading';
    const text = key ? t(key) : '';
    // Written only when it changes: the line is a live region, and the same text would be read again.
    if (this.status.textContent !== text) this.status.textContent = text;
  }

  /**
   * Builds the list again. A control of a row that had the focus gets it back in its new row; its
   * row gone, the list takes it.
   */
  private draw(): void {
    this.showStatus();
    const shown = this.shown?.board === this.board ? this.shown : null;
    const armed = this.arms.armedId;
    if (armed !== null && !shown?.rows.some((row) => row.id === armed)) this.arms.disarm();

    const active = document.activeElement;
    const had = active instanceof HTMLElement && this.list.contains(active) ? active : null;
    const mine = this.actions.mine();
    this.arms.rebuild(() => {
      if (!shown) this.list.replaceChildren();
      else if (shown.rows.length === 0) this.list.replaceChildren(element('li', 'empty', t('ranking.empty')));
      else this.list.replaceChildren(...shown.rows.map((row) => this.row(row, shown.board, mine.has(row.id))));
    });

    if (!had) return;
    const key = had.dataset.control;
    const target = key ? [...this.list.querySelectorAll<HTMLElement>('[data-control]')].find((el) => el.dataset.control === key) : undefined;
    (target ?? this.list).focus({ preventScroll: true });
  }

  /** A ranked driver: its place and name, its times, where it was trained and whom it descends from, and its buttons. */
  private row(row: OverallRow | CircuitRow, board: string, mine: boolean): HTMLLIElement {
    const item = element('li', mine ? 'mine' : '');
    const head = element('div', 'ranked-head');
    head.append(element('span', 'ranked-place', String(row.position)), element('strong', 'pilot-name', row.name));
    if (mine) head.append(element('span', 'ranked-mine', t('ranking.mine')));
    item.append(head, element('p', 'pilot-line pilot-times', this.timesText(row, board)), element('p', 'pilot-line', originText(row)));
    if (row.ancestor) item.append(element('p', 'pilot-line', t('pilots.ancestor', { name: row.ancestor.name })));

    const ref: RankedRef = { id: row.id, name: row.name };
    const actions = element('div', 'pilot-actions');
    actions.append(
      this.button('pilots.watch', `watch:${row.id}`, () => {
        this.arms.disarm();
        this.actions.watch(ref);
      }),
      // The last button of its row: its change of width moves no other, so losing the focus disarms it.
      this.arms.add(
        this.button('pilots.trainFrom', `trainFrom:${row.id}`, () => this.trainFrom(ref)),
        row.id,
        'trainFrom',
        true,
      ),
    );
    item.append(actions);
    return item;
  }

  /** Overall, as My drivers sums a driver up; on a circuit, its lap and how far off that circuit's pole. */
  private timesText(row: OverallRow | CircuitRow, board: string): string {
    if (!('lapTime' in row)) return overallText(row.completed, CHECK_TRACK_IDS.length, row.meanGap);
    const lap = formatLap(row.lapTime);
    const pole = this.poles[board];
    return pole ? t('ranking.lap', { lap, gap: gapText(row.lapTime / pole - 1) }) : lap;
  }

  /** A button with its text and the key its focus is found by after a rebuild. */
  private button(key: TextKey, control: string, onClick: () => void): HTMLButtonElement {
    const button = element('button', '', t(key));
    button.type = 'button';
    button.dataset.control = control;
    button.addEventListener('click', onClick);
    return button;
  }

  private trainFrom(ref: RankedRef): void {
    if (this.actions.championUnsaved() && !this.arms.confirmed(ref.id, 'trainFrom')) return;
    this.arms.disarm();
    this.actions.trainFrom(ref);
  }
}
