import type { Track } from '../core/track';
import { decimal, formatLap } from './canvas';
import type { ChampionPick } from './championChoice';
import { flag } from './flags';
import { countryName, t, trackName, type TextKey } from './i18n';

const km = (metres: number, digits: number) => `${decimal(metres / 1000, digits)} km`;

/** Number of separate DRS zones (a zone running through the line counts once). */
function drsZones(track: Track): number {
  let zones = 0;
  for (let i = 0; i < track.n; i++) {
    if (track.drs[i] === 1 && track.drs[(i + track.n - 1) % track.n] === 0) zones++;
  }
  return zones;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

/**
 * The circuit chooser and the circuit card. The chooser is a button that opens a list: the real
 * circuits with their flags, then the procedural tracks drawn so far. The card says what the
 * circuit is and how the drivers' best lap, and the shipped champion's, compare with a real pole
 * position.
 */
export class CircuitPanel {
  private tracks: Track[] = [];
  private current: Track | null = null;
  private champion: ChampionPick | null = null;
  private best: HTMLElement | null = null;
  private gap: HTMLElement | null = null;
  private bar: HTMLElement | null = null;
  private lastBest: number | null | undefined = undefined;

  constructor(
    private readonly button: HTMLButtonElement,
    private readonly list: HTMLElement,
    private readonly card: HTMLElement,
    private readonly onPick: (track: Track) => void,
  ) {
    button.addEventListener('click', () => this.setOpen(this.list.hidden === true));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.list.hidden) {
        // This Esc is spent closing the list: the page's own Esc (back to the leader) skips it.
        event.preventDefault();
        this.setOpen(false);
        this.button.focus();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (!this.list.hidden && !this.list.contains(target) && !this.button.contains(target)) this.setOpen(false);
    });
  }

  private setOpen(open: boolean): void {
    this.list.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    if (open) this.list.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }

  /** Shows `current` as the chosen track, out of `tracks`, with the champion that ships for it. */
  show(tracks: Track[], current: Track, champion: ChampionPick | null): void {
    this.tracks = tracks;
    this.current = current;
    this.champion = champion;
    this.renderButton();
    this.renderList();
    this.renderCard();
    this.setOpen(false);
  }

  /** Builds the chooser, the list and the card again, in the page's current language. */
  refresh(): void {
    if (!this.current) return;
    this.renderButton();
    this.renderList();
    this.renderCard();
  }

  private renderButton(): void {
    const track = this.current!;
    const info = track.info;
    this.button.replaceChildren(
      flag(info?.countryCode, countryName(info?.countryCode)),
      element('span', 'picker-name', trackName(track)),
      element('span', 'picker-km', km(track.length, 2)),
      element('span', 'picker-chevron'),
    );
  }

  private renderList(): void {
    const item = (track: Track) => {
      const button = element('button', 'picker-item');
      button.type = 'button';
      button.setAttribute('aria-current', String(track === this.current));
      button.append(
        flag(track.info?.countryCode, countryName(track.info?.countryCode)),
        element('span', 'picker-name', trackName(track)),
        element('span', 'picker-km', km(track.length, 2)),
      );
      button.addEventListener('click', () => {
        this.setOpen(false);
        if (track !== this.current) this.onPick(track);
      });
      const li = element('li');
      li.append(button);
      return li;
    };
    const real = this.tracks.filter((track) => track.info);
    const drawn = this.tracks.filter((track) => !track.info);
    const groups: Array<[TextKey, Track[]]> = [
      ['circuit.real', real],
      ['circuit.drawn', drawn],
    ];
    this.list.replaceChildren(
      ...groups
        .filter(([, tracks]) => tracks.length > 0)
        .flatMap(([title, tracks]) => {
          const list = element('ul');
          list.append(...tracks.map(item));
          return [element('p', 'picker-group', t(title)), list];
        }),
    );
  }

  private renderCard(): void {
    const track = this.current!;
    const info = track.info;
    const zones = drsZones(track);
    const stats: Array<[TextKey, string]> = [
      ['circuit.length', km(track.length, 3)],
      ['circuit.relief', `${Math.round(track.maxZ - track.minZ)} m`],
      ['circuit.drs', t(zones === 1 ? 'circuit.zone' : 'circuit.zones', { n: zones })],
    ];
    if (info) {
      stats.splice(1, 0, ['circuit.turns', String(info.turns)]);
      stats.push(
        ['circuit.direction', t(info.direction === 'clockwise' ? 'circuit.clockwise' : 'circuit.anticlockwise')],
        ['circuit.width', `${info.width} m`],
      );
    }
    const meta = element('p', 'circuit-meta', info ? countryName(info.countryCode) : t('circuit.generated'));
    const grid = element('dl', 'circuit-stats');
    for (const [term, value] of stats) {
      const cell = element('div');
      cell.append(element('dt', '', t(term)), element('dd', '', value));
      grid.append(cell);
    }
    this.card.replaceChildren(meta, grid);

    this.best = this.gap = this.bar = null;
    this.lastBest = undefined;
    if (info) {
      const versus = element('div', 'versus');
      const row = (label: string, value: HTMLElement) => {
        const line = element('div', 'versus-row');
        line.append(element('span', '', label), value);
        return line;
      };
      this.best = element('strong');
      const pole = element('strong', '', formatPole(info.poleReference));
      const bar = element('div', 'versus-bar');
      this.bar = element('span');
      bar.append(this.bar);
      this.gap = element('p', 'versus-gap');
      versus.append(row(t('circuit.bestLap'), this.best));
      // Between the drivers' lap and the pole: the training's lap stays first, in purple.
      const championLap = this.champion?.lapTime ?? null;
      if (championLap !== null) versus.append(row(t('circuit.champion'), element('strong', '', formatLap(championLap))));
      versus.append(row(t('circuit.pole'), pole), bar, this.gap);
      this.card.append(versus);
    }
  }

  /** The drivers' best lap on this track so far, against the pole reference. */
  setBestLap(lap: number | null): void {
    const pole = this.current?.info?.poleReference;
    if (!pole || !this.best || !this.gap || !this.bar || lap === this.lastBest) return;
    this.lastBest = lap;
    if (lap === null) {
      this.best.textContent = t('stat.noLap');
      this.gap.textContent = t('circuit.noLapYet');
      this.bar.style.width = '0';
      return;
    }
    const gap = lap - pole;
    this.best.textContent = formatLap(lap);
    this.gap.textContent =
      gap > 0
        ? t('circuit.slower', { gap: decimal(gap, 2), share: decimal((gap / pole) * 100, 0) })
        : t('circuit.faster', { gap: decimal(-gap, 2) });
    this.bar.style.width = `${Math.min(100, (pole / lap) * 100).toFixed(1)}%`;
  }
}

/** Pole references are whole seconds and approximate, so no hundredths. */
function formatPole(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds - minutes * 60)).padStart(2, '0')}`;
}
