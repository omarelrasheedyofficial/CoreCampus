// SETUP-06: Playwright launches a browser against the synthetic loopback fixture only.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startFixture } from '../../shared/helpers/fixture-server.mjs';
import { assertSafeTarget } from '../../shared/config/guard.mjs';

test('SETUP-06 playwright launches a browser and asserts a synthetic page', async ({ page }) => {
  const fx = await startFixture();
  try {
    assertSafeTarget(fx.baseUrl);
    await page.goto(`${fx.baseUrl}/page`);
    await expect(page.locator('#banner')).toHaveText('Synthetic infrastructure fixture');
    await page.click('#b');
    await expect(page.locator('#out')).toHaveText('clicked');
    const dir = path.resolve(import.meta.dirname, '../evidence/screenshots');
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `setup-06-${process.env.SECURITY_RUN_ID || 'adhoc'}.png`) });
  } finally {
    await fx.close();
  }
});
