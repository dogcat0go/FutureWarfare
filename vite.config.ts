import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      '@fw/sim': path.resolve(__dirname, 'packages/sim/src/index.ts'),
    },
  },
  optimizeDeps: {
    exclude: ['@fw/sim'],
  },
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
  },
});
