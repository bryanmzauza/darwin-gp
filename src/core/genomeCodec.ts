/**
 * A genome as text: base64 of its float32 weights, least significant byte first, the format of
 * tests/fixtures/golden.json. Pure (no Node, no DOM), so the page that keeps drivers and a server
 * that ranks them read a genome alike.
 */

/**
 * The largest weight a stored genome may hold. Evolved weights sit within a few units of zero (the
 * golden driver's largest is under 2), and the network saturates long before this, so a larger one
 * is a broken or hand-made genome rather than a driver.
 */
export const GENOME_LIMIT = 50;

/** Standard base64 alphabet, padding only at the end. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function encodeGenome(genome: Float32Array): string {
  // DataView with the byte order spelled out: a Float32Array's own bytes follow the machine's.
  const view = new DataView(new ArrayBuffer(4 * genome.length));
  for (let i = 0; i < genome.length; i++) view.setFloat32(4 * i, genome[i], true);
  let raw = '';
  for (let i = 0; i < view.byteLength; i++) raw += String.fromCharCode(view.getUint8(i));
  return btoa(raw);
}

/**
 * The genome of `expectedLength` weights written in `text`, or null if the text is not base64, holds
 * another number of weights, or any weight is not a finite number within ±GENOME_LIMIT. Stored text
 * may come from another tab or a hand edit, and the race must never see such a genome. Which brain
 * the weights were trained for is not checked here: that is the version stored beside them.
 */
export function decodeGenome(text: string, expectedLength: number): Float32Array | null {
  // Both checks come before atob, which throws on what it cannot read: the pattern alone still lets
  // through text such as 'A' or 'AB=', and whole groups of four leave only text atob reads.
  if (!BASE64.test(text) || text.length % 4 !== 0) return null;
  const raw = atob(text);
  if (raw.length !== 4 * expectedLength) return null;
  const view = new DataView(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) view.setUint8(i, raw.charCodeAt(i));
  const genome = new Float32Array(expectedLength);
  for (let i = 0; i < expectedLength; i++) {
    const weight = view.getFloat32(4 * i, true);
    // Written so that NaN, which fails every comparison, is refused too.
    if (!(Math.abs(weight) <= GENOME_LIMIT)) return null;
    genome[i] = weight;
  }
  return genome;
}
