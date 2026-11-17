import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type {
  BookingPreview,
  BusinessAssistantConfig,
} from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio workspace',
);

for (const width of [1440, 375]) {
  test(`owner can preview and publish a 26th answer at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page, { settingsManagement: true });

    let assistant: BusinessAssistantConfig = {
      businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
      updatedAt: '2026-11-10T00:00:00.000Z',
      aiAvailable: true,
      aiEnabled: false,
      welcomeText: 'Welcome. How can we help?',
      fallbackText: 'The owner can follow up.',
      items: Array.from({ length: 25 }, (_, index) => ({
        id: `3986ac96-2da2-4b5b-b060-${String(index).padStart(12, '0')}`,
        question: `Product question ${String(index + 1)}`,
        answer: 'A published answer.',
        keywords: [],
        enabled: true,
        showInMenu: false,
      })),
    };
    await page.route('**/api/v1/business/current/assistant', async (route) => {
      if (route.request().method() === 'PUT') {
        const update = route.request().postDataJSON() as Pick<
          BusinessAssistantConfig,
          | 'items'
          | 'aiEnabled'
          | 'responseTargetMinutes'
          | 'handoffEmailEnabled'
        >;
        assistant = { ...assistant, ...update };
      }
      await route.fulfill({ json: assistant });
    });
    await page.route(
      '**/api/v1/business/current/assistant/preview',
      async (route) => {
        const request = route.request().postDataJSON() as {
          question: string;
          booking?: BookingPreview;
          includeSampleMeeting?: boolean;
        };
        const meetingTypeId = 'd5f266a0-9fcc-4cf6-9e08-5123764682ee';
        const selection = {
          meetingTypeId,
          date: '2026-12-01',
          slot: '2026-12-01T10:00:00.000Z',
        };
        const sampleMeeting = {
          meetingTypeId,
          startsAt: selection.slot,
          endsAt: '2026-12-01T10:30:00.000Z',
          status: 'CONFIRMED' as const,
        };
        if (
          request.question === 'MY BOOKINGS' &&
          request.includeSampleMeeting
        ) {
          await route.fulfill({
            json: {
              source: 'BUILT_IN',
              reply: 'Your upcoming meetings',
              scenario: 'CUSTOMER_WITH_SAMPLE_BOOKING',
              booking: { stage: 'BOOKINGS', sampleMeeting },
            },
          });
          return;
        }
        if (request.question === 'BOOK' || request.booking) {
          const stage = request.booking?.stage;
          const scenarios: Partial<
            Record<
              BookingPreview['stage'],
              {
                question: string;
                reply: string;
                booking?: BookingPreview;
                bookingCompleted?: boolean;
              }
            >
          > = {
            TYPE: {
              question: '1',
              reply: 'You selected Consultation. Send a date.',
              booking: { stage: 'DATE', meetingTypeId },
            },
            DATE: {
              question: selection.date,
              reply: 'Available times',
              booking: {
                stage: 'SLOT',
                meetingTypeId,
                preference: { date: '2026-12-01' },
                slotChoices: ['2026-12-01T10:00:00.000Z'],
                page: 0,
              },
            },
            SLOT: {
              question: '1',
              reply: 'Selected 3:30 PM. Please reply with your name.',
              booking: { stage: 'NAME', ...selection },
            },
            NAME: {
              question: 'Sample Name',
              reply: 'What email address should the owner use?',
              booking: { stage: 'MEETING_EMAIL', ...selection },
            },
            MEETING_EMAIL: {
              question: 'sample@example.test',
              reply: 'What would you like to discuss?',
              booking: { stage: 'MEETING_PURPOSE', ...selection },
            },
            MEETING_PURPOSE: {
              question: 'Discuss a new project',
              reply: 'Your meeting is confirmed.',
              bookingCompleted: true,
            },
            BOOKINGS: {
              question: '1',
              reply:
                'Reply CANCEL to cancel, CHANGE to choose another time, or MENU.',
              booking: { stage: 'BOOKING_ACTION', sampleMeeting },
            },
            BOOKING_ACTION: {
              question: 'CANCEL',
              reply: 'Reply YES to cancel or MENU to keep it.',
              booking: { stage: 'CANCEL_CONFIRM', sampleMeeting },
            },
            CANCEL_CONFIRM: {
              question: 'YES',
              reply: 'Your meeting was cancelled.',
              bookingCompleted: true,
            },
          };
          const scenario = stage
            ? scenarios[stage]
            : {
                question: 'BOOK',
                reply: 'Choose a meeting type',
                booking: { stage: 'TYPE', typeChoices: [meetingTypeId] },
              };
          if (!scenario) throw new Error('Missing booking preview fixture');
          const { question, ...result } = scenario;
          expect(request.question).toBe(question);
          await route.fulfill({
            json: {
              source: 'BUILT_IN',
              ...result,
            },
          });
          return;
        }
        if (request.question === 'INQUIRY') {
          await route.fulfill({
            json: {
              source: 'BUILT_IN',
              intent: 'INQUIRY',
              reply: 'What is your name?',
              inquiryStage: 'INQUIRY_NAME',
            },
          });
          return;
        }
        if (request.question === 'Sample Name') {
          expect(request).toMatchObject({ inquiryStage: 'INQUIRY_NAME' });
          await route.fulfill({
            json: {
              source: 'BUILT_IN',
              reply: 'What is your inquiry about?',
              inquiryStage: 'INQUIRY_TOPIC',
            },
          });
          return;
        }
        if (request.question === 'MY BOOKINGS') {
          await route.fulfill({
            json: {
              source: 'BUILT_IN',
              intent: 'MY_BOOKINGS',
              handoff: false,
              scenario: 'CUSTOMER_WITHOUT_BOOKINGS',
              reply:
                'You have no upcoming meetings here. Reply MENU for other options.',
            },
          });
          return;
        }
        expect(request).toMatchObject({ question: '5' });
        await route.fulfill({
          json: {
            source: 'SAVED_ANSWER',
            reply: 'We open on weekdays.',
            intent: 'CUSTOM',
            handoff: false,
            evidence: [
              {
                question: 'When are you open?',
                answer: 'We open on weekdays.',
              },
            ],
          },
        });
      },
    );

    await page.goto('/?view=Settings');
    await page
      .getByLabel(/Email address|Email or login ID/)
      .fill('owner@example.test');
    await page.locator('input[type=password]').fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    if (width === 375) {
      await page
        .getByRole('combobox', { name: 'Settings section' })
        .selectOption('assistant');
    } else {
      await page.getByRole('button', { name: /Questions & replies/i }).click();
    }

    await expect(
      page.getByRole('heading', { name: /Customer questions.*25\/100/ }),
    ).toBeVisible();
    const firstQuestion = page.getByText('Product question 1', { exact: true });
    await expect(firstQuestion).toBeVisible();
    const firstEditor = firstQuestion.locator('xpath=ancestor::details');
    await expect(firstEditor.getByRole('textbox').first()).not.toBeVisible();
    await firstQuestion.click();
    await expect(firstEditor.getByRole('textbox').first()).toBeVisible();
    await firstQuestion.click();

    await page.getByRole('button', { name: 'Add question' }).click();
    await expect(
      page.getByLabel('Customer question / menu title').last(),
    ).toBeFocused();
    await page
      .getByLabel('Customer question / menu title')
      .last()
      .fill('When are you open?');
    await page
      .getByLabel('Alternative phrases (comma separated)')
      .last()
      .fill('opening hours');
    await page
      .getByLabel('Reply (required)')
      .last()
      .fill('We open on weekdays.');

    await page.getByLabel('Show in menu').last().check();
    await page.getByRole('link', { name: 'Jump to reply tester' }).click();
    await page.getByLabel('Customer question', { exact: true }).fill('5');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(page.getByText('Matched a saved answer')).toBeVisible();
    await expect(page.getByText('Evidence used')).toBeVisible();
    await page
      .getByLabel('Customer question', { exact: true })
      .fill('MY BOOKINGS');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(
      page.getByText('Simulated customer with no upcoming meetings'),
    ).toBeVisible();
    await expect(
      page.getByText('You have no upcoming meetings here.', { exact: false }),
    ).toBeVisible();
    await page.getByLabel('Customer question', { exact: true }).fill('INQUIRY');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(page.getByText('What is your name?')).toBeVisible();
    const followUp = page.getByLabel('Customer reply', { exact: true });
    await expect(followUp).toHaveValue('');
    await followUp.fill('Sample Name');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(page.getByText('What is your inquiry about?')).toBeVisible();
    await page.getByRole('button', { name: 'Restart preview' }).click();
    await expect(
      page.getByLabel('Customer question', { exact: true }),
    ).toHaveValue('');
    await page.getByLabel('Customer question', { exact: true }).fill('BOOK');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(page.getByText('Choose a meeting type')).toBeVisible();
    for (const question of [
      '1',
      '2026-12-01',
      '1',
      'Sample Name',
      'sample@example.test',
      'Discuss a new project',
    ]) {
      await followUp.fill(question);
      await page.getByRole('button', { name: 'Test reply' }).click();
      await expect(page.getByRole('button', { name: 'Checking…' })).toHaveCount(
        0,
      );
    }
    await expect(
      page.getByText('Simulated outcome. No real booking changed.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Restart preview' }).click();
    await page
      .getByRole('checkbox', { name: 'Use a sample meeting for MY BOOKINGS' })
      .check();
    await page
      .getByLabel('Customer question', { exact: true })
      .fill('MY BOOKINGS');
    await page.getByRole('button', { name: 'Test reply' }).click();
    await expect(
      page.getByText('Simulated customer with a sample meeting'),
    ).toBeVisible();
    for (const question of ['1', 'CANCEL', 'YES']) {
      await followUp.fill(question);
      await page.getByRole('button', { name: 'Test reply' }).click();
      await expect(page.getByRole('button', { name: 'Checking…' })).toHaveCount(
        0,
      );
    }
    await expect(page.getByText('Your meeting was cancelled.')).toBeVisible();
    await expect(
      page.getByText('Simulated outcome. No real booking changed.'),
    ).toBeVisible();
    await page.getByRole('checkbox', { name: 'Enable AI replies' }).check();
    await page
      .getByText('Welcome, fallback and response target', { exact: true })
      .click();
    await page.getByLabel('Owner response target (minutes)').fill('30');
    await page
      .getByRole('checkbox', {
        name: 'Email me when a conversation needs my reply',
      })
      .check();
    await page.getByRole('button', { name: 'Publish answers' }).click();
    await expect.poll(() => assistant.items.length).toBe(26);
    await expect.poll(() => assistant.aiEnabled).toBe(true);
    await expect.poll(() => assistant.responseTargetMinutes).toBe(30);
    await expect.poll(() => assistant.handoffEmailEnabled).toBe(true);
    await expect(
      page.getByRole('heading', { name: /Customer questions.*26\/100/ }),
    ).toBeVisible();
    await expect(
      page.getByText('Answers published.', { exact: true }),
    ).toBeVisible();
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-label="Questions & replies"]')
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(
      accessibility.violations.map(({ id, nodes }) => ({
        id,
        elements: nodes.map(({ target }) => target),
      })),
    ).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}
