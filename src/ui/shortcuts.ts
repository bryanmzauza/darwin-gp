/**
 * The page's keyboard shortcuts: which key does what, apart from the DOM so the tests can read the
 * table. `main.ts` listens for the keys and carries the shortcuts out.
 */

export type Shortcut = { kind: 'view'; index: 0 | 1 | 2 | 3 | 4 } | { kind: 'pause' } | { kind: 'fullscreen' } | { kind: 'unfollow' };

/** The camera keys, in the order of the camera buttons. */
const VIEW_KEYS = ['1', '2', '3', '4', '5'];
/** Elements that take typing: whatever is typed there belongs to them. */
const FIELDS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);
/**
 * Focused elements that keep the space bar when the keyboard took the focus there: it presses a
 * button and opens a summary, and someone who tabbed to a link expects the page to scroll, not the
 * training to stop. One that a mouse click left focused is not waiting for the keyboard: there the
 * space bar pauses, as it does everywhere else.
 */
const PRESSED_BY_SPACE = new Set(['BUTTON', 'A', 'SUMMARY']);

/**
 * The shortcut of `key` pressed on `target`, or null when the key is not one or belongs to
 * something else. Ctrl, Alt and Meta leave the key to the browser and the system (copy, switching
 * tabs); Shift does not, so Shift+F is still F. `keyboardFocus` says whether the keyboard took the
 * focus to `target` (it matches `:focus-visible`), as opposed to a mouse click.
 */
export function shortcutFor(
  key: string,
  target: { tagName: string; isContentEditable: boolean },
  modifiers: { ctrl: boolean; alt: boolean; meta: boolean },
  keyboardFocus = true,
): Shortcut | null {
  if (modifiers.ctrl || modifiers.alt || modifiers.meta) return null;
  const tag = target.tagName.toUpperCase();
  if (FIELDS.has(tag) || target.isContentEditable) return null;
  const view = VIEW_KEYS.indexOf(key);
  if (view >= 0) return { kind: 'view', index: view as 0 | 1 | 2 | 3 | 4 };
  switch (key) {
    case ' ':
      return keyboardFocus && PRESSED_BY_SPACE.has(tag) ? null : { kind: 'pause' };
    case 'f':
    case 'F':
      return { kind: 'fullscreen' };
    case 'Escape':
      return { kind: 'unfollow' };
    default:
      return null;
  }
}
