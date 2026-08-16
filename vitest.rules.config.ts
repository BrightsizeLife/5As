import { defineConfig } from 'vitest/config';

/**
 * Security-rules tests run separately from the rest of the suite because they
 * need the Firestore emulator running. Keeping them out of `npm test` means the
 * everyday feedback loop stays fast and needs no Java; `npm run test:rules`
 * starts the emulator and runs them for real.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    // The emulator is a shared, stateful resource: parallel files would clear
    // each other's data mid-test.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
