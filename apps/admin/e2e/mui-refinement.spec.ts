import { expect, test, type Page } from '@playwright/test';

import { installDeterministicApi } from './fixtures/mock-api';

async function openWorkspace(page: Page, view: string): Promise<void> {
  await installDeterministicApi(page, {
    catalogManagement: true,
    patientDirectory: true,
    settingsManagement: true,
    ...(view === 'Appointments' ? { bookingMode: 'TIME_SLOT' as const } : {}),
    appointmentWorkbench: true,
  });
  await page.goto(`/?view=${encodeURIComponent(view)}`);
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('heading', { name: view, exact: true }),
  ).toBeVisible();
}

test('tablet appointment date, view and refresh controls never overlap', async ({
  page,
}) => {
  await openWorkspace(page, 'Appointments');
  for (const width of [768, 820, 900, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const selectors = [
      '.date-navigator',
      '.view-segmented',
      '.appointments-refresh',
    ];
    const boxes = await Promise.all(
      selectors.map((selector) => page.locator(selector).boundingBox()),
    );
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      expect(a).not.toBeNull();
      if (!a) continue;
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        expect(b).not.toBeNull();
        if (!b) continue;
        const intersectionWidth =
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const intersectionHeight =
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(
          intersectionWidth <= 1 || intersectionHeight <= 1,
          `${width}px: ${selectors[i]} overlaps ${selectors[j]}`,
        ).toBe(true);
      }
    }
  }
});

test('tablet service actions fit inside their table cells', async ({
  page,
}) => {
  await openWorkspace(page, 'Services');
  for (const width of [641, 768, 900, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const action = page.getByRole('button', {
      name: 'Manage General consultation',
    });
    await expect(action).toBeVisible();
    expect(
      await action.evaluate((element) => {
        const cell = element.closest('td');
        if (!cell) return false;
        const buttonBox = element.getBoundingClientRect();
        const cellBox = cell.getBoundingClientRect();
        return (
          buttonBox.left >= cellBox.left && buttonBox.right <= cellBox.right
        );
      }),
      `${width}px: service action clips outside its cell`,
    ).toBe(true);
  }
});

test('tablet patient cards keep patient details reachable without cramped table columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await openWorkspace(page, 'Patients');
  await expect(page.locator('.patients-table-shell')).toBeHidden();
  const card = page
    .locator('.patients-mobile-cards')
    .getByRole('button', { name: /Asha Mehta/ });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(
    page
      .getByRole('dialog')
      .getByText('+919876543210', { exact: true })
      .first(),
  ).toBeVisible();
});

test('doctor checkbox and schedule radio stay beside their descriptions and remain operable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await openWorkspace(page, 'Doctors');
  await page
    .locator('.page-heading')
    .getByRole('button', { name: 'Add doctor', exact: true })
    .click();
  const choices = page.locator(
    '.doctor-without-service-v2, .doctor-hours-choice-v2 > label',
  );
  await expect(choices).toHaveCount(3);
  for (const choice of await choices.all()) {
    const geometry = await choice.evaluate((element) => {
      const control = element.querySelector('.clinic-choice-control');
      const copy = Array.from(element.children).find(
        (child) => !child.classList.contains('clinic-choice-control'),
      );
      if (!control || !copy)
        throw new Error('Choice needs a control and description');
      const a = control.getBoundingClientRect();
      const b = copy.getBoundingClientRect();
      return {
        width: a.width,
        gap: b.left - a.right,
        topDifference: Math.abs(b.top - a.top),
        display: getComputedStyle(element).display,
      };
    });
    expect(geometry.width).toBeLessThanOrEqual(24);
    expect(geometry.gap, JSON.stringify(geometry)).toBeGreaterThanOrEqual(0);
    expect(geometry.gap).toBeLessThanOrEqual(16);
    expect(geometry.topDifference).toBeLessThanOrEqual(8);
  }
  const withoutService = page.getByRole('checkbox', {
    name: /Add doctor without a service/,
  });
  await withoutService.check();
  await expect(withoutService).toBeChecked();
  const customHours = page.getByRole('radio', { name: /Custom hours/ });
  await customHours.check();
  await expect(customHours).toBeChecked();
});

test('phone sign-in action is visible without scrolling through the brand story', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Sign in securely' });
  const box = await signIn.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.y !== undefined && box.y + box.height <= 900).toBe(true);
  expect(
    await signIn.evaluate((element) =>
      Number(getComputedStyle(element).fontWeight),
    ),
  ).toBeGreaterThanOrEqual(600);
});
