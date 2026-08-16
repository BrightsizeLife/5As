import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Firestore rules tests need a running emulator, so they live behind their
    // own config (`npm run test:rules`) and are excluded from the default run.
    exclude: ['**/node_modules/**', 'tests/rules/**'],
    environmentMatchGlobs: [['src/**/*.test.tsx', 'jsdom']],
    coverage: {
      provider: 'v8',
      include: ['src/engine/**/*.ts'],
      exclude: ['src/engine/**/*.test.ts', 'src/engine/index.ts'],
      // The engine is the product. We hold it to a much higher bar than the UI.
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
