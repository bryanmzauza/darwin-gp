import { defineConfig } from 'vite';

// Relative base so the build works both on a custom domain and under /<repo>/ on GitHub Pages.
export default defineConfig({
  base: './',
});
