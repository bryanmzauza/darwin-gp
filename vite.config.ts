import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { ogTags } from './scripts/ogTags';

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

// Link preview tags; the image and the page's address only when the deploy passes SITE_URL (see scripts/ogTags.ts).
function ogPreview(): Plugin {
  return {
    name: 'og-preview',
    transformIndexHtml(html) {
      const tags = ogTags(process.env.SITE_URL).replaceAll('\n', '\n    ');
      // A function, so that a `$&` or `$'` in a hand-set SITE_URL is written as it is, not expanded.
      return html.replace('</head>', () => `  ${tags}\n  </head>`);
    },
  };
}

// Relative base so the build works both on a custom domain and under /<repo>/ on GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [thirdPartyNotices(), ogPreview()],
});
