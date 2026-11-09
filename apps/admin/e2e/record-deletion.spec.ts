import { expect, test } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

const patientId = '99999999-9999-4999-8999-999999999999';
const clinicId = '11111111-1111-4111-8111-111111111111';

for (const width of [1440, 390]) {
  test(`patient delete and restore remain usable at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page, { patientDirectory: true });
    let deleted = false;
    await page.route('**/api/v1/record-deletion/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname.endsWith('/preview'))
        return route.fulfill({
          json: {
            id: patientId,
            resource: 'patients',
            name: 'Asha Mehta',
            archived: deleted,
            relatedRecords: {},
            blockers: deleted
              ? []
              : ['Delete reversibly before permanent deletion.'],
            permanentAllowed: deleted,
          },
        });
      if (req.method() === 'POST') {
        const operation = url.pathname.endsWith('/restore')
          ? 'restore'
          : 'archive';
        deleted = operation === 'archive';
        return route.fulfill({
          status: 201,
          json: { id: patientId, resource: 'patients', operation },
        });
      }
      return route.fulfill({
        json: deleted
          ? [{ id: patientId, name: 'Asha Mehta', archived: true }]
          : [],
      });
    });
    await page.goto('/');
    await page.getByLabel('Email or login ID').fill('owner@example.test');
    await page
      .getByLabel('Password', { exact: true })
      .fill('synthetic-browser-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await page.getByRole('button', { name: 'Patients', exact: true }).click();
    await page.getByRole('button', { name: 'Open Asha Mehta details' }).click();
    await page.getByRole('button', { name: 'Delete record' }).click();
    const confirm = page.getByRole('dialog', {
      name: 'Delete record',
      exact: true,
    });
    await expect(
      confirm.getByText('This is reversible.', { exact: false }),
    ).toBeVisible();
    await expect(confirm.getByLabel('Your current password')).toHaveCount(0);
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(confirm).toBeHidden();
    await page.getByRole('button', { name: 'Deleted records' }).click();
    const panel = page.getByRole('dialog', {
      name: 'Delete and restore records',
    });
    await panel.getByRole('button', { name: 'Restore', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Restore record', exact: true })
      .getByRole('button', { name: 'Restore', exact: true })
      .click();
    await expect(
      panel.getByText('Record restored.', { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Delete permanently' }),
    ).toHaveCount(0);
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width);
  });

  test(`platform permanent deletion requires password at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page, {
      persona: 'platform',
      platformManagement: true,
    });
    let removed = false;
    let submitted: unknown;
    await page.route('**/api/v1/platform/record-deletion/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname.endsWith('/preview'))
        return route.fulfill({
          json: {
            id: patientId,
            resource: 'patients',
            name: 'Archived patient',
            archived: true,
            relatedRecords: { messages: 2 },
            blockers: [],
            permanentAllowed: true,
          },
        });
      if (req.method() === 'POST') {
        submitted = req.postDataJSON();
        removed = true;
        return route.fulfill({
          status: 201,
          json: { id: patientId, resource: 'patients', operation: 'permanent' },
        });
      }
      return route.fulfill({
        json: url.pathname.endsWith('/clinics')
          ? url.searchParams.get('archived') === 'true'
            ? []
            : [{ id: clinicId, name: 'Review Clinic', archived: false }]
          : removed
            ? []
            : [{ id: patientId, name: 'Archived patient', archived: true }],
      });
    });
    await page.goto('/');
    await page.getByLabel('Email or login ID').fill('platform@example.test');
    await page
      .getByLabel('Password', { exact: true })
      .fill('synthetic-browser-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await page
      .getByRole('button', { name: 'Delete and restore records' })
      .click();
    const panel = page.getByRole('dialog', {
      name: 'Delete and restore records',
    });
    await panel.getByLabel('Record type').selectOption('patients');
    await panel
      .getByRole('combobox', { name: 'Clinic', exact: true })
      .selectOption(clinicId);
    await panel
      .getByRole('button', { name: 'Delete permanently', exact: true })
      .first()
      .click();
    const confirm = page.getByRole('dialog', {
      name: 'Permanently delete record',
    });
    const submit = confirm.getByRole('button', {
      name: 'Delete permanently',
      exact: true,
    });
    await expect(submit).toBeDisabled();
    await confirm.getByLabel('Your current password').fill('current-password');
    await confirm
      .getByLabel('Type DELETE PERMANENTLY')
      .fill('DELETE PERMANENTLY');
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(
      panel.getByText('Record permanently deleted.', { exact: true }),
    ).toBeVisible();
    expect(submitted).toEqual({
      password: 'current-password',
      confirmation: 'DELETE PERMANENTLY',
    });
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width);
  });
}
