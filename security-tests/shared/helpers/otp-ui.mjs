// Browser helpers for the Admin email-OTP screen (Playwright). The code is read from the in-memory mail sink and typed into the
// real form; it is never logged, never screenshotted (shots are taken before typing or after the screen is gone).
import { expect } from '@playwright/test';

const STORAGE_KEY_RE = /^sb-.*-auth-token$/;
let lastLogin = 0;

/** Real login form. Returns the Auth token endpoint status; retries once after a 429 (Supabase per-IP limit). */
export async function uiLogin(page, base, email, password) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = 4000 - (Date.now() - lastLogin);
    if (wait > 0) await page.waitForTimeout(wait);
    lastLogin = Date.now();
    await page.goto(`${base}/login`);
    const tokenResp = page.waitForResponse((r) => r.url().includes('/auth/v1/token'));
    await page.locator('input[type=email]').fill(email);
    await page.locator('input[type=password]').fill(password);
    await page.locator('button[type=submit]').click();
    const status = (await tokenResp).status();
    if (status !== 429) return status;
    await page.waitForTimeout(65000);
  }
  return 429;
}

export const sessionsIn = (page) => page.evaluate((re) => Object.entries(localStorage).filter(([k]) => new RegExp(re).test(k)).map(([, v]) => ({ accessToken: JSON.parse(v).access_token })), STORAGE_KEY_RE.source);

export const otpScreen = (page) => page.getByRole('heading', { name: 'Verify your identity' });

/** Waits for the OTP screen that follows a successful password login. */
export async function expectOtpScreen(page) { await expect(otpScreen(page)).toBeVisible({ timeout: 30000 }); }

/** Clicks "Send verification code" and returns the code delivered to the sink (memory only). */
export async function sendCodeInUi(page, sink, email) {
  const before = sink.count(email);
  await page.getByRole('button', { name: /send verification code/i }).click();
  await expect.poll(() => sink.count(email), { timeout: 20000 }).toBe(before + 1);
  return sink.peekCode(email);
}

export async function typeCode(page, code) {
  await page.getByLabel('Digit 1').fill(code); // the form distributes a pasted value over the six boxes
}
export async function clearCode(page) {
  // the boxes ignore empty fill(); use the form's own Backspace handling so digits really disappear before any screenshot
  await page.getByLabel('Digit 6').focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
}
export const clickVerify = (page) => page.getByRole('button', { name: /verify and continue/i }).click();
