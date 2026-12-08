/**
 * The training's seed, read from the link or drawn when the link has none. Apart from the DOM so
 * the tests can check it; `main.ts` writes a drawn seed back into the link, so that copying the
 * address still reproduces the training.
 */

/** A drawn seed falls between 1 and this: short enough to read and type back from a link. */
export const SEED_DRAW_MAX = 999_999;

/**
 * A positive whole number of up to nine digits, written plainly: no sign, no leading zero, no
 * decimal point or exponent. Anything that `Number` would read differently from how it looks
 * ("0123", "1e5", "2.5") would not survive being copied as a seed, so it is drawn again instead.
 */
const GIVEN_SEED = /^[1-9]\d{0,8}$/;

/**
 * The seed of a link's `seed` parameter, or a new one from `random` (a value in [0, 1), as
 * `Math.random` gives) when the parameter is missing or not a seed. `drawn` says which.
 */
export function pickSeed(param: string | null, random: () => number): { seed: number; drawn: boolean } {
  if (param !== null && GIVEN_SEED.test(param)) return { seed: Number(param), drawn: false };
  return { seed: 1 + Math.floor(random() * SEED_DRAW_MAX), drawn: true };
}
