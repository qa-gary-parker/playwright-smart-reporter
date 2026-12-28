import { test } from '@playwright/test';

const never = () => new Promise<void>(() => {});

test('waits for the pay button', async ({ page }) => {
  test.setTimeout(3000);
  await page.locator('#pay').click();
});

test('waits for the refund button', async ({ page }) => {
  test.setTimeout(3000);
  await page.locator('#refund').click();
});

test('hangs', async () => {
  test.setTimeout(500);
  await never();
});

test.describe('hook', () => {
  test.beforeEach(async () => {
    test.setTimeout(500);
    await never();
  });
  test('hangs in beforeEach', () => {});
});
