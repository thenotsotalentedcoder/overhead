import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  worker: { format: 'es' },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 1500 },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4180',
      '/static': 'http://127.0.0.1:4180',
      '/ws': { target: 'ws://127.0.0.1:4180', ws: true },
    },
  },
  test: { root: '.', include: ['tests/**/*.test.ts'] },
} as any);
