import type { Track } from '../core/track';
import { decimal, formatLap } from './canvas';
import { flag } from './flags';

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
 * circuit is and how the drivers' best lap compares with a real pole position.
 */
export class CircuitPanel {
  private tracks: Track[] = [];
  private current: Track | null = null;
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

  /** Shows `current` as the chosen track, out of `tracks`. */
  show(tracks: Track[], current: Track): void {
    this.tracks = tracks;
    this.current = current;
    this.renderButton();
    this.renderList();
    this.renderCard();
    this.setOpen(false);
  }

  private renderButton(): void {
    const track = this.current!;
    const info = track.info;
    this.button.replaceChildren(
      flag(info?.countryCode, info?.country ?? 'pista sorteada'),
      element('span', 'picker-name', track.name),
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
        flag(track.info?.countryCode, track.info?.country ?? 'pista sorteada'),
        element('span', 'picker-name', track.name),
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
    const real = this.tracks.filter((t) => t.info);
    const drawn = this.tracks.filter((t) => !t.info);
    const groups: Array<[string, Track[]]> = [
      ['Circuitos reais', real],
      ['Pistas sorteadas', drawn],
    ];
    this.list.replaceChildren(
      ...groups
        .filter(([, tracks]) => tracks.length > 0)
        .flatMap(([title, tracks]) => {
          const list = element('ul');
          list.append(...tracks.map(item));
          return [element('p', 'picker-group', title), list];
        }),
    );
  }

  private renderCard(): void {
    const track = this.current!;
    const info = track.info;
    const stats: Array<[string, string]> = [
      ['Extensão', km(track.length, 3)],
      ['Desnível', `${Math.round(track.maxZ - track.minZ)} m`],
      ['DRS', `${drsZones(track)} ${drsZones(track) === 1 ? 'zona' : 'zonas'}`],
    ];
    if (info) {
      stats.splice(1, 0, ['Curvas', String(info.turns)]);
      stats.push(['Sentido', info.direction === 'clockwise' ? 'horário' : 'anti-horário'], ['Largura', `${info.width} m`]);
    }
    const meta = element('p', 'circuit-meta', info ? info.country : 'Pista inventada pelo gerador: relevo, compensação e às vezes uma curva invertida.');
    const grid = element('dl', 'circuit-stats');
    for (const [term, value] of stats) {
      const cell = element('div');
      cell.append(element('dt', '', term), element('dd', '', value));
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
      versus.append(row('Melhor volta dos pilotos', this.best), row('Pole de referência (aprox.)', pole), bar, this.gap);
      this.card.append(versus);
    }
  }

  /** The drivers' best lap on this track so far, against the pole reference. */
  setBestLap(lap: number | null): void {
    const pole = this.current?.info?.poleReference;
    if (!pole || !this.best || !this.gap || !this.bar || lap === this.lastBest) return;
    this.lastBest = lap;
    if (lap === null) {
      this.best.textContent = 'sem volta';
      this.gap.textContent = 'Nenhum piloto completou uma volta ainda.';
      this.bar.style.width = '0';
      return;
    }
    const gap = lap - pole;
    this.best.textContent = formatLap(lap);
    this.gap.textContent =
      gap > 0
        ? `${decimal(gap, 2)} s mais lenta que a pole (+${decimal((gap / pole) * 100, 0)}%)`
        : `${decimal(-gap, 2)} s mais rápida que a pole`;
    this.bar.style.width = `${Math.min(100, (pole / lap) * 100).toFixed(1)}%`;
  }
}

/** Pole references are whole seconds and approximate, so no hundredths. */
function formatPole(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds - minutes * 60)).padStart(2, '0')}`;
}
