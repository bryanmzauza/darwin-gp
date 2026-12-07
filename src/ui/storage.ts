/**
 * `localStorage` that never throws. A private window, a full quota, blocked site data or a
 * sandboxed frame can make any call throw, and in some browsers even reading the
 * `localStorage` property does; remembering a preference is never worth breaking the page for.
 * Without storage the page still works, it just forgets between visits.
 */

/** The stored value, or null when there is none or storage cannot be read. */
export function readItem(key: string, storage?: Storage | null): string | null {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

/** Stores the value; false when it could not be stored. */
export function writeItem(key: string, value: string, storage?: Storage | null): boolean {
  try {
    const store = storage === undefined ? globalThis.localStorage : storage;
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
