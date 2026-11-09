import { expect, test } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

for (const persona of ['owner', 'doctor', 'platform'] as const) {
  test(`${persona} header keeps context, actions and sans-serif typography at every size`, async ({
    page,
  }, info) => {
    await installDeterministicApi(page, {
      persona,
      platformManagement: true,
      catalogManagement: true,
    });
    await page.goto('/');
    await expect(page.locator('body')).toHaveCSS('font-family', /Segoe UI/);
    await expect(
      page.getByRole('button', { name: 'Sign in securely' }),
    ).toHaveCSS('font-family', /Segoe UI/);
    await page.getByLabel('Email or login ID').fill(`${persona}@example.test`);
    await page
      .getByLabel('Password', { exact: true })
      .fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await expect(page.locator('.desktop-topbar')).toBeVisible();
    await expect(
      page.getByRole('heading', {
        name:
          persona === 'platform'
            ? 'Clinics'
            : persona === 'doctor'
              ? 'Welcome, Dr. Mira Shah'
              : 'Dashboard',
        exact: true,
      }),
    ).toBeVisible();

    for (const width of [1440, 1101, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const context = await page.locator('.topbar-context').boundingBox();
      const account = await page.locator('.desktop-user-menu').boundingBox();
      expect(context!.x + context!.width).toBeLessThanOrEqual(account!.x);
      await expect(
        page.getByRole('button', { name: 'Sign out', exact: true }),
      ).toBeVisible();
      await expect(page.locator('.shell-current-view')).toHaveCSS(
        'font-family',
        /Segoe UI/,
      );
      await expect(page.locator('.shell-current-view')).toHaveCSS(
        'font-size',
        width <= 767 ? '20px' : '24px',
      );
      if (width >= 768) {
        await expect(page.locator('.shell-page-context > small')).toHaveCSS(
          'font-size',
          '16px',
        );
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath(`header-${persona}-${width}.png`),
        fullPage: true,
      });
    }
  });
}

test('the public portal shares the same explicit font', async ({ page }) => {
  await installDeterministicApi(page);
  await page.goto('/a');
  await expect(
    page.getByRole('heading', { name: 'This appointment link is unavailable' }),
  ).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('font-family', /Segoe UI/);
  await expect(page.getByRole('heading').first()).toHaveCSS(
    'font-family',
    /Segoe UI/,
  );
});

test('platform clinic context keeps All clinics on one line and returns to administration', async ({
  page,
}, info) => {
  await installDeterministicApi(page, {
    persona: 'platform',
    platformManagement: true,
  });
  await page.goto('/');
  await page.getByLabel('Email or login ID').fill('platform@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(
    page.getByRole('heading', { name: 'Dashboard', exact: true }),
  ).toBeVisible();
  const allClinics = page.getByRole('button', {
    name: 'All clinics',
    exact: true,
  });
  for (const width of [1440, 1101, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(allClinics).toBeVisible();
    await expect(allClinics).toHaveCSS('white-space', 'nowrap');
    const context = await page.locator('.topbar-context').boundingBox();
    const account = await page.locator('.desktop-user-menu').boundingBox();
    expect(context!.x + context!.width).toBeLessThanOrEqual(account!.x);
    if (width >= 768) {
      expect(
        (await page.locator('.desktop-topbar').boundingBox())!.height,
      ).toBeLessThanOrEqual(128);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: info.outputPath(`managed-clinic-header-${width}.png`),
      fullPage: true,
    });
  }
  await allClinics.click();
  await expect(
    page.getByRole('heading', { name: 'Clinics', exact: true }),
  ).toBeVisible();
});
