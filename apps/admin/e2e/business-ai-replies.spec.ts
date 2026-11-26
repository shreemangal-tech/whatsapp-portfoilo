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

test('business owner can approve and enable automated recovery wording', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await installDeterministicApi(page, { settingsManagement: true });
  let assistant: BusinessAssistantConfig = {
    businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
    aiAvailable: true,
    aiEnabled: true,
    welcomeText: 'Welcome to the test business.',
    fallbackText: 'The owner can help.',
    items: [],
    updatedAt: '2026-11-15T00:00:00.000Z',
  };
  let recovery = {
    configured: true,
    version: 0,
    enabled: false,
    text: null as string | null,
    approvedAt: null as string | null,
  };
  await page.route('**/api/v1/business/current/assistant', async (route) => {
    await route.fulfill({ json: assistant });
  });
  await page.route(
    '**/api/v1/business/current/assistant/recovery-copy',
    async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as {
          expectedVersion: number;
          enabled: boolean;
          text: string;
          approvesExactWording: true;
        };
        if (body.expectedVersion !== recovery.version) {
          await route.fulfill({
            status: 409,
            json: {
              message: 'Recovery wording changed. Reload before approving.',
            },
          });
          return;
        }
        recovery = {
          configured: true,
          version: recovery.version + 1,
          enabled: body.enabled,
          text: body.text,
          approvedAt: '2026-11-26T09:00:00.000Z',
        };
      }
      await route.fulfill({ json: recovery });
    },
  );

  await page.goto('/?view=Settings');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Questions & replies/i }).click();

  await expect(page.getByText('Not yet approved')).toBeVisible();
  await page
    .getByLabel('Approved recovery wording')
    .fill('I have forwarded your question to the owner for a personal reply.');
  await page
    .getByRole('checkbox', {
      name: 'Enable approved recovery reply when AI cannot answer',
    })
    .check();
  await page.getByRole('button', { name: 'Approve recovery wording' }).click();
  await expect(
    page.getByText('Confirm you approve this exact wording before saving.'),
  ).toBeVisible();
  await page
    .getByRole('checkbox', {
      name: 'I approve this exact wording for automatic recovery',
    })
    .check();
  await page.getByRole('button', { name: 'Approve recovery wording' }).click();
  await expect(
    page.getByText('Approved recovery copy v1 enabled.'),
  ).toBeVisible();
  expect(recovery.version).toBe(1);
  expect(recovery.enabled).toBe(true);
});
