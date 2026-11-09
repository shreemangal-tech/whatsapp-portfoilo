import { expect, test } from '@playwright/test';
import { expectVisibleFieldFocus } from './fixtures/field-focus';
import { installDeterministicApi } from './fixtures/mock-api';

test('clinic search uses one rounded focus surface and still filters results', async ({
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
  await expect(
    page.getByRole('heading', { name: 'Clinics', exact: true }),
  ).toBeVisible();
  const input = page.getByRole('searchbox', { name: 'Search clinics' });
  const frame = page.locator('.platform-clinic-search');
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.keyboard.press('Tab');
    await expectVisibleFieldFocus(input, `clinic search at ${width}px`);
    await expect(frame).toHaveCSS('border-top-width', '1px');
    expect(
      await frame.evaluate((element) =>
        parseFloat(getComputedStyle(element).borderTopLeftRadius),
      ),
    ).toBeGreaterThan(0);
    const box = await frame.boundingBox();
    if (!box) throw new Error('Search field is missing bounds');
    await page.screenshot({
      path: info.outputPath(`clinic-search-focused-${width}.png`),
      clip: {
        x: box.x - 6,
        y: box.y - 6,
        width: box.width + 12,
        height: box.height + 12,
      },
    });
  }
  await input.fill('no-matching-clinic');
  await expect(
    page.getByText('No matching clinics', { exact: true }),
  ).toBeVisible();
  await input.fill('north');
  await expect(
    page.getByRole('heading', { name: /North Star Clinic With/ }),
  ).toBeVisible();
});

test('standalone login inputs retain a visible rounded focus and password toggle', async ({
  page,
}) => {
  await page.goto('/');
  for (const name of ['Email or login ID', 'Password']) {
    const input = page.getByLabel(name, { exact: true });
    await page.keyboard.press('Tab');
    await expectVisibleFieldFocus(input, name);
    await expect(input).toHaveCSS('border-top-width', '1px');
    expect(
      await input.evaluate((element) =>
        parseFloat(getComputedStyle(element).borderTopLeftRadius),
      ),
    ).toBeGreaterThan(0);
  }
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
    'type',
    'text',
  );
});

test('validation retains its error border and visible focus', async ({
  page,
}) => {
  await page.goto('/design-system-preview');
  const input = page.locator('input[aria-invalid="true"]');
  await page.keyboard.press('Tab');
  await expectVisibleFieldFocus(input, 'invalid field');
  await expect(input).toHaveCSS('border-top-color', 'rgb(180, 35, 24)');
  await expect(input).toHaveCSS('outline-color', 'rgb(180, 35, 24)');
});
