/**
 * What Vite puts in `import.meta.env`, as far as the page reads it. Only main.ts reads it: the
 * modules the tests import under Node take what they need as arguments.
 */
interface ImportMetaEnv {
  /** True under the dev server, false in a build. */
  readonly DEV: boolean;
  /** The ranking server's address, set at build time; empty or absent when there is none. */
  readonly VITE_RANKING_API?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
