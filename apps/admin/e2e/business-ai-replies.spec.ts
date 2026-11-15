import { expect, test } from '@playwright/test';
import {
  updateBusinessAssistantConfigSchema,
  type BusinessAssistantConfig,
} from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

test('business owner can publish and disable OpenRouter replies', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await installDeterministicApi(page, { settingsManagement: true });
  let config: BusinessAssistantConfig = {
    businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
    aiAvailable: false,
    aiEnabled: false,
    welcomeText: 'Welcome to the test business.',
    fallbackText: 'The owner can help.',
    items: [],
    updatedAt: '2026-11-15T00:00:00.000Z',
  };
  await page.route('**/api/v1/business/current/assistant', async (route) => {
    if (route.request().method() === 'PUT') {
      config = {
        ...config,
        ...updateBusinessAssistantConfigSchema.parse(
          route.request().postDataJSON(),
        ),
      };
    }
    await route.fulfill({ json: config });
  });

  await page.goto('/?view=Settings');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  const section = page.getByRole('button', { name: /Questions & replies/i });
  await section.click();
  const toggle = page.getByRole('checkbox', { name: 'Enable AI replies' });
  await expect(toggle).toBeDisabled();

  config = { ...config, aiAvailable: true };
  await page.reload();
  await section.click();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByRole('button', { name: 'Publish answers' }).click();
  await expect(
    page.getByText('Answers published.', { exact: true }),
  ).toBeVisible();
  expect(config.aiEnabled).toBe(true);

  await page.reload();
  await section.click();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await page.getByRole('button', { name: 'Publish answers' }).click();
  await expect(
    page.getByText('Answers published.', { exact: true }),
  ).toBeVisible();
  expect(config.aiEnabled).toBe(false);
});
