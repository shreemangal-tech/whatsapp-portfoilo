import { expect, test } from '@playwright/test';

test('static Hosting serves portal with its restrictive headers and preserved assets', async ({
  page,
  request,
}) => {
  const response = await request.get('/a');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['referrer-policy']).toBe('no-referrer');
  expect(response.headers()['content-security-policy']).toContain(
    "base-uri 'none'",
  );
  expect(response.headers()['content-security-policy']).not.toContain(
    'facebook',
  );
  expect(response.headers()['x-robots-tag']).toContain('noindex');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/a');
  await expect(
    page.getByRole('heading', { name: /appointment/i }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
  const pattern = await request.get('/clinic-pattern.svg');
  expect(pattern.status()).toBe(200);
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('Disallow: /a');
});
