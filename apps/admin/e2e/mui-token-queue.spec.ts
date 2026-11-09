import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { installDeterministicApi } from './fixtures/mock-api';

test('populated staff token queue keeps current, waiting and action controls readable at every size', async ({
  page,
}, info) => {
  // Four complete accessibility audits and captures run in this one journey.
  test.slow();
  await installDeterministicApi(page, { bookingMode: 'TOKEN_QUEUE' });
  await page.goto('/?view=Appointments');
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  const queue = page.locator('.token-queue-panel');
  await expect(
    queue.getByText('Token #7', { exact: true }).first(),
  ).toBeVisible();
  await expect(queue.getByText('Next token #8')).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    for (const control of await queue.locator('button:visible').all()) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      }
    }
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations.filter(
        ({ impact }) => impact === 'serious' || impact === 'critical',
      ),
    ).toEqual([]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: info.outputPath(`Staff-queue-${width}.png`),
      animations: 'disabled',
      fullPage: true,
      style: 'nextjs-portal { visibility: hidden !important; }',
    });
  }
  await queue
    .getByRole('button', { name: 'Refresh token queue', exact: true })
    .click();
  await expect(
    queue.getByText('Token #7', { exact: true }).first(),
  ).toBeVisible();
  await expect(
    queue.getByRole('button', { name: 'Complete & next' }),
  ).toBeEnabled();
  await expect(
    queue.getByRole('button', { name: 'No-show & next' }),
  ).toBeEnabled();
  await expect(queue.getByRole('button', { name: 'End queue' })).toBeDisabled();
});
