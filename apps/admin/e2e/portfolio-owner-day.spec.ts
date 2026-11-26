import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { PortfolioTask } from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio dashboard',
);

test('owner plans their day and confirms a WhatsApp appointment', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicApi(page);
  const tasks: PortfolioTask[] = [];
  const meeting = {
    id: randomUUID(),
    customerName: 'Sample customer',
    customerEmail: 'customer@example.test',
    purpose: 'Discuss the project scope',
    startsAt: '2026-09-25T06:00:00.000Z',
    endsAt: '2026-09-25T06:30:00.000Z',
    status: 'PENDING',
  };
  let confirmed = false;
  await page.route('**/business/current/booking-policy', async (route) => {
    await route.fulfill({
      json: {
        businessId: randomUUID(),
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
        updatedAt: '2026-09-24T00:00:00.000Z',
      },
    });
  });
  await page.route('**/business/current/summary', async (route) => {
    await route.fulfill({
      json: {
        todayMeetings: 0,
        pendingMeetings: confirmed ? 0 : 1,
        newInquiries: 0,
      },
    });
  });
  await page.route('**/business/current/inquiries?*', async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route('**/business/current/meetings?*', async (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    await route.fulfill({
      json:
        (status === 'CONFIRMED') === confirmed ? [{ ...meeting, status }] : [],
    });
  });
  await page.route('**/business/current/meetings/*/decision', async (route) => {
    expect(route.request().method()).toBe('PATCH');
    expect(route.request().postDataJSON()).toEqual({ status: 'CONFIRMED' });
    confirmed = true;
    await route.fulfill({
      json: {
        ...meeting,
        status: 'CONFIRMED',
        customerNotification: { state: 'MANUAL_REQUIRED' },
      },
    });
  });
  await page.route(
    /\/business\/current\/tasks(?:\/[^/?]+)?(?:\?.*)?$/,
    async (route) => {
      const url = new URL(route.request().url());
      const method = route.request().method();
      if (method === 'GET') {
        await route.fulfill({
          json: tasks.filter(({ day }) => day === url.searchParams.get('day')),
        });
        return;
      }
      if (method === 'POST') {
        const input = route.request().postDataJSON() as {
          day: string;
          notes: string;
          organizeWithAi: boolean;
        };
        expect(url.pathname).toMatch(/\/tasks\/plan$/);
        expect(input.notes).toBe(
          '10:30 Prepare the proposal\nReview the calendar',
        );
        expect(input.organizeWithAi).toBe(true);
        const saved = [
          {
            id: randomUUID(),
            day: input.day,
            localTime: '10:30',
            title: 'Prepare the proposal',
            completed: false,
          },
          {
            id: randomUUID(),
            day: input.day,
            localTime: null,
            title: 'Review the calendar',
            completed: false,
          },
        ];
        tasks.push(...saved);
        await route.fulfill({
          status: 201,
          json: { tasks: saved, usedAi: true },
        });
        return;
      }
      const index = tasks.findIndex(({ id }) =>
        url.pathname.endsWith('/' + id),
      );
      const task = tasks[index];
      if (!task) throw new Error('Expected a test task');
      if (method === 'DELETE') {
        tasks.splice(index, 1);
        await route.fulfill({ json: { deleted: true } });
        return;
      }
      const patch = route.request().postDataJSON() as Partial<
        Omit<PortfolioTask, 'id' | 'day'>
      >;
      Object.assign(task, patch);
      await route.fulfill({ json: task });
    },
  );

  await page.goto('/?view=Dashboard');
  await page
    .getByLabel('Email address', { exact: true })
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();

  const planner = page.getByRole('region', { name: 'My day' });
  await expect(planner.getByLabel('Task date')).toHaveValue('2026-09-24');
  await planner
    .getByLabel('Day plan', { exact: true })
    .fill('10:30 Prepare the proposal\nReview the calendar');
  await planner.getByRole('button', { name: 'Save plan' }).click();
  await expect(
    planner.getByRole('checkbox', { name: /Review the calendar/ }),
  ).toBeVisible();
  await planner.getByRole('checkbox', { name: /Prepare the proposal/ }).click();
  await expect(
    planner.getByRole('checkbox', { name: /Prepare the proposal/ }),
  ).toBeChecked();
  await planner
    .getByRole('button', { name: 'Edit Prepare the proposal' })
    .click();
  await planner.getByLabel('Task', { exact: true }).fill('Send the proposal');
  await planner.getByRole('button', { name: 'Save task' }).click();
  await expect(
    planner.getByRole('checkbox', { name: /Send the proposal/ }),
  ).toBeChecked();
  await planner.getByLabel('Task date').fill('2026-09-25');
  await expect(planner.getByText('No tasks for this day.')).toBeVisible();
  await planner.getByLabel('Task date').fill('2026-09-24');
  await planner
    .getByRole('button', { name: 'Remove Send the proposal' })
    .click();
  await planner
    .getByRole('button', { name: 'Remove Review the calendar' })
    .click();
  await expect(planner.getByText('No tasks for this day.')).toBeVisible();

  const requests = page.getByRole('table', {
    name: 'Meeting requests awaiting owner approval',
  });
  await expect(requests.getByText(meeting.purpose)).toBeVisible();
  await expect(requests.getByText(meeting.customerEmail)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  const accessibility = await new AxeBuilder({ page })
    .include('.portfolio-day-tasks')
    .include('table[aria-label="Meeting requests awaiting owner approval"]')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(
    accessibility.violations.map(({ id, nodes }) => ({
      id,
      elements: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    })),
  ).toEqual([]);
  await requests
    .getByRole('button', { name: 'Confirm meeting for Sample customer' })
    .click();
  await expect(
    page.getByText(
      'Meeting confirmed. Customer notification was not delivered automatically. Follow up with the customer.',
    ),
  ).toBeVisible();
  const upcoming = page.getByRole('region', { name: 'Upcoming meetings' });
  await expect(
    upcoming.getByRole('link', { name: meeting.customerEmail }),
  ).toHaveAttribute('href', `mailto:${meeting.customerEmail}`);
  await expect(requests).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test('interactive portfolio dashboard passes accessibility and interactive flows across desktop and mobile', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDeterministicApi(page, { settingsManagement: true });
  const inquiryId = randomUUID();
  const meetingId = randomUUID();
  let noteText = 'Initial note';

  await page.route('**/business/current/summary', async (route) => {
    await route.fulfill({
      json: { todayMeetings: 2, pendingMeetings: 1, newInquiries: 3 },
    });
  });
  await page.route('**/business/current/assistant', async (route) => {
    await route.fulfill({
      json: {
        businessId: '11111111-1111-4111-8111-111111111111',
        aiEnabled: true,
        welcomeText: 'Welcome to our business!',
        fallbackText: 'We will get back to you soon.',
        items: [
          {
            id: randomUUID(),
            question: 'Pricing',
            answer: 'Starts at ₹15000.',
            keywords: ['price'],
            enabled: true,
            showInMenu: true,
          },
        ],
        businessInstructions: '',
        updatedAt: '2026-09-24T00:00:00.000Z',
      },
    });
  });
  await page.route('**/business/current/booking-policy', async (route) => {
    await route.fulfill({
      json: {
        businessId: randomUUID(),
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 60,
        maximumAdvanceDays: 60,
        meetingTypes: [
          {
            id: randomUUID(),
            name: 'Discovery Call',
            durationMinutes: 30,
            active: true,
          },
        ],
        weeklyHours: [
          {
            weekday: 1,
            windows: [{ startMinute: 540, endMinute: 1020 }],
            breaks: [],
          },
          ...Array.from({ length: 6 }, (_, idx) => ({
            weekday: idx === 0 ? 0 : idx + 1,
            windows: [],
            breaks: [],
          })),
        ],
        closedDates: [],
        updatedAt: '2026-09-24T00:00:00.000Z',
      },
    });
  });
  await page.route('**/business/current/meetings?*', async (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    await route.fulfill({
      json:
        status === 'CONFIRMED'
          ? [
              {
                id: meetingId,
                customerName: 'Aarav Mehta',
                customerEmail: 'aarav@example.test',
                purpose: 'Marketplace consultation',
                startsAt: '2026-09-25T06:00:00.000Z',
                endsAt: '2026-09-25T06:30:00.000Z',
                status: 'CONFIRMED',
              },
            ]
          : [],
    });
  });
  await page.route('**/business/current/inquiries?*', async (route) => {
    const group = new URL(route.request().url()).searchParams.get('group');
    await route.fulfill({
      json:
        group === 'CLOSED'
          ? []
          : [
              {
                id: inquiryId,
                customerName: 'Vijay Sales',
                customerPhone: '+919876543210',
                subject: 'Looking for marketplace website',
                status: 'NEW',
                lastMessageAt: '2026-09-24T12:00:00.000Z',
                updatedAt: '2026-09-24T12:00:00.000Z',
              },
            ],
    });
  });
  await page.route(
    new RegExp(`/business/current/inquiries/${inquiryId}$`),
    async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { notes?: string };
        if (typeof body.notes === 'string') noteText = body.notes;
      }
      await route.fulfill({
        json: {
          id: inquiryId,
          customerName: 'Vijay Sales',
          customerPhone: '+919876543210',
          subject: 'Looking for marketplace website',
          status: 'NEW',
          lastMessageAt: '2026-09-24T12:00:00.000Z',
          updatedAt: '2026-09-24T12:00:00.000Z',
          notes: noteText,
          conversationId: null,
          events: [
            {
              id: randomUUID(),
              content:
                'My business name is Vijay sales and I want a marketplace site.',
              receivedAt: '2026-09-24T12:00:00.000Z',
            },
          ],
        },
      });
    },
  );
  await page.route('**/business/current/tasks?*', async (route) => {
    await route.fulfill({ json: [] });
  });

  await page.goto('/?view=Dashboard');
  await page
    .getByLabel('Email address', { exact: true })
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();

  await expect(page.getByText('Live workload distribution')).toBeVisible();
  await expect(
    page.getByText('6 active items · 1 answer active'),
  ).toBeVisible();
  await expect(page.getByText('3 of 3 core channels verified')).toBeVisible();
  await expect(page.getByText('WhatsApp live')).toBeVisible();

  await page
    .getByRole('button', { name: 'View inquiry from Vijay Sales' })
    .click();
  const drawer = page.getByRole('region', { name: 'Inquiry details' });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel(/Private note/).fill('Follow up with proposal');
  await expect(drawer.getByText('Unsaved')).toBeVisible();
  await drawer.getByRole('button', { name: 'Save note' }).click();
  await expect(drawer.getByText('Private note saved.')).toBeVisible();

  await page.getByRole('button', { name: 'Refresh dashboard' }).click();
  await expect(page.getByText(/Updated /)).toBeVisible();

  const fullScreenShot = await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('portfolio-dashboard-desktop.png'),
  });
  await testInfo.attach('portfolio-dashboard-desktop', {
    body: fullScreenShot,
    contentType: 'image/png',
  });

  const desktopAxe = await new AxeBuilder({ page })
    .include('.portfolio-dashboard')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(
    desktopAxe.violations.map(({ id, nodes }) => ({
      id,
      elements: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    })),
  ).toEqual([]);

  await page.setViewportSize({ width: 320, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);

  const mobileAxe = await new AxeBuilder({ page })
    .include('.portfolio-dashboard')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(
    mobileAxe.violations.map(({ id, nodes }) => ({
      id,
      elements: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    })),
  ).toEqual([]);
});
