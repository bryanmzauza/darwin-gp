import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// The circuit centrelines ship inside the bundle, so their MIT notice ships with it.
function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    apply: (_config, env) => env.command === 'build' && !env.isSsrBuild,
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.md',
        source: readFileSync(new URL('./THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8'),
      });
    },
  };
}

// Relative base so the build works both on a custom domain and under /<repo>/ on GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [thirdPartyNotices()],
});
