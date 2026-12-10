import { defineConfig } from '@playwright/test';

// Playwright Test has its own runner; it is never executed inside Vitest.
export default defineConfig({
  testDir: '.',
  testMatch: '**/tests/**/*.pw.spec.mjs',
  timeout: 180000,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  outputDir: 'test-results',
  use: { headless: true, screenshot: 'off', trace: 'off' },
});

