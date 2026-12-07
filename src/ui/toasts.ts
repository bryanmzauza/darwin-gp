/**
 * Short notes over the view when training reaches a milestone, so it is seen without scrolling
 * down to the log. They stack under the follow badge and go away on their own.
 */

/** How many toasts fit on screen at once, and how long each one stays, in milliseconds. */
const LIMIT = 3;
const LIFETIME = 4000;

/**
 * Which toasts are on screen, apart from the DOM and the clock so the tests can drive it: at most
 * `limit` of them, oldest first, each for `lifetime` milliseconds.
 */
export class ToastQueue {
  private readonly items: Array<{ text: string; at: number }> = [];

  constructor(
    private readonly limit = LIMIT,
    private readonly lifetime = LIFETIME,
  ) {}

  push(text: string, now: number): void {
    this.items.push({ text, at: now });
    // A burst of milestones (several in a few generations at full speed) keeps the newest ones.
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
  }

  /** The toasts still on screen at `now`, oldest first. The ones that ran out are forgotten for good. */
  visible(now: number): string[] {
    while (this.items.length > 0 && now - this.items[0].at >= this.lifetime) this.items.shift();
    return this.items.map((item) => item.text);
  }
}

/** Draws a `ToastQueue` into its host and takes each toast away when its time is up. */
export class Toasts {
  private readonly queue = new ToastQueue();

  constructor(
    private readonly host: HTMLElement,
    private readonly now: () => number = () => performance.now(),
  ) {}

  show(text: string): void {
    const at = this.now();
    this.queue.push(text, at);
    this.render(1, at);
    // Some browsers coarsen the page clock to a whole millisecond, so a timer that fires on time
    // can still read a hair under the lifetime: the toast is checked at its own end, never earlier.
    setTimeout(() => this.render(0, Math.max(this.now(), at + LIFETIME)), LIFETIME);
  }

  /**
   * The queue only drops its oldest toasts and adds new ones at the end, so the toasts that left are
   * the first children. Taking those out and appending the `added` new ones, instead of rebuilding
   * the list, keeps a screen reader from reading out again the toasts still shown.
   */
  private render(added: number, now: number): void {
    const texts = this.queue.visible(now);
    const kept = Math.max(0, texts.length - added);
    while (this.host.childElementCount > kept) this.host.firstElementChild!.remove();
    for (const text of texts.slice(kept)) {
      const toast = document.createElement('p');
      toast.className = 'toast';
      toast.textContent = text;
      this.host.append(toast);
    }
  }
}
