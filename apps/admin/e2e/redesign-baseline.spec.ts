import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

const fixturePassword = process.env.BASELINE_FIXTURE_PASSWORD;
const ownerEmail = 'redesign-owner@example.test';
const platformEmail = 'redesign-platform@example.test';
const doctorLoginId = 'redesign-doctor';
const repositoryRoot = path.resolve(process.cwd(), '../..');
const evidenceRoot = path.join(repositoryRoot, 'docs/redesign/baseline/before');

async function signIn(page: Page, identifier: string): Promise<void> {
  if (fixturePassword === undefined) {
    throw new Error(
      'BASELINE_FIXTURE_PASSWORD is required for baseline capture.',
    );
  }
  await page.goto('/');
  await page.getByLabel('Email or login ID').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(fixturePassword);
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }),
  ).toBeVisible();
}

async function capture(page: Page, name: string): Promise<void> {
  await page.screenshot({
    animations: 'disabled',
    fullPage: true,
    path: path.join(evidenceRoot, name),
  });
}

async function captureView(
  page: Page,
  label: string,
  fileName: string,
): Promise<void> {
  await page
    .getByRole('button', { name: label, exact: true })
    .click({ force: true });
  await page.getByText('Loading clinic access…').waitFor({ state: 'hidden' });
  await page.waitForTimeout(750);
  await capture(page, fileName);
}

test.describe('redesign baseline evidence', () => {
  test.skip(
    fixturePassword === undefined,
    'Requires the local synthetic baseline fixture.',
  );

  test('captures signed-out, clinic-owner, platform-owner and doctor surfaces', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const desktop = await browser.newPage({
      viewport: { height: 900, width: 1440 },
    });
    await desktop.goto('/');
    await expect(
      desktop.getByRole('heading', { name: 'Sign in to your clinic' }),
    ).toBeVisible();
    await capture(desktop, 'A01-auth-desktop-1440x900.png');

    const phone = await browser.newPage({
      viewport: { height: 812, width: 375 },
    });
    await phone.goto('/');
    await expect(
      phone.getByRole('heading', { name: 'Sign in to your clinic' }),
    ).toBeVisible();
    await capture(phone, 'A01-auth-phone-375x812.png');
    await phone.close();

    await signIn(desktop, ownerEmail);
    for (const [label, id] of [
      ['Dashboard', 'D01-dashboard'],
      ['Appointments', 'P01-appointments'],
      ['Inbox', 'I01-inbox'],
      ['Patients', 'U01-patients'],
      ['Doctors', 'R01-doctors'],
      ['Services', 'S01-services'],
      ['Settings', 'T01-settings'],
    ] as const) {
      await captureView(desktop, label, `${id}-desktop-1440x900.png`);
    }

    await desktop.setViewportSize({ height: 812, width: 375 });
    for (const [label, id] of [
      ['Dashboard', 'D01-dashboard'],
      ['Appointments', 'P01-appointments'],
      ['Inbox', 'I01-inbox'],
      ['Patients', 'U01-patients'],
      ['Doctors', 'R01-doctors'],
      ['Services', 'S01-services'],
      ['Settings', 'T01-settings'],
    ] as const) {
      await captureView(desktop, label, `${id}-phone-375x812.png`);
    }
    await desktop.setViewportSize({ height: 900, width: 1440 });
    await desktop.getByRole('button', { name: /Sign out/i }).click();

    await signIn(desktop, platformEmail);
    for (const [label, id] of [
      ['Clinics', 'O01-platform-clinics'],
      ['Plans', 'O02-platform-plans'],
      ['Billing', 'O03-platform-billing'],
    ] as const) {
      await captureView(desktop, label, `${id}-desktop-1440x900.png`);
    }

    await desktop.setViewportSize({ height: 812, width: 375 });
    for (const [label, id] of [
      ['Clinics', 'O01-platform-clinics'],
      ['Plans', 'O02-platform-plans'],
      ['Billing', 'O03-platform-billing'],
    ] as const) {
      await captureView(desktop, label, `${id}-phone-375x812.png`);
    }
    await desktop.setViewportSize({ height: 900, width: 1440 });
    await desktop.getByRole('button', { name: /Sign out/i }).click();

    await signIn(desktop, doctorLoginId);
    await desktop
      .getByText('Loading clinic access…')
      .waitFor({ state: 'hidden' });
    await desktop.waitForTimeout(750);
    await capture(desktop, 'R06-doctor-my-work-desktop-1440x900.png');
    await desktop.setViewportSize({ height: 812, width: 375 });
    await capture(desktop, 'R06-doctor-my-work-phone-375x812.png');
    await desktop.close();

    const portal = await browser.newPage({
      viewport: { height: 900, width: 1440 },
    });
    await portal.goto('/a?token=synthetic-invalid-baseline-token');
    await expect(
      portal.getByRole('heading', {
        name: 'This appointment link is unavailable',
      }),
    ).toBeVisible();
    await capture(portal, 'V01-patient-portal-invalid-desktop-1440x900.png');
    await portal.setViewportSize({ height: 812, width: 375 });
    await capture(portal, 'V01-patient-portal-invalid-phone-375x812.png');
    await portal.close();
  });
});
