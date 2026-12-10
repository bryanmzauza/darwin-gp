/**
 * Buttons that act only on a second click: the first one arms the button for a few seconds, and its
 * text then says what a second click would do. One instance per list: at most one of its buttons is
 * armed at a time, and arming another, or any click that calls `disarm`, takes it back to plain.
 * "My drivers" uses it for Delete and Train-from, the ranking for Train-from: the same rule in both.
 *
 * A label is always written in place, never by rebuilding the list: a rebuild on the way to another
 * button would replace that button between the press and the release, and lose the click.
 */
import { t, type TextKey } from './i18n';

/** How long a first click waits for the second one, ms. */
export const CONFIRM_MS = 4000;

export class ArmedButtons<Action extends string> {
  /** The button clicked once, by its row's id and its action, and the timer that disarms it. */
  private armed: { id: string; action: Action; timer: number } | null = null;
  /** The buttons on screen, by `<action>:<id>`. */
  private buttons = new Map<string, HTMLButtonElement>();
  /** Set while the list is rebuilt: the buttons taken out are not losing the focus to the visitor. */
  private rebuilding = false;

  /** `text` holds each action's label: plain, then armed. */
  constructor(private readonly text: Readonly<Record<Action, readonly [TextKey, TextKey]>>) {}

  /** The row whose button is armed, or null when none is. */
  get armedId(): string | null {
    return this.armed?.id ?? null;
  }

  /**
   * Takes `button` in as row `id`'s `action` button and writes its label. With `disarmOnBlur` it
   * also disarms when it loses the focus: right only for the last button of its row, whose change
   * of width moves no other button.
   */
  add(button: HTMLButtonElement, id: string, action: Action, disarmOnBlur: boolean): HTMLButtonElement {
    if (disarmOnBlur) {
      button.addEventListener('blur', () => {
        if (!this.rebuilding && this.armed?.id === id && this.armed.action === action) this.disarm();
      });
    }
    this.buttons.set(`${action}:${id}`, button);
    this.label(id, action);
    return button;
  }

  /** Rebuilds the list with `build`: the buttons on screen before are forgotten, and their blur disarms nothing. */
  rebuild(build: () => void): void {
    this.buttons = new Map();
    this.rebuilding = true;
    try {
      build();
    } finally {
      this.rebuilding = false;
    }
  }

  /** True on the second click; the first one arms the button and says what a second one would do. */
  confirmed(id: string, action: Action): boolean {
    const second = this.armed?.id === id && this.armed.action === action;
    this.disarm();
    if (second) return true;
    this.armed = { id, action, timer: window.setTimeout(() => this.disarm(), CONFIRM_MS) };
    this.label(id, action);
    return false;
  }

  /** Back to the plain button, written in place. */
  disarm(): void {
    if (!this.armed) return;
    const { id, action, timer } = this.armed;
    window.clearTimeout(timer);
    this.armed = null;
    this.label(id, action);
  }

  private label(id: string, action: Action): void {
    const button = this.buttons.get(`${action}:${id}`);
    if (!button) return;
    const armed = this.armed?.id === id && this.armed.action === action;
    button.textContent = t(this.text[action][armed ? 1 : 0]);
    button.classList.toggle('armed', armed);
  }
}
