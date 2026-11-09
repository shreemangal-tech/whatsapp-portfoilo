import { expect, test } from '@playwright/test';
import type { PlatformClinic } from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

test('pending invitation, connection and messaging sections remain separated at every size', async ({
  page,
}, info) => {
  await installDeterministicApi(page, {
    persona: 'platform',
    platformManagement: true,
  });
  const clinic: PlatformClinic = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Spacing review clinic',
    slug: 'spacing-review',
    status: 'ACTIVE',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    ownerCount: 1,
    ownerEmail: 'owner@spacing.example.test',
    ownerStatus: 'PENDING_VERIFICATION',
    invitationStatus: 'FAILED',
    invitationLastAttemptAt: '2026-09-24T02:00:00.000Z',
    whatsappStatus: null,
  };
  await page.route('**/platform/clinics', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([clinic]),
    });
  });
  await page.route('**/whatsapp/signup-session', async (route) => {
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Meta Embedded Signup is not configured for this platform.',
      }),
    });
  });
  await page.goto('/?view=Clinics');
  await page.getByLabel('Email or login ID').fill('platform@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('button', { name: 'Retry invitation' }),
  ).toBeVisible();

  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const sections = [
      '.clinic-fact-grid',
      '.platform-invitation-actions',
      '.whatsapp-connect-panel',
      '.provider-message-setup',
    ];
    const boxes = await Promise.all(
      sections.map((selector) => page.locator(selector).boundingBox()),
    );
    for (let index = 1; index < boxes.length; index++) {
      const previous = boxes[index - 1];
      const current = boxes[index];
      expect(previous).not.toBeNull();
      expect(current).not.toBeNull();
      expect(
        current!.y - previous!.y - previous!.height,
        `${width}px: ${sections[index]} must not touch the preceding card`,
      ).toBeGreaterThanOrEqual(16);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole('button', { name: 'Edit email' }).click();
    await expect(page.getByLabel('Owner email', { exact: true })).toBeVisible();
    const expanded = await page
      .locator('.platform-invitation-actions')
      .boundingBox();
    const connection = await page
      .locator('.whatsapp-connect-panel')
      .boundingBox();
    expect(
      connection!.y - expanded!.y - expanded!.height,
    ).toBeGreaterThanOrEqual(16);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('.platform-invitation-actions').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`clinic-card-spacing-${width}.png`),
      fullPage: true,
    });
  }
});
