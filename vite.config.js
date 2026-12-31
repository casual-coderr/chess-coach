import { defineConfig } from 'vite';
// The finished site goes to dist, which the Android app also uses.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020', assetsInlineLimit: 0 },
});
