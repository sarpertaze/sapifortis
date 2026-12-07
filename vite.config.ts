import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist/shell',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: { input: 'renderer.html' },
  },
});
