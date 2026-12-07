import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Everything a race or a training run is computed from. */
const FOLDERS = ['src/core', 'src/evolution'];
/** What each engine is free to round its own way. */
const ENGINE_MATHS = /Math\.(sin|cos|tan|asin|acos|atan|atan2|exp|expm1|log|log1p|log2|log10|pow|hypot|sinh|cosh|tanh|cbrt)\b/;
/** The members of Math every engine answers alike, bit for bit. Any other one is refused. */
const EXACT = ['abs', 'ceil', 'floor', 'fround', 'imul', 'max', 'min', 'PI', 'round', 'sign', 'sqrt', 'trunc'];
/** fmath.ts gets by on fewer. */
const FMATH_ONLY = ['abs', 'floor', 'fround', 'max', 'min', 'round', 'sqrt', 'trunc'];

/** The source with every comment taken out: line breaks stay, so do strings. */
function stripComments(source: string): string {
  let out = '';
  let quote = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = '';
      i++;
    } else if (c === "'" || c === '"' || c === '`') {
      quote = c;
      out += c;
      i++;
    } else if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Lines that use engine maths, `**`, or `Math` in any way other than `Math.<allowed member>`. */
function findForbidden(source: string, allowed: string[] = EXACT): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = [];
  stripComments(source)
    .split('\n')
    .forEach((text, index) => {
      const uses = [...text.matchAll(/\bMath\b(?:\s*\.\s*([A-Za-z_$][\w$]*))?/g)];
      const bad = ENGINE_MATHS.test(text) || text.includes('**') || uses.some((use) => !use[1] || !allowed.includes(use[1]));
      if (bad) hits.push({ line: index + 1, text: text.trim() });
    });
  return hits;
}

const name = (file: string) => relative(ROOT, file).split(sep).join('/');

function sources(): string[] {
  return FOLDERS.flatMap((folder) =>
    (readdirSync(join(ROOT, folder), { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts'))
      .map((file) => join(ROOT, folder, file)),
  ).sort();
}

/** `file:line  text` of every forbidden line, one per row: the failure message lists them all. */
function report(file: string, allowed?: string[]): string[] {
  return findForbidden(readFileSync(file, 'utf8'), allowed).map((hit) => `${name(file)}:${hit.line}  ${hit.text}`);
}

describe('deterministic maths guard', () => {
  it('catches every way of reaching the engine maths, and ignores comments', () => {
    assert.equal(findForbidden('const a = Math.sin(x);').length, 1);
    assert.equal(findForbidden('Float64Array.from(angles, Math.cos)').length, 1);
    assert.equal(findForbidden('const { sin } = Math;').length, 1);
    assert.equal(findForbidden("const f = Math['sin'];").length, 1);
    assert.equal(findForbidden('const r = Math.random();').length, 1);
    assert.equal(findForbidden('const a = x ** 2;').length, 1);
    assert.equal(findForbidden('x **= 2;').length, 1);
    assert.equal(findForbidden("const url = 'http://x'; const a = Math.atan2(y, x);").length, 1);
    assert.equal(findForbidden('// Math.sin(x)\n/** 2 ** 3 */\nconst a = 1; /* Math.pow */').length, 0);
    assert.equal(findForbidden('const a = Math.sqrt(Math.max(0, Math.abs(x))) * Math.PI;').length, 0);
    assert.deepEqual(findForbidden('const a = 1;\n/* two\n lines */\nconst b = Math.exp(a);').map((hit) => hit.line), [4]);
    assert.equal(findForbidden('const a = Math.ceil(x);', FMATH_ONLY).length, 1);
  });

  it('finds no engine maths and no ** in the simulator or the optimisers', () => {
    const found = sources().flatMap((file) => report(file));
    assert.equal(found.length, 0, `${found.length} lines to fix:\n${found.join('\n')}`);
  });

  it('builds fmath itself from exact operations only', () => {
    const file = join(ROOT, 'src/core/fmath.ts');
    const found = report(file, FMATH_ONLY);
    assert.equal(found.length, 0, found.join('\n'));
    // No reading a double through its bits either: that would bring the byte order in.
    const bits = stripComments(readFileSync(file, 'utf8')).match(/\b(DataView|ArrayBuffer|Uint8Array|Uint16Array|Uint32Array|Int32Array|Float32Array|BigInt\w*)\b|\.buffer\b/g);
    assert.equal(bits, null);
  });

  it('keeps the simulator and the optimisers to themselves: no import from outside the guarded folders', () => {
    const outside: string[] = [];
    for (const file of sources()) {
      const source = stripComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        const target = resolve(dirname(file), match[1]);
        const inside =
          match[1].startsWith('.') &&
          FOLDERS.some((folder) => {
            const base = resolve(ROOT, folder);
            return target === base || target.startsWith(base + sep);
          });
        if (!inside) outside.push(`${name(file)} imports ${match[1]}`);
      }
    }
    assert.equal(outside.length, 0, outside.join('\n'));
  });
});
