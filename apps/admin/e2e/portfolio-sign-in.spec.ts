import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio sign-in',
);

for (const width of [1440, 390, 320]) {
  test(`Portfolio sign-in and account help at ${String(width)}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await installDeterministicApi(page);
    await page.goto('/');

    await expect(
      page.getByRole('heading', {
        name: 'Manage WhatsApp messages and bookings',
      }),
    ).toBeVisible();
    await expect(page.getByText('Running build', { exact: true })).toHaveCount(
      0,
    );
    const signIn = page.getByRole('button', { name: 'Sign in securely' });
    await expect(signIn).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const accessibility = await new AxeBuilder({ page })
      .include('.portfolio-sign-in')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      accessibility.violations.map(({ id, nodes }) => ({
        id,
        elements: nodes.map(({ target }) => target),
      })),
    ).toEqual([]);
    if (width !== 320) {
      await page.screenshot({
        path: info.outputPath('portfolio-sign-in.png'),
        fullPage: true,
      });
    }

    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(
      page.getByRole('heading', { name: 'Reset your password' }),
    ).toBeVisible();
    await page.getByLabel('Owner email address').fill('owner@example.test');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByText(/If that account exists/i)).toBeVisible();

    await page.getByRole('button', { name: 'Register a new business' }).click();
    await expect(
      page.getByRole('heading', { name: 'Create your owner account' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Send verification link' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign in' }).click();

    await page
      .getByRole('button', { name: 'Resend verification email' })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Resend verification email' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Send verification email' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign in' }).click();

    await page
      .getByLabel('Email address', { exact: true })
      .fill('owner@example.test');
    await page.locator('input[type=password]').fill('synthetic-password');
    await signIn.click();
    await expect(
      page.getByRole('heading', { name: /Welcome to/ }),
    ).toBeVisible();
  });
}
