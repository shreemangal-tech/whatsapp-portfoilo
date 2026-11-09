import { expect, test } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

test('PERM-01 appointments remain readable when a legacy plan excludes doctors', async ({
  page,
}) => {
  await installDeterministicApi(page, {
    appointmentWorkbench: true,
    planFeatures: ['appointments', 'patients', 'services'],
  });
  const doctorRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/doctors'))
      doctorRequests.push(request.url());
  });
  await page.goto('/');
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page
    .getByLabel('Password', { exact: true })
    .fill('synthetic-browser-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('heading', { name: 'Appointments', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Doctor filters are unavailable', { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Appointments could not be loaded' }),
  ).toBeHidden();
  await expect(
    page
      .locator('.page-heading')
      .getByRole('button', { name: 'Book appointment' }),
  ).toBeDisabled();
  expect(doctorRequests).toEqual([]);
});

test('PERM-02 read-only staff cannot book, change appointments, or add patients', async ({
  page,
}) => {
  const fixture = await installDeterministicApi(page, {
    persona: 'receptionist',
    appointmentWorkbench: true,
    patientDirectory: true,
    permissions: [
      'CLINIC_READ',
      'APPOINTMENT_READ',
      'DOCTOR_READ',
      'PATIENT_READ',
    ],
  });
  await page.goto('/');
  await page.getByLabel('Email or login ID').fill('receptionist@example.test');
  await page
    .getByLabel('Password', { exact: true })
    .fill('synthetic-browser-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByRole('heading', { name: 'Appointments', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .locator('.page-heading')
      .getByRole('button', { name: 'Book appointment' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Book with/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Patients', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Add patient', exact: true }).first(),
  ).toBeDisabled();
  expect(
    fixture.mutationRequests.filter(({ path }) => !path.startsWith('/auth/')),
  ).toEqual([]);
});
