import type { SimConfig } from '../src/core/config';

/**
 * The switches the benchmark's `--set` may flip, each with the reader of its value (undefined for
 * a value it does not take). Everything else is refused: a typo that quietly fell back to the
 * default config would measure the default while the table claims the variant.
 */
const readers: { [K in keyof SimConfig]?: (value: string) => SimConfig[K] | undefined } = {
  positionSensors: (value) => (value === 'true' ? true : value === 'false' ? false : undefined),
  memory: (value) => (value === 'none' || value === 'elman' || value === 'cells' ? value : undefined),
  controls: (value) => (value === 'speed' || value === 'pedals' ? value : undefined),
  noise: (value) => {
    const level = value === '' ? NaN : Number(value);
    return level >= 0 && level <= 0.2 ? level : undefined;
  },
};

/** Reads `key=value,key=value` (empty: no overrides) into the fields of SimConfig it changes. */
export function parseOverrides(text: string): Partial<SimConfig> {
  const overrides: Partial<Record<keyof SimConfig, unknown>> = {};
  for (const pair of text.split(',')) {
    if (pair.trim() === '') continue;
    const at = pair.indexOf('=');
    const key = (at < 0 ? pair : pair.slice(0, at)).trim();
    const value = at < 0 ? '' : pair.slice(at + 1).trim();
    const read = Object.hasOwn(readers, key) ? readers[key as keyof SimConfig] : undefined;
    if (!read) throw new Error(`--set: unknown key "${key}" (known: ${Object.keys(readers).join(', ')})`);
    const parsed = read(value);
    if (parsed === undefined) throw new Error(`--set: ${key} does not take "${value}"`);
    overrides[key as keyof SimConfig] = parsed;
  }
  return overrides as Partial<SimConfig>;
}
