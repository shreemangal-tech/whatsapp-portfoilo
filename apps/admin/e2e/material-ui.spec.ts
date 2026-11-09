import { expect, test } from '@playwright/test';

test('primary and secondary actions retain visible affordances when generated styles are missing', async ({
  page,
}, info) => {
  await page.goto('/');
  const primary = page.getByRole('button', { name: 'Sign in securely' });
  const secondary = page.getByRole('button', { name: 'Forgot password?' });
  await expect(primary).toBeVisible();
  await page.evaluate(() => {
    document
      .querySelectorAll('style[data-emotion]')
      .forEach((element) => element.remove());
  });
  await expect(primary).toHaveCSS('background-color', 'rgb(15, 118, 110)');
  await expect(primary).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(primary).toHaveCSS('font-weight', '700');
  await expect(secondary).toHaveCSS('border-top-width', '1px');
  await expect(secondary).toHaveCSS('border-top-style', 'solid');
  await secondary.click();
  await expect(
    page.getByRole('heading', { name: 'Reset your password' }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('static-button-styles.png') });
});

test('MUI renders on the server and hydrates public routes without replacing native labels', async ({
  page,
  request,
}) => {
  const response = await request.get('/this-route-does-not-exist');
  expect(response.status()).toBe(404);
  const html = await response.text();
  expect(html).toMatch(/<a[^>]+MuiLink-root/);
  expect(html).toContain('@layer mui');

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /hydration|did not match|cannot be a descendant/i.test(message.text())
    )
      errors.push(message.text());
  });
  await page.goto('/');
  await expect(page.getByLabel('Email or login ID')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  expect(
    await page.locator('head style[data-emotion^="clinic"]').count(),
  ).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
    'type',
    'text',
  );
  await page.goto('/this-route-does-not-exist');
  await expect(
    page.getByRole('heading', { name: 'This screen does not exist.' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Return home' }).click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to your clinic' }),
  ).toBeVisible();
  await page.goto('/design-system-preview');
  await page.getByRole('tab', { name: 'Activity', exact: true }).click();
  await expect(
    page.getByText('Recent operational activity appears here.'),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
