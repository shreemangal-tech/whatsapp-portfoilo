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
