import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { installDeterministicApi } from './fixtures/mock-api';

const boundaries = [
  320, 375, 390, 767, 768, 1023, 1024, 1279, 1280, 1440,
] as const;
const capturedBoundaries = new Set([320, 767, 768, 1279, 1280, 1440]);

async function signIn(page: Page): Promise<void> {
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
}

test('P15 keeps the authorized shell stable at every navigation boundary', async ({
  page,
}, testInfo) => {
  await installDeterministicApi(page);
  await page.goto('/');
  await signIn(page);

  for (const width of boundaries) {
    await page.setViewportSize({ height: width <= 767 ? 720 : 900, width });
    await expect(
      page.getByRole('heading', { name: 'Dashboard', exact: true }),
    ).toBeVisible();

    const mobileNavigation = page.getByRole('navigation', {
      name: 'Mobile navigation',
    });
    const desktopNavigation = page.getByRole('navigation', {
      name: 'Main navigation',
    });
    if (width <= 767) {
      await expect(mobileNavigation).toBeVisible();
      await expect(desktopNavigation).toBeHidden();
    } else {
      await expect(desktopNavigation).toBeVisible();
      await expect(mobileNavigation).toBeHidden();
    }

    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);

    if (testInfo.project.name === 'chromium' && capturedBoundaries.has(width)) {
      await testInfo.attach(`shell-boundary-${String(width)}`, {
        body: await page.screenshot({ animations: 'disabled', fullPage: true }),
        contentType: 'image/png',
      });
    }
  }
});
