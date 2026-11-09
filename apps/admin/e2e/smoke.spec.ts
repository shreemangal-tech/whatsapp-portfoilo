import { expect, test } from '@playwright/test';

test('renders the signed-out clinic entry point', async ({ page }) => {
  await page.goto('/');

  await expect(
    page.getByRole('heading', { name: 'Sign in to your clinic' }),
  ).toBeVisible();
  await expect(page.getByLabel('Email or login ID')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});
