import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultConfig } from '../src/core/config';
import { inputKeys, OUTPUT_KEYS } from '../src/core/simulation';
import type { Track } from '../src/core/track';
import { circuits } from '../src/core/tracks';
import { algorithms } from '../src/evolution';
import { countryName, en, format, inputHelp, inputLabel, pickLang, pt, trackName } from '../src/ui/i18n';
import { readItem, writeItem } from '../src/ui/storage';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dictionaries: Record<string, Record<string, string>> = { pt, en };

/** The text of `key`, or undefined when the dictionary has no such key. */
const text = (dictionary: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(dictionary, key) ? dictionary[key] : undefined;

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

const name = (file: string) => relative(ROOT, file).split(sep).join('/');

/** `src/main.ts` and every TypeScript file under `src/ui`, except the dictionary itself. */
function interfaceSources(): string[] {
  const ui = (readdirSync(join(ROOT, 'src/ui'), { recursive: true }) as string[])
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(ROOT, 'src/ui', file))
    .filter((file) => name(file) !== 'src/ui/i18n.ts');
  return [join(ROOT, 'src/main.ts'), ...ui].sort();
}

describe('interface language', () => {
  it('picks the language: ?lang= first, then the stored choice, then the browser, Portuguese when unknown', () => {
    const table: Array<[string | null, string | null, string | undefined, string]> = [
      ['en', 'pt', 'pt-BR', 'en'],
      [null, 'en', 'pt-BR', 'en'],
      [null, null, 'pt-PT', 'pt'],
      [null, null, 'PT-br', 'pt'],
      [null, null, 'en-US', 'en'],
      [null, null, undefined, 'pt'],
      ['xx', 'zz', 'fr', 'en'],
    ];
    for (const [query, stored, browser, expected] of table) {
      assert.equal(pickLang(query, stored, browser), expected, `query ${query}, stored ${stored}, browser ${browser}`);
    }
  });

  it('fills placeholders and leaves unknown ones alone', () => {
    assert.equal(format('Ger. {n}: {text}', { n: 40, text: 'x' }), 'Ger. 40: x');
    assert.equal(format('{a} {b}', { a: 1 }), '1 {b}');
  });

  it('has every key used by index.html, in both languages', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const keys = [...html.matchAll(/data-i18n(?:-aria|-title)?="([^"]*)"/g)].map((match) => match[1]);
    assert.ok(keys.length >= 20, `only ${keys.length} translated attributes in index.html`);
    const missing = keys.filter((key) => !text(pt, key) || !text(en, key));
    assert.deepEqual(missing, [], `keys missing from a dictionary: ${missing.join(', ')}`);
  });

  it('names every input and output in both languages, uniquely, and keeps the Portuguese names', () => {
    const inputs = inputKeys(defaultConfig).map((key) => `input.${key}`);
    const outputs = OUTPUT_KEYS.map((key) => `output.${key}`);
    for (const [lang, dictionary] of Object.entries(dictionaries)) {
      for (const key of [...inputs, ...outputs]) assert.ok(text(dictionary, key), `${lang}: no text for ${key}`);
      // The network view lists the inputs in one column and the outputs in another.
      for (const group of [inputs, outputs]) {
        const names = group.map((key) => text(dictionary, key));
        assert.equal(new Set(names).size, names.length, `${lang}: two of ${group.join(', ')} share a name`);
      }
    }
    assert.equal(pt['input.lateral'], 'posição lateral');
    assert.equal(pt['input.angle'], 'ângulo c/ pista');
    // Before any language is chosen the page speaks Portuguese.
    assert.equal(inputLabel('lateral'), 'posição lateral');
  });

  it('explains every input in both languages', () => {
    for (const key of inputKeys(defaultConfig)) {
      for (const [lang, dictionary] of Object.entries(dictionaries)) {
        assert.ok(text(dictionary, `help.${key}`)?.trim(), `${lang}: no help for ${key}`);
      }
    }
    // Before any language is chosen the page speaks Portuguese.
    assert.equal(inputHelp('speed'), pt['help.speed']);
    assert.equal(inputHelp('no-such-input'), '');
  });

  it('names every circuit and country in both languages', () => {
    const english: Record<string, string> = { monaco: 'Monaco', imola: 'Imola', bahrain: 'Bahrain', cota: 'Circuit of the Americas' };
    assert.equal(circuits.length, 12);
    for (const circuit of circuits) {
      for (const [lang, dictionary] of Object.entries(dictionaries)) {
        assert.ok(text(dictionary, `track.${circuit.id}`), `${lang}: no name for ${circuit.id}`);
        assert.ok(text(dictionary, `country.${circuit.countryCode}`), `${lang}: no name for ${circuit.countryCode}`);
      }
      assert.equal(text(pt, `track.${circuit.id}`), circuit.name);
      assert.equal(text(pt, `country.${circuit.countryCode}`), circuit.country);
      assert.equal(text(en, `track.${circuit.id}`), english[circuit.id] ?? circuit.name);
    }
    assert.equal(trackName({ id: 'seed-42', name: 'Pista #42' } as Track), 'Pista #42');
    assert.equal(countryName(undefined), 'pista sorteada');
  });

  it('names every algorithm as the benchmark does, in Portuguese', () => {
    for (const algorithm of algorithms) assert.equal(text(pt, `algo.${algorithm.id}`), algorithm.name, algorithm.id);
  });

  it('writes English without Portuguese letters', () => {
    const portuguese = Object.entries(en).filter(([, value]) => /[ãõçêâôáéíóúà]/i.test(value));
    assert.deepEqual(portuguese, []);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort());
    for (const [lang, dictionary] of Object.entries(dictionaries)) {
      for (const [key, value] of Object.entries(dictionary)) assert.ok(value.trim() !== '', `${lang}: ${key} is empty`);
    }
  });

  it('keeps interface text out of the code: no accented letter outside i18n.ts', () => {
    const files = interfaceSources();
    // A file of src/ui itself and one in a folder under it: the scan goes down every level.
    for (const expected of ['src/ui/networkView.ts', 'src/ui/gl/renderer3d.ts']) {
      assert.ok(files.some((file) => name(file) === expected), `${expected} not scanned: ${files.map(name).join(', ')}`);
    }
    assert.ok(files.length > 10, files.map(name).join(', '));
    const hits: string[] = [];
    for (const file of files) {
      stripComments(readFileSync(file, 'utf8'))
        .split('\n')
        .forEach((line, index) => {
          if (/[áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ]/.test(line)) hits.push(`${name(file)}:${index + 1}`);
        });
    }
    assert.deepEqual(hits, [], `interface text outside src/ui/i18n.ts:\n${hits.join('\n')}`);
  });
});

describe('storage', () => {
  it('never throws: a storage that throws, a missing storage', () => {
    const broken = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
    } as unknown as Storage;
    assert.equal(readItem('darwin-gp:lang', broken), null);
    assert.equal(writeItem('darwin-gp:lang', 'en', broken), false);
    assert.equal(readItem('darwin-gp:lang', null), null);
    assert.equal(writeItem('darwin-gp:lang', 'en', null), false);

    // Some browsers throw on merely reading `localStorage`: the default has to be read inside the guard.
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      assert.equal(readItem('darwin-gp:lang'), null);
      assert.equal(writeItem('darwin-gp:lang', 'en'), false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }

    const items = new Map<string, string>();
    const working = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    } as unknown as Storage;
    assert.equal(readItem('darwin-gp:lang', working), null);
    assert.equal(writeItem('darwin-gp:lang', 'en', working), true);
    assert.equal(readItem('darwin-gp:lang', working), 'en');
  });
});
