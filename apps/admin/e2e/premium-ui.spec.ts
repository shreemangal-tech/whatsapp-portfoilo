import path from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { installDeterministicApi } from './fixtures/mock-api';

const widths = [1440, 768, 390] as const;
const capturePhase = process.env.UI_CAPTURE_PHASE ?? 'after';

test.describe('premium UI synthetic review evidence', () => {
  for (const width of widths) {
    for (const view of [
      'Auth',
      'Dashboard',
      'Appointments',
      'Inbox',
      'Portal',
    ]) {
      test(`${view} at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ height: 900, width });
        await installDeterministicApi(page, { appointmentWorkbench: true });
        await page.goto(view === 'Portal' ? '/a' : `/?view=${view}`);
        if (view === 'Portal') {
          await expect(
            page.getByRole('heading', {
              name: 'This appointment link is unavailable',
            }),
          ).toBeVisible();
        } else if (view === 'Auth') {
          await expect(
            page.getByRole('heading', {
              name: 'Sign in to your clinic',
            }),
          ).toBeVisible();
        } else {
          await page.getByLabel('Email or login ID').fill('owner@example.test');
          await page
            .getByLabel('Password', { exact: true })
            .fill('synthetic-password');
          await page.getByRole('button', { name: 'Sign in securely' }).click();
          await expect(
            page.getByRole('heading', { name: view, exact: true }),
          ).toBeVisible();
          await expect(page.getByText('Loading clinic access…')).toBeHidden();
          await expect(
            page
              .locator('.workspace-content')
              .getByText(/Loading appointments|Loading conversations/),
          ).toHaveCount(0);
        }
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          results.violations.filter(
            ({ impact }) => impact === 'critical' || impact === 'serious',
          ),
        ).toEqual([]);
        await page.evaluate(() => window.scrollTo(0, 0));
        if (capturePhase !== 'before' && view !== 'Inbox') {
          await expect(page).toHaveScreenshot(`${view}-${width}.png`, {
            animations: 'disabled',
            maxDiffPixelRatio: 0.001,
            stylePath: path.resolve('e2e/visual-snapshot.css'),
          });
        }
        const screenshot = await page.screenshot({
          animations: 'disabled',
          fullPage: true,
          style: 'nextjs-portal { visibility: hidden !important; }',
          ...(process.env.UI_CAPTURE_PHASE
            ? {
                path: path.resolve(
                  '../../docs/redesign/premium',
                  capturePhase,
                  `${view}-${width}.png`,
                ),
              }
            : {}),
        });
        await testInfo.attach(`${view}-${width}`, {
          body: screenshot,
          contentType: 'image/png',
        });
      });
    }
  }
});

test('shared primitives have a stable visual baseline', async ({ page }) => {
  await page.goto('/design-system-preview');
  await expect(
    page.getByRole('heading', { name: 'Clinic reception design system' }),
  ).toBeVisible();
  // Exercise React state before screenshot caret styling touches server-rendered inputs.
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(
    page.getByText('Recent operational activity appears here.'),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(
    page.getByText('Summary information remains in the first panel.'),
  ).toBeVisible();
  for (const width of widths) {
    await page.setViewportSize({ height: 900, width });
    await expect(page.locator('.ds-preview')).toHaveScreenshot(
      `primitives-${width}.png`,
      {
        animations: 'disabled',
        maxDiffPixelRatio: 0.001,
        stylePath: path.resolve('e2e/visual-snapshot.css'),
      },
    );
  }
});

test('appointments keep booking and toolbar actions reachable at all boundaries and landscape', async ({
  page,
}) => {
  await installDeterministicApi(page, {
    bookingMode: 'TIME_SLOT',
    appointmentWorkbench: true,
  });
  await page.goto('/?view=Appointments');
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('heading', { name: 'Appointments', exact: true }),
  ).toBeVisible();
  for (const width of [320, 375, 390, 767, 768, 1023, 1024, 1279, 1280, 1440]) {
    await page.setViewportSize({ height: 900, width });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    const controls = page
      .locator('.appointments-v2-toolbar')
      .locator('button:visible, select:visible, input:visible');
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      if (!box) throw new Error('Toolbar control has no visible bounds');
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    }
    const booking = page
      .locator('.page-heading')
      .getByRole('button', { name: 'Book appointment', exact: true });
    await expect(booking).toBeVisible();
  }
  await page.setViewportSize({ height: 390, width: 844 });
  await page
    .locator('.page-heading')
    .getByRole('button', { name: 'Book appointment', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole('button', { name: /Close/ }).first();
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
