import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BusinessBookingPolicy } from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio availability settings',
);

for (const width of [1440, 320]) {
  test(`owner configures availability and meetings cleanly at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page, { settingsManagement: true });

    const businessId = '3986ac96-2da2-4b5b-b060-a32e0fd16d38';
    let policy: BusinessBookingPolicy = {
      businessId,
      mode: 'OWNER_APPROVAL',
      timezone: 'Asia/Kolkata',
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      minimumNoticeMinutes: 60,
      maximumAdvanceDays: 60,
      meetingTypes: [],
      weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        windows: [],
        breaks: [],
      })),
      closedDates: [],
      updatedAt: '2026-11-10T00:00:00.000Z',
    };
    let savedPayload: unknown;

    await page.route(
      '**/api/v1/business/current/booking-policy',
      async (route) => {
        if (route.request().method() === 'PUT') {
          savedPayload = route.request().postDataJSON();
          policy = {
            ...policy,
            ...(savedPayload as Partial<BusinessBookingPolicy>),
            updatedAt: '2026-11-12T00:00:00.000Z',
          };
        }
        await route.fulfill({ json: policy });
      },
    );

    await page.goto('/?view=Settings');
    await page
      .getByLabel(/Email address|Email or login ID/)
      .fill('owner@example.test');
    await page.locator('input[type=password]').fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();

    const openAvailability = async () => {
      await expect(
        page.getByRole('heading', { name: 'Settings', exact: true }),
      ).toBeVisible();
      const sectionPicker = page.getByRole('combobox', {
        name: 'Settings section',
      });
      if (await sectionPicker.isVisible()) {
        await sectionPicker.selectOption('booking');
      } else {
        await page
          .getByRole('button', { name: /Availability & meetings/i })
          .click();
      }
    };

    await openAvailability();
    const editor = page.getByRole('region', {
      name: 'Availability and meetings',
      exact: true,
    });
    await expect(editor).toBeVisible();
    await expect(editor.getByText('Setup needed')).toBeVisible();

    await editor
      .getByRole('button', { name: /Quick setup \(30-min \+ Mon–Fri 9–5\)/ })
      .click();
    await expect(editor.getByText('Ready for WhatsApp bookings')).toBeVisible();
    await expect(
      editor.getByText('What customers see on WhatsApp'),
    ).toBeVisible();

    await editor.getByText(/Timing & notice rules/).click();
    await editor.getByRole('button', { name: '1 day' }).click();
    await editor.getByRole('button', { name: '30 days' }).click();

    await editor.getByRole('button', { name: 'Save availability' }).click();
    await expect(editor.getByRole('status')).toContainText('Changes saved');
    expect(savedPayload).toMatchObject({
      minimumNoticeMinutes: 1440,
      maximumAdvanceDays: 30,
      mode: 'OWNER_APPROVAL',
    });

    await page.reload();
    await openAvailability();
    await expect(editor.getByText('Ready for WhatsApp bookings')).toBeVisible();

    expect(
      await editor.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);

    const axe = await new AxeBuilder({ page })
      .include('[aria-labelledby="portfolio-booking-title"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      axe.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map((n) => n.target),
      })),
    ).toEqual([]);
  });
}
