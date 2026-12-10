import { defineConfig } from 'vitest/config';

// Vitest runs API / database / unit tests only. Playwright specs (*.pw.spec.mjs) are run by Playwright's own runner.
export default defineConfig({
  test: {
    include: ['**/tests/**/*.test.mjs'],
    exclude: ['**/node_modules/**', '**/*.pw.spec.mjs'],
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: 'forks',
    fileParallelism: false, // live groups share a 15-client session pooler on the test project
  },
});

