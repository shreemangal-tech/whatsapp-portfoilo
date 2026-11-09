import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { installDeterministicApi } from './fixtures/mock-api';

test.beforeEach(async ({ page }) => {
  await installDeterministicApi(page, {
    catalogManagement: true,
    patientDirectory: true,
    settingsManagement: true,
  });
  await page.goto('/?view=Doctors');
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('heading', { name: 'Doctors', exact: true }),
  ).toBeVisible();
});

test('navigation expands and collapses while keeping module navigation operable', async ({
  page,
}, info) => {
  const sidebar = page.locator('.desktop-sidebar');
  const full = await sidebar.boundingBox();
  const brand = await sidebar.locator('.brand-mark').boundingBox();
  const toggle = await page
    .getByRole('button', { name: 'Collapse navigation' })
    .boundingBox();
  expect(
    Math.abs(brand!.y + brand!.height / 2 - toggle!.y - toggle!.height / 2),
  ).toBeLessThan(1);
  expect(toggle!.x).toBeGreaterThanOrEqual(brand!.x + brand!.width);
  const brandText = await sidebar.locator('.brand-mark > div').boundingBox();
  expect(brandText!.x + brandText!.width).toBeLessThanOrEqual(toggle!.x);
  await page.screenshot({
    path: info.outputPath('expanded-navigation.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await expect(
    page.getByRole('button', { name: 'Expand navigation' }),
  ).toHaveAttribute('aria-expanded', 'false');
  expect((await sidebar.boundingBox())!.width).toBeLessThan(full!.width / 2);
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Services', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Services', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Expand navigation' }),
  ).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(
    accessibility.violations.filter(
      ({ impact }) => impact === 'serious' || impact === 'critical',
    ),
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath('collapsed-navigation.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Expand navigation' }).click();
  expect((await sidebar.boundingBox())!.width).toEqual(full!.width);
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(sidebar).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test('drawer resizing preserves unsaved edits and the dirty-close guard, with a full-width phone view', async ({
  page,
}, info) => {
  await page
    .locator('.page-heading')
    .getByRole('button', { name: 'Add doctor', exact: true })
    .click();
  const drawer = page.getByRole('dialog');
  const field = drawer.getByRole('textbox').first();
  await field.fill('Unsaved doctor');
  const normal = await drawer.boundingBox();
  await drawer.getByRole('button', { name: 'Expand drawer' }).click();
  expect((await drawer.boundingBox())!.width).toBeGreaterThan(normal!.width);
  await expect(field).toHaveValue('Unsaved doctor');
  await page.screenshot({ path: info.outputPath('expanded-drawer.png') });
  await drawer.getByRole('button', { name: 'Restore drawer width' }).click();
  expect((await drawer.boundingBox())!.width).toEqual(normal!.width);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(2);
  await page.getByRole('button', { name: 'Keep current setup' }).click();
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(
    drawer.getByRole('button', { name: 'Expand drawer' }),
  ).toHaveCount(0);
  expect((await drawer.boundingBox())!.width).toBeLessThanOrEqual(320);
  await expect(field).toHaveValue('Unsaved doctor');
});

test('the shared background loads locally across the workspace, login and portal', async ({
  page,
  request,
}, info) => {
  const asset = await request.get('/clinic-pattern.svg');
  expect(asset.ok()).toBe(true);
  expect(asset.headers()['content-type']).toContain('image/svg+xml');
  await expect(page.locator('.desktop-workspace-shell')).toHaveCSS(
    'background-image',
    /clinic-pattern\.svg/,
  );
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.login-shell')).toHaveCSS(
    'background-image',
    /clinic-pattern\.svg/,
  );
  await page.screenshot({ path: info.outputPath('login-background.png') });
  await page.goto('/a');
  await expect(
    page.getByRole('heading', { name: 'This appointment link is unavailable' }),
  ).toBeVisible();
  await expect(page.locator('.portal-shell')).toHaveCSS(
    'background-image',
    /clinic-pattern\.svg/,
  );
  await page.screenshot({ path: info.outputPath('portal-background.png') });
});
