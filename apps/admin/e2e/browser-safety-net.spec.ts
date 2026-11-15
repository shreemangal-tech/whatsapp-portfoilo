import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

import {
  installDeterministicApi,
  type FixturePersona,
} from './fixtures/mock-api';

const testPassword = 'synthetic-browser-password';

async function signIn(page: Page, persona: FixturePersona): Promise<void> {
  const identifier =
    persona === 'doctor' ? 'doctor-browser-fixture' : `${persona}@example.test`;
  await page.getByLabel('Email or login ID').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(testPassword);
  await page.getByRole('button', { name: 'Sign in securely' }).click();
}

async function expectNoUnexpectedSeriousAxeViolations(
  page: Page,
): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(({ impact }) =>
    ['critical', 'serious'].includes(impact ?? ''),
  );
  expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
}

async function attachScreenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  const body = await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    animations: 'disabled',
    fullPage: (await page.getByRole('dialog').count()) === 0,
    style: 'nextjs-portal { visibility: hidden !important; }',
  });
  expect(body.byteLength).toBeGreaterThan(10_000);
  await testInfo.attach(name, { body, contentType: 'image/png' });
}

async function openBooking(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Appointments', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Appointments', exact: true }),
  ).toBeVisible();
  await page
    .locator('.page-heading')
    .getByRole('button', { name: 'Book appointment', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Book appointment' }),
  ).toBeVisible();
}

async function chooseExistingPatient(page: Page): Promise<void> {
  const patientSearch = page.getByRole('combobox', { name: 'Search patient' });
  await patientSearch.fill('Asha');
  await expect(page.getByRole('option', { name: /Asha Mehta/ })).toBeVisible();
  await patientSearch.press('ArrowDown');
  await patientSearch.press('Enter');
  await expect(page.getByText('+919876543210')).toBeVisible();
}

async function reachAvailability(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog
    .getByLabel('Service')
    .selectOption({ label: 'General consultation · 30 min' });
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByLabel('Doctor')).toHaveValue(/.+/);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByText('Checking availability…')).toBeHidden();
}

test('AUTH-01 signs in and preserves URL navigation with deterministic clinic data', async ({
  page,
}, testInfo) => {
  const fixture = await installDeterministicApi(page);
  await page.goto('/');
  await signIn(page, 'owner');

  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }),
  ).toBeVisible();
  const clinicPicker = page.locator('label.clinic-picker select');
  await expect(clinicPicker).toHaveValue(
    '11111111-1111-4111-8111-111111111111',
  );
  await expect(page.getByText('Owner Browser Fixture')).toBeVisible();

  await page.getByRole('button', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/view=Patients/);
  await expect(
    page.getByRole('heading', { name: 'Patients', exact: true }),
  ).toBeVisible();

  await page.goBack();
  await expect(
    page.getByRole('button', { name: 'Dashboard', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(page).toHaveURL(/view=Patients/);

  await clinicPicker.selectOption('22222222-2222-4222-8222-222222222222');
  await expect(clinicPicker).toHaveValue(
    '22222222-2222-4222-8222-222222222222',
  );
  await expect
    .poll(() => fixture.clinicContextRequests.at(-1))
    .toBe('22222222-2222-4222-8222-222222222222');

  await attachScreenshot(page, testInfo, 'owner-patients-desktop');
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P02 renders the isolated design-system preview accessibly at desktop and phone widths', async ({
  page,
}, testInfo) => {
  await page.goto('/design-system-preview');
  await expect(
    page.getByRole('heading', { name: 'Clinic reception design system' }),
  ).toBeVisible();

  const tokens = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    return {
      page: body.backgroundColor,
      primary: root.getPropertyValue('--color-primary').trim(),
      text: root.getPropertyValue('--color-text').trim(),
    };
  });
  expect(tokens).toEqual({
    page: 'rgb(246, 248, 250)',
    primary: '#0f766e',
    text: '#172532',
  });

  await expectNoUnexpectedSeriousAxeViolations(page);
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCSS(
    'min-height',
    '44px',
  );

  const overviewTab = page.getByRole('tab', { name: 'Overview' });
  await overviewTab.focus();
  await overviewTab.press('End');
  await expect(page.getByRole('tab', { name: 'Settings' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page.getByText('Configuration controls appear here.'),
  ).toBeVisible();
  await attachScreenshot(page, testInfo, 'design-system-desktop');

  await page.setViewportSize({ height: 812, width: 375 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'design-system-phone');
});

test('P03 preserves an authorized deep link and renders the tablet navigation rail', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 1024, width: 900 });
  await installDeterministicApi(page);
  await page.goto('/?view=Patients');
  await signIn(page, 'owner');

  await expect(page).toHaveURL(/view=Patients/);
  await expect(
    page.getByRole('heading', { name: 'Patients', exact: true }),
  ).toBeVisible();
  const sidebar = page.locator('.desktop-sidebar');
  await expect(sidebar).toBeVisible();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(80);
  await expect(
    page.getByRole('navigation', { name: 'Mobile navigation' }),
  ).toBeHidden();
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'owner-patients-tablet-rail');
});

test('P03 provides four primary owner destinations plus an accessible More menu on phone', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 812, width: 375 });
  await installDeterministicApi(page);
  await page.goto('/');
  await signIn(page, 'owner');

  const mobileNavigation = page.getByRole('navigation', {
    name: 'Mobile navigation',
  });
  await expect(mobileNavigation).toBeVisible();
  await expect(
    mobileNavigation.getByRole('button', { name: 'Dashboard' }),
  ).toBeVisible();
  await expect(
    mobileNavigation.getByRole('button', { name: 'Appointments' }),
  ).toBeVisible();
  await expect(
    mobileNavigation.getByRole('button', { name: 'Inbox' }),
  ).toBeVisible();
  await expect(
    mobileNavigation.getByRole('button', { name: 'Patients' }),
  ).toBeVisible();

  await mobileNavigation.getByRole('button', { name: 'More' }).click();
  const morePanel = page.locator('#mobile-more-navigation');
  await expect(
    morePanel.getByRole('button', { name: 'Doctors' }),
  ).toBeVisible();
  await expect(
    morePanel.getByRole('button', { name: 'Services' }),
  ).toBeVisible();
  await expect(
    morePanel.getByRole('button', { name: 'Settings' }),
  ).toBeVisible();
  await expect(
    morePanel.getByRole('button', { name: 'Doctors' }),
  ).toBeFocused();
  await morePanel.getByRole('button', { name: 'Doctors' }).press('Escape');
  await expect(morePanel).toBeHidden();
  await expect(
    mobileNavigation.getByRole('button', { name: 'More' }),
  ).toBeFocused();
  await mobileNavigation.getByRole('button', { name: 'More' }).click();
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'owner-mobile-more-navigation');

  await morePanel.getByRole('button', { name: 'Services' }).click();
  await expect(page).toHaveURL(/view=Services/);
  await expect(
    page.getByRole('heading', { name: 'Services', exact: true }),
  ).toBeVisible();
});

test('P03 guards browser Back when a workspace has unsaved changes', async ({
  page,
}) => {
  await installDeterministicApi(page);
  await page.goto('/');
  await signIn(page, 'owner');
  await page.getByRole('button', { name: 'Services', exact: true }).click();
  await expect(page).toHaveURL(/view=Services/);
  await page.getByRole('button', { name: 'Add service', exact: true }).click();
  await page.getByLabel('Service name').fill('Unsaved browser fixture');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      }),
    )
    .toBe(true);

  await page.goBack();
  const guard = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(guard).toBeVisible();
  await expect(page).toHaveURL(/view=Services/);
  await guard.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByLabel('Service name')).toHaveValue(
    'Unsaved browser fixture',
  );

  await page.goBack();
  await expect(guard).toBeVisible();
  const discardButton = guard.getByRole('button', {
    name: 'Discard changes',
    exact: true,
  });
  await expect(discardButton).toBeEnabled();
  // WebKit keeps the dialog in motion while the preceding history traversal
  // settles, so bypass Playwright's geometry-stability gate after visibility
  // and enabled-state checks have confirmed the real user action is available.
  await discardButton.click({ force: true });
  await expect(page).toHaveURL(/view=Dashboard/);
  await expect(
    page.getByRole('button', { name: 'Dashboard', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
});

test('P04 books a fixed-time appointment with keyboard patient selection and a pending-safe review', async ({
  page,
}, testInfo) => {
  test.slow();
  let releaseBookingResponse: () => void = () => undefined;
  const bookingResponseGate = new Promise<void>((resolve) => {
    releaseBookingResponse = resolve;
  });
  const fixture = await installDeterministicApi(page, {
    bookingResponseGate,
    bookingMode: 'TIME_SLOT',
  });
  await page.goto('/');
  await signIn(page, 'owner');
  await openBooking(page);
  await chooseExistingPatient(page);
  await reachAvailability(page);

  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await dialog.getByRole('button', { name: /12:00.*12:30/ }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(
    dialog.getByText('General consultation · Dr. Mira Shah'),
  ).toBeVisible();
  await expect(dialog.getByText(/24 Sept 2026.*12:00/)).toBeVisible();
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'booking-time-slot-review-desktop');

  const create = dialog.getByRole('button', { name: 'Create appointment' });
  await create.click();
  try {
    await expect(
      dialog.getByRole('button', { name: 'Booking…' }),
    ).toBeDisabled();
  } finally {
    releaseBookingResponse();
  }
  await expect(page.getByRole('dialog', { name: 'Asha Mehta' })).toBeVisible();
  expect(
    fixture.mutationRequests.find(
      ({ method, path }) => method === 'POST' && path === '/appointments',
    ),
  ).toMatchObject({
    body: {
      doctorId: '66666666-6666-4666-8666-666666666666',
      patientId: '99999999-9999-4999-8999-999999999999',
      serviceId: '88888888-8888-4888-8888-888888888888',
      startAt: '2026-09-24T06:30:00.000Z',
    },
  });
});

test('P04 books a token-queue session for a newly created patient on a phone viewport', async ({
  page,
}, testInfo) => {
  test.slow();
  await page.setViewportSize({ height: 812, width: 375 });
  const fixture = await installDeterministicApi(page, {
    bookingMode: 'TOKEN_QUEUE',
  });
  await page.goto('/');
  await signIn(page, 'owner');
  await page
    .getByRole('navigation', { name: 'Mobile navigation' })
    .getByRole('button', { name: 'Appointments', exact: true })
    .click();
  await page
    .locator('.page-heading')
    .getByRole('button', { name: 'Book appointment', exact: true })
    .click();

  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await dialog.getByRole('button', { name: 'Create new patient' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Neel Kapoor');
  await dialog.getByLabel('Mobile / WhatsApp number').fill('+919812345678');
  await dialog.getByLabel('Email (optional)').fill('neel@example.test');
  await dialog.getByRole('button', { name: 'Create & use patient' }).click();
  await expect(dialog.getByText('Neel Kapoor')).toBeVisible();
  await reachAvailability(page);
  await expect(dialog.getByText('Date & session')).toBeVisible();
  await dialog.getByRole('button', { name: /11:00.*1:00/ }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(
    dialog.locator('.booking-review-card').getByText(/11:00.*1:00/),
  ).toBeVisible();
  await expect(
    dialog.locator('.booking-review-card').getByText(/Token-queue session/),
  ).toBeVisible();
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'booking-token-queue-review-phone');
  await dialog.getByRole('button', { name: 'Create appointment' }).click();
  await expect(page.getByRole('dialog', { name: 'Neel Kapoor' })).toBeVisible();

  expect(
    fixture.mutationRequests.find(
      ({ method, path }) =>
        method === 'POST' && path === '/token-queue/bookings',
    ),
  ).toMatchObject({
    body: {
      patientId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      queueSessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      serviceId: '88888888-8888-4888-8888-888888888888',
    },
  });
});

test('P04 keeps the booking review open when fresh overlap validation rejects a stale slot', async ({
  page,
}) => {
  await installDeterministicApi(page, {
    bookingConflict: true,
    bookingMode: 'TIME_SLOT',
  });
  await page.goto('/');
  await signIn(page, 'owner');
  await openBooking(page);
  await chooseExistingPatient(page);
  await reachAvailability(page);

  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await dialog.getByRole('button', { name: /12:00.*12:30/ }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('button', { name: 'Create appointment' }).click();
  await expect(
    dialog.getByText(
      'That time was just booked. Choose another available time.',
    ),
  ).toBeVisible();
  await expect(dialog.getByText('Review appointment')).toBeVisible();
});

test('P04 fails closed on empty availability and confirms discarding dirty booking state', async ({
  page,
}) => {
  await installDeterministicApi(page, {
    availabilityEmpty: true,
    bookingMode: 'TIME_SLOT',
  });
  await page.goto('/');
  await signIn(page, 'owner');
  await openBooking(page);
  await chooseExistingPatient(page);
  await reachAvailability(page);

  const dialog = page.getByRole('dialog', { name: 'Book appointment' });
  await expect(dialog.getByText('No availability on this date.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
  await page.keyboard.press('Escape');
  const guard = page.getByRole('dialog', { name: 'Discard this booking?' });
  await expect(guard).toBeVisible();
  await guard.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: 'Discard this booking?' })
    .getByRole('button', { name: 'Discard booking' })
    .click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .locator('.page-heading')
      .getByRole('button', { name: 'Book appointment', exact: true }),
  ).toBeFocused();
});

test('P05 keeps workbench dates, filters, status actions, and finalized details mode-correct', async ({
  page,
}, testInfo) => {
  test.slow();
  const fixture = await installDeterministicApi(page, {
    appointmentWorkbench: true,
    bookingMode: 'TIME_SLOT',
  });
  await page.goto('/');
  await signIn(page, 'owner');
  await page.getByRole('button', { name: 'Appointments', exact: true }).click();
  await expect(page.getByText('5 shown')).toBeVisible();
  for (const label of [
    'Held',
    'Confirmed',
    'Completed',
    'Cancelled',
    'No-show',
  ]) {
    await expect(
      page.locator('.status-badge').filter({ hasText: label }).first(),
    ).toBeVisible();
  }

  await page.getByRole('button', { name: 'Upcoming' }).click();
  const heldRow = page.getByRole('row', { name: /Hana Rao/ });
  await heldRow.focus();
  await heldRow.press('Enter');
  const detail = page.getByRole('dialog', { name: 'Hana Rao' });
  await expect(detail.getByText('Held', { exact: true })).toBeVisible();
  await expect(
    detail.getByRole('button', { name: 'Confirm appointment' }),
  ).toBeVisible();
  await detail.getByRole('button', { name: 'More' }).click();
  const menu = detail.getByRole('menu', { name: 'Appointment actions' });
  await expect(
    menu.getByRole('menuitem', { name: 'Reschedule' }),
  ).toBeVisible();
  await expect(
    menu.getByRole('menuitem', { name: 'Cancel appointment' }),
  ).toBeVisible();
  await menu.press('Escape');
  await expect(detail.getByRole('button', { name: 'More' })).toBeFocused();
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'appointment-held-detail-desktop');

  await detail.getByRole('button', { name: 'Confirm appointment' }).click();
  const confirm = page.getByRole('dialog', { name: 'Confirm appointment' });
  await confirm.getByRole('button', { name: 'Confirm appointment' }).click();
  await expect(detail.getByText('Confirmed', { exact: true })).toBeVisible();
  await expect(
    detail.getByRole('button', { name: 'Mark complete' }),
  ).toBeVisible();
  expect(
    fixture.mutationRequests.some(
      ({ method, path }) =>
        method === 'POST' &&
        path === '/appointments/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/confirm',
    ),
  ).toBe(true);
  await detail
    .getByRole('button', { name: 'Close appointment details' })
    .click();

  await page.getByLabel('Status').selectOption('CANCELLED');
  await expect(page.getByRole('row', { name: /Charu Nair/ })).toBeVisible();
  await page.setViewportSize({ height: 812, width: 375 });
  await page.getByRole('row', { name: /Charu Nair/ }).click();
  const cancelled = page.getByRole('dialog', { name: 'Charu Nair' });
  await expect(cancelled.getByText('Cancelled appointment')).toBeVisible();
  await expect(
    cancelled.getByText('Patient requested cancellation'),
  ).toBeVisible();
  await expect(cancelled.getByRole('button', { name: 'More' })).toHaveCount(0);
  await expectNoUnexpectedSeriousAxeViolations(page);
  await attachScreenshot(page, testInfo, 'appointment-cancelled-detail-phone');
  await cancelled
    .getByRole('button', { name: 'Close appointment details' })
    .click();

  await page.getByRole('button', { name: 'Week' }).click();
  await expect(
    page.getByRole('button', { name: 'Previous week' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByLabel('Appointment date')).toHaveValue('2026-10-01');
});

test('AUTH-02 keeps invalid login and password recovery private and recoverable', async ({
  page,
}) => {
  await installDeterministicApi(page, { failLogin: true });
  await page.goto('/');
  await signIn(page, 'owner');

  await expect(
    page.getByRole('alert').filter({
      hasText: 'The email or password is incorrect.',
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Main navigation' }),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Owner email address').fill('owner@example.test');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/If that account exists/i)).toBeVisible();
});

test('NAV-04 keeps Doctor and Receptionist navigation role-appropriate', async ({
  browser,
}) => {
  for (const [persona, allowed, forbidden] of [
    ['doctor', 'My work', 'Settings'],
    ['receptionist', 'Appointments', 'Settings'],
  ] as const) {
    const page = await browser.newPage();
    await installDeterministicApi(page, { persona });
    await page.goto('/');
    await signIn(page, persona);
    await expect(page.getByRole('button', { name: allowed })).toBeVisible();
    await expect(page.getByRole('button', { name: forbidden })).toHaveCount(0);
    await page.close();
  }
});

test('NAV-04 keeps Platform Owner navigation outside clinic membership context', async ({
  page,
}) => {
  await installDeterministicApi(page, { persona: 'platform' });
  await page.goto('/');
  await signIn(page, 'platform');

  await expect(page.getByRole('button', { name: 'Clinics' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plans' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Billing' })).toBeVisible();
  await expect(page.locator('label.clinic-picker select')).toHaveCount(0);
});

test('SYSTEM-01 keeps signed-out and authenticated shells usable at 375px', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 812, width: 375 });
  await installDeterministicApi(page);
  await page.goto('/');
  await expectNoUnexpectedSeriousAxeViolations(page);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);

  await signIn(page, 'owner');
  await expect(
    page.getByRole('navigation', { name: 'Mobile navigation' }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(375);
  await attachScreenshot(page, testInfo, 'owner-dashboard-phone');
});

test('PORTAL-01 fails closed for an invalid patient link', async ({ page }) => {
  await page.setViewportSize({ height: 812, width: 375 });
  await page.route('**/api/v1/portal/**', (route) =>
    route.fulfill({
      json: { message: 'This appointment link is unavailable.' },
      status: 404,
    }),
  );
  await page.goto('/a?token=synthetic-invalid-browser-token');
  await expect(
    page.getByRole('heading', { name: 'This appointment link is unavailable' }),
  ).toBeVisible();
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P09 uses phone patient cards, server search, details, and an Inbox deep link', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 812, width: 375 });
  await installDeterministicApi(page, { patientDirectory: true });
  await page.goto('/');
  await signIn(page, 'owner');
  await page.getByRole('button', { name: 'Patients', exact: true }).click();

  const card = page.getByRole('button', {
    name: 'Open Asha Mehta details from patient card',
  });
  await expect(card).toBeVisible();
  await expect(page.locator('.patients-table-shell')).toBeHidden();
  await attachScreenshot(page, testInfo, 'patients-directory-phone');

  await page
    .getByPlaceholder('Search name, WhatsApp number, or email')
    .fill('Asha');
  await expect(card).toBeVisible();
  await card.click();
  const dialog = page.getByRole('dialog', { name: 'Asha Mehta' });
  await expect(dialog).toBeVisible();
  await attachScreenshot(page, testInfo, 'patient-details-phone');
  await dialog
    .getByRole('button', { name: 'Open WhatsApp conversation' })
    .click();
  await expect(page).toHaveURL(/view=Inbox/);
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P10 exposes explicit Doctor tabs and working-hours layout', async ({
  page,
}, testInfo) => {
  await installDeterministicApi(page, { catalogManagement: true });
  await page.goto('/');
  await signIn(page, 'owner');
  await page.getByRole('button', { name: 'Doctors', exact: true }).click();
  await expect(page.getByText('Dr. Mira Shah')).toBeVisible();
  await page.getByRole('button', { name: 'Manage doctor' }).click();

  const drawer = page.getByRole('dialog', { name: 'Dr. Mira Shah' });
  const tabs = drawer.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  const overview = drawer.getByRole('tab', { name: 'Overview' });
  await overview.focus();
  await overview.press('ArrowRight');
  await expect(
    drawer.getByRole('tab', { name: 'Working hours' }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(drawer.getByRole('tabpanel')).toHaveAttribute(
    'aria-labelledby',
    /working-hours/,
  );
  await attachScreenshot(page, testInfo, 'doctor-working-hours-desktop');
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P10 keeps My Work role-scoped at tablet width', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 900, width: 768 });
  await installDeterministicApi(page, {
    catalogManagement: true,
    persona: 'doctor',
  });
  await page.goto('/');
  await signIn(page, 'doctor');
  await expect(
    page.getByRole('heading', { name: 'Welcome, Dr. Mira Shah' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'My Day' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Doctors' })).toHaveCount(0);
  await attachScreenshot(page, testInfo, 'doctor-my-work-tablet');
});

test('P11 edits a Service on phone with accessible tabs and cards', async ({
  page,
}, testInfo) => {
  const fixture = await installDeterministicApi(page, {
    catalogManagement: true,
  });
  await page.setViewportSize({ height: 812, width: 375 });
  await page.goto('/');
  await signIn(page, 'owner');
  const mobileNavigation = page.getByRole('navigation', {
    name: 'Mobile navigation',
  });
  await mobileNavigation.getByRole('button', { name: 'More' }).click();
  await page
    .locator('#mobile-more-navigation')
    .getByRole('button', { name: 'Services' })
    .click();

  await expect(
    page.getByRole('button', { name: 'Manage General consultation' }),
  ).toBeVisible();
  await attachScreenshot(page, testInfo, 'services-directory-phone');
  await page
    .getByRole('button', { name: 'Manage General consultation' })
    .click();
  const drawer = page.getByRole('dialog', { name: 'General consultation' });
  const details = drawer.getByRole('tab', { name: 'Details' });
  await details.focus();
  await details.press('ArrowRight');
  await expect(drawer.getByRole('tab', { name: /Doctors/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await drawer.getByRole('tab', { name: /Details/ }).click();
  await drawer.getByLabel('Service name').fill('Extended consultation');
  await drawer.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  await expect
    .poll(() =>
      fixture.mutationRequests.some(
        ({ method, path }) =>
          method === 'PATCH' &&
          path === '/services/88888888-8888-4888-8888-888888888888',
      ),
    )
    .toBe(true);
  await attachScreenshot(page, testInfo, 'service-edit-phone');
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P12 uses a permission-filtered Settings picker and truthful WhatsApp state on phone', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 812, width: 375 });
  await installDeterministicApi(page, { settingsManagement: true });
  await page.goto('/');
  await signIn(page, 'owner');
  const mobileNavigation = page.getByRole('navigation', {
    name: 'Mobile navigation',
  });
  await mobileNavigation.getByRole('button', { name: 'More' }).click();
  await page
    .locator('#mobile-more-navigation')
    .getByRole('button', { name: 'Settings' })
    .click();

  const picker = page.getByRole('combobox', { name: 'Settings section' });
  await expect(picker).toBeVisible();
  await picker.selectOption('whatsapp');
  await expect(page.getByRole('heading', { name: 'WhatsApp' })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByText('+91 90000 00000')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('synthetic-waba-id');
  await attachScreenshot(page, testInfo, 'settings-whatsapp-phone');
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P13 keeps Platform clinics searchable, responsive, and explicitly confirmed', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 900, width: 768 });
  await installDeterministicApi(page, {
    persona: 'platform',
    platformManagement: true,
  });
  await page.goto('/');
  await signIn(page, 'platform');

  await expect(
    page.getByRole('heading', { name: 'Clinics', exact: true }),
  ).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search clinics' }).fill('north');
  await expect(
    page.getByRole('heading', { name: /North Star Clinic With/ }),
  ).toBeVisible();
  await page
    .getByText('Clinic actions · account access', { exact: true })
    .click();
  await page.getByRole('button', { name: 'Suspend clinic' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Suspend this clinic?' }),
  ).toBeVisible();
  await attachScreenshot(page, testInfo, 'platform-clinics-tablet');
  await expectNoUnexpectedSeriousAxeViolations(page);
});

test('P14 presents token status and allowed patient actions at 320px', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ height: 720, width: 320 });
  await page.route('**/api/v1/patient-portal/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/exchange') || path.endsWith('/appointment')) {
      return route.fulfill({
        contentType: 'application/json',
        json: {
          appointment: {
            bookingMode: 'TOKEN_QUEUE',
            bookingReference: 'QUEUE-12',
            clinic: {
              address: '18 Wellness Avenue, Pune',
              latitude: null,
              longitude: null,
              name: 'Redesign Clinic One',
              phone: '+919000000000',
            },
            doctor: {
              name: 'Dr. Mira Shah',
              specialization: 'General Medicine',
            },
            localDate: '2026-09-24',
            patient: { displayName: 'Asha M.', maskedWhatsapp: '••••••3210' },
            service: {
              currency: 'INR',
              feeMinor: 75000,
              name: 'General consultation',
            },
            status: 'CONFIRMED',
            timeSlot: null,
            token: {
              currentTokenNumber: 7,
              patientsAhead: 4,
              queueStatus: 'OPEN',
              yourTokenNumber: 12,
            },
            tokenSession: { endLocalTime: '13:00', startLocalTime: '09:00' },
          },
          capabilities: {
            canCancel: true,
            canReschedule: true,
            requiresStepUp: true,
          },
          lastUpdatedAt: '2026-09-24T04:30:00.000Z',
        },
        status: 200,
      });
    }
    return route.fulfill({
      contentType: 'application/json',
      json: { message: 'Unexpected patient portal request.' },
      status: 404,
    });
  });
  await page.goto('/a#p=synthetic-browser-portal-token');

  await expect(page.getByText('Your token')).toBeVisible();
  await expect(page.getByText('12', { exact: true })).toBeVisible();
  await expect(page.getByText('Patients ahead')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log out' })).toHaveCSS(
    'white-space',
    'nowrap',
  );
  await expect(page.getByRole('button', { name: 'Reschedule' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Cancel appointment' }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
  await attachScreenshot(page, testInfo, 'patient-portal-token-phone');
  await expectNoUnexpectedSeriousAxeViolations(page);
});
