import { defineConfig } from 'vite';
import { loadFiles } from './scripts/load-files.js';

export default defineConfig({
  base: './',
  plugins: [loadFiles()],
  server: { port: 5173, open: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
