import type { Rng } from './rng';

/**
 * Driver names: the one a new driver is given, and the check on one typed in. Pure (no DOM), so
 * whatever keeps a name checks it the same way. The generated names are Portuguese proper names in
 * either language of the page, like a nickname, so they are not translated.
 */

export const NAME_MIN = 3;
export const NAME_MAX = 24;

export type Gender = 'masculine' | 'feminine';

export interface Animal {
  name: string;
  /** Which form of the adjective goes with it. */
  gender: Gender;
}

/** An adjective in both genders; several have one form for both. */
export type Adjective = Readonly<Record<Gender, string>>;

const animals = (gender: Gender, names: string[]): Animal[] => names.map((name) => ({ name, gender }));
const adjective = (masculine: string, feminine = masculine): Adjective => ({ masculine, feminine });

export const ANIMALS: readonly Animal[] = [
  ...animals('masculine', ['Falcão', 'Gavião', 'Lince', 'Lobo', 'Guepardo', 'Tubarão', 'Carcará', 'Golfinho', 'Bisão', 'Texugo', 'Javali', 'Furão']),
  ...animals('feminine', ['Onça', 'Coruja', 'Raposa', 'Jaguatirica', 'Águia', 'Gazela', 'Lebre', 'Arara', 'Andorinha', 'Leoa', 'Garça', 'Ariranha']),
];

export const ADJECTIVES: readonly Adjective[] = [
  adjective('Ligeiro', 'Ligeira'),
  adjective('Veloz'),
  adjective('Valente'),
  adjective('Bravo', 'Brava'),
  adjective('Feroz'),
  adjective('Astuto', 'Astuta'),
  adjective('Ousado', 'Ousada'),
  adjective('Sereno', 'Serena'),
  adjective('Certeiro', 'Certeira'),
  adjective('Audaz'),
  adjective('Destemido', 'Destemida'),
  adjective('Esperto', 'Esperta'),
  adjective('Elétrico', 'Elétrica'),
  adjective('Implacável'),
  adjective('Atrevido', 'Atrevida'),
  adjective('Sagaz'),
];

/** Words refused in a name typed in, in lower case and without accents, as each word is compared. */
const BLOCKED: ReadonlySet<string> = new Set([
  'porra', 'caralho', 'merda', 'puta', 'puto', 'buceta', 'foda', 'viado', 'bosta', 'cacete',
  'fuck', 'shit', 'cunt', 'bitch', 'dick', 'nigger', 'faggot',
]);

/**
 * How many times a name already taken is drawn again before it is kept anyway. There are 38 016
 * names and only a few dozen drivers, so a clash hardly ever outlasts one draw; the bound only
 * keeps a full set from looping for ever.
 */
const REDRAWS = 20;

function drawName(rng: Rng): string {
  const animal = ANIMALS[rng.int(ANIMALS.length)];
  const form = ADJECTIVES[rng.int(ADJECTIVES.length)][animal.gender];
  return `${animal.name} ${form} ${1 + rng.int(99)}`;
}

/**
 * A name such as "Falcão Ligeiro 17" or "Onça Ligeira 4", the adjective agreeing with the animal.
 * Drawn from `rng` alone, so the same seed gives the same name; one in `taken` is drawn again.
 */
export function generateName(rng: Rng, taken?: ReadonlySet<string>): string {
  let name = drawName(rng);
  for (let redraw = 0; redraw < REDRAWS && taken?.has(name); redraw++) name = drawName(rng);
  return name;
}

/** Letters, digits, spaces and hyphens: the only characters a name may hold. */
const ALLOWED = /^[\p{L}\p{N} -]+$/u;
const LETTER = /\p{L}/u;
const MARKS = /\p{M}/gu;

/**
 * The name typed in, tidied, or null if it is refused: NAME_MIN to NAME_MAX characters, all of them
 * letters, digits, spaces or hyphens, at least one a letter, and no blocked word. The tidied name is
 * what gets kept, so a name is always shown as it was checked.
 */
export function validateName(text: string): string | null {
  // NFC first, so that a letter typed as letter plus accent is counted, and kept, as one.
  // Any run of white space, a pasted tab or no-break space included, becomes one plain space.
  const name = text.normalize('NFC').trim().replace(/\s+/g, ' ');
  // By code point, so that a letter beyond the 16-bit range counts once, not as two UTF-16 units.
  const length = [...name].length;
  if (length < NAME_MIN || length > NAME_MAX) return null;
  if (!ALLOWED.test(name) || !LETTER.test(name)) return null;
  // Whole words only, so that a harmless word that merely contains a blocked one passes; without
  // case or accents, so that neither hides one.
  const words = name.split(/[ -]/).map((word) => word.toLowerCase().normalize('NFD').replace(MARKS, ''));
  if (words.some((word) => BLOCKED.has(word))) return null;
  return name;
}
