import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio UI verification requires portfolio workspace mode',
);

async function signInPortfolio(page: Page, path = '/?view=Dashboard') {
  await page.goto(path);
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: horizontal overflow ${String(overflow.scrollWidth)} > ${String(overflow.innerWidth)}`,
  ).toBeLessThanOrEqual(overflow.innerWidth);
}

test('inbox preserves generous message reading space across desktop and mobile viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDeterministicApi(page, { inboxManagement: true });
  await page.route('**/business/current/summary', async (route) => {
    await route.fulfill({
      json: { todayMeetings: 1, pendingMeetings: 1, newInquiries: 0 },
    });
  });
  await page.route(
    '**/conversations/*/response-obligations?*',
    async (route) => {
      await route.fulfill({
        json: [
          {
            id: '12345678-1234-4234-8234-123456789abc',
            sourceTurnId: '23456789-1234-4234-8234-123456789abc',
            sourceSpanId: 'fixture-span',
            sourceMessageId: 'f3333333-3333-4333-8333-333333333333',
            startUtf16: 0,
            endUtf16: 55,
            kind: 'CUSTOMER_REQUEST',
            state: 'DELIVERY_FAILED_NEEDS_RECOVERY',
            createdAt: '2026-09-24T04:00:00.000Z',
            updatedAt: '2026-09-24T04:05:00.000Z',
          },
        ],
      });
    },
  );
  await page.route('**/conversations/*/messages?*', async (route) => {
    const conversationId = new URL(route.request().url()).pathname
      .split('/')
      .at(-2);
    await route.fulfill({
      json: [
        {
          id: 'f3333333-3333-4333-8333-333333333333',
          conversationId,
          createdAt: '2026-09-24T04:00:00.000Z',
          direction: 'INBOUND',
          senderType: 'PATIENT',
          messageType: 'TEXT',
          status: 'RECEIVED',
          textBody:
            'Hi there! Can we confirm availability for a consultation on Friday afternoon and review the scope?',
          structuredPayload: null,
          failureCode: null,
          failureMessage: null,
          providerMessageId: 'wamid.in-1',
          sentByUser: null,
        },
        {
          id: 'f4444444-4444-4444-8444-444444444444',
          conversationId,
          createdAt: '2026-09-24T04:02:00.000Z',
          direction: 'OUTBOUND',
          senderType: 'BOT',
          messageType: 'TEXT',
          status: 'DELIVERED',
          textBody:
            'Thanks for reaching out! Friday afternoon options are open—would you like 2:00 PM or 4:00 PM?',
          structuredPayload: null,
          failureCode: null,
          failureMessage: null,
          providerMessageId: 'wamid.bot-1',
          sentByUser: null,
        },
        {
          id: 'f5555555-5555-4555-8555-555555555555',
          conversationId,
          createdAt: '2026-09-24T04:04:00.000Z',
          direction: 'OUTBOUND',
          senderType: 'USER',
          messageType: 'TEXT',
          status: 'READ',
          textBody:
            'Hi Asha, 2:00 PM works great on my calendar. Sent over the consultation summary now.',
          structuredPayload: null,
          failureCode: null,
          failureMessage: null,
          providerMessageId: 'wamid.owner-1',
          sentByUser: {
            id: '55555555-5555-4555-8555-555555555555',
            name: 'Owner',
          },
        },
      ],
    });
  });

  await signInPortfolio(page, '/?view=Inbox');
  await page.getByRole('button', { name: /Asha Mehta/ }).click();

  const messageArea = page.locator('.inbox-v2-message-area');
  await expect(messageArea).toBeVisible();
  const desktopBox = await messageArea.boundingBox();
  expect(desktopBox).not.toBeNull();
  expect(desktopBox?.height ?? 0).toBeGreaterThanOrEqual(320);

  await assertNoHorizontalOverflow(page, 'Inbox desktop 1440');
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('inbox-desktop-1440.png'),
  });

  // Compact laptop 1280x720
  await page.setViewportSize({ width: 1280, height: 720 });
  const laptopBox = await messageArea.boundingBox();
  expect(laptopBox?.height ?? 0).toBeGreaterThanOrEqual(220);
  await assertNoHorizontalOverflow(page, 'Inbox laptop 1280x720');

  // Mobile 390x844 collapsed & expanded Request tracking
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileCollapsedBox = await messageArea.boundingBox();
  expect(mobileCollapsedBox?.height ?? 0).toBeGreaterThanOrEqual(280);
  await page.screenshot({
    path: test.info().outputPath('inbox-mobile-390.png'),
  });

  const trackingPanel = page.getByLabel('Customer request tracking');
  await trackingPanel.locator('summary').click();
  await expect(
    trackingPanel.getByText('Reply failed; needs attention', { exact: true }),
  ).toBeVisible();
  const mobileExpandedBox = await messageArea.boundingBox();
  expect(mobileExpandedBox?.height ?? 0).toBeGreaterThanOrEqual(110);
  await assertNoHorizontalOverflow(page, 'Inbox mobile tracking expanded');
  await page.screenshot({
    path: test.info().outputPath('inbox-mobile-tracking-open.png'),
  });

  // Close tracking and test short mobile viewport 390x520
  await trackingPanel.locator('summary').click();
  await page.setViewportSize({ width: 390, height: 520 });
  const shortBox = await messageArea.boundingBox();
  expect(shortBox?.height ?? 0).toBeGreaterThanOrEqual(84);
  const sendButton = page.getByRole('button', { name: 'Send', exact: true });
  const sendBox = await sendButton.boundingBox();
  expect(sendBox).not.toBeNull();
  expect(sendBox?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((sendBox?.y ?? 999) + (sendBox?.height ?? 0)).toBeLessThanOrEqual(520);
});

test('side UI, leads, calendar, settings, and sign-in are cohesive and accessible across viewports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installDeterministicApi(page, {
    inboxManagement: true,
    settingsManagement: true,
  });

  await page.route('**/api/v1/business/current/assistant', async (route) => {
    await route.fulfill({
      json: {
        businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
        aiAvailable: true,
        aiEnabled: false,
        welcomeText: 'Welcome to our design studio.',
        fallbackText: 'The owner will follow up with you shortly.',
        items: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            question: 'What are your pricing tiers?',
            answer: 'Projects start at INR 50,000 for landing pages.',
            keywords: [],
            enabled: true,
            showInMenu: false,
          },
        ],
        updatedAt: '2026-11-15T00:00:00.000Z',
      },
    });
  });

  await page.route('**/business/current/booking-policy', async (route) => {
    await route.fulfill({
      json: {
        businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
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
      },
    });
  });

  const date = '2026-09-24T04:00:00.000Z';
  const leadId1 = '11111111-2222-4333-8444-555555555555';
  const leadId2 = '66666666-7777-4888-8999-000000000000';
  const leads = [
    {
      id: leadId1,
      customerName: 'Ananya Rao',
      customerPhone: '+919000001234',
      subject: 'Brand refresh consultation',
      status: 'NEW',
      notes: 'Requested proposal before Friday.',
      updatedAt: date,
      lastMessageAt: date,
      followUpAt: null,
      aiPurpose: 'Brand & landing page redesign',
      aiSummary: 'Wants full visual overhaul and booking flow integration.',
      aiNextAction: 'Send case studies and propose Thursday 3 PM slot.',
      aiUrgency: 'MEDIUM',
      aiConfidence: 0.91,
      aiAnalyzedAt: date,
      sourceKind: 'AI',
      events: [
        {
          id: 'e1111111-1111-4111-8111-111111111111',
          kind: 'SUMMARY_CREATED',
          content: 'AI extracted project goal from WhatsApp message.',
          receivedAt: date,
        },
      ],
      evidence: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          text: 'Looking to refresh our entire site and add WhatsApp booking.',
          receivedAt: date,
        },
      ],
      conversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    },
    {
      id: leadId2,
      customerName: 'Vikram Sethi',
      customerPhone: '+919000005678',
      subject: 'Retainer inquiry',
      status: 'FOLLOW_UP',
      notes: '',
      updatedAt: date,
      lastMessageAt: date,
      followUpAt: '2026-09-26T10:00:00.000Z',
      aiPurpose: 'Monthly product design retainer',
      aiSummary: 'Seeking ongoing design support for B2B dashboard.',
      aiNextAction: 'Follow up with monthly cadence tiers.',
      aiUrgency: 'HIGH',
      aiConfidence: 0.87,
      aiAnalyzedAt: date,
      sourceKind: 'AI',
      events: [],
      evidence: [],
      conversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    },
  ];
  await page.route('**/business/current/summary', (route) =>
    route.fulfill({
      json: { todayMeetings: 1, pendingMeetings: 1, newInquiries: 0 },
    }),
  );
  await page.route('**/business/current/inquiries/stats', (route) =>
    route.fulfill({
      json: { active: 2, new: 1, followUp: 1, won: 0, lost: 0, due: 1 },
    }),
  );
  await page.route('**/business/current/inquiries?*', (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    const filtered =
      status === 'NEW'
        ? leads.filter((l) => l.status === 'NEW')
        : status === 'FOLLOW_UP'
          ? leads.filter((l) => l.status === 'FOLLOW_UP')
          : leads;
    return route.fulfill({ json: filtered });
  });
  await page.route(
    /\/business\/current\/inquiries\/[0-9a-f-]+$/,
    async (route) => {
      const lead = leads.find((item) =>
        route.request().url().endsWith(item.id),
      );
      await route.fulfill({ json: lead ?? leads[0] });
    },
  );
  await page.route('**/business/current/meetings?*', async (route) => {
    const url = new URL(route.request().url());
    const upcoming = url.searchParams.get('upcoming');
    const status = url.searchParams.get('status');
    const pendingMeeting = {
      id: randomUUID(),
      customerName: 'Ananya Rao',
      customerEmail: 'ananya@studio.test',
      purpose: 'Project scope review',
      meetingTypeId: randomUUID(),
      startsAt: '2026-09-25T09:00:00.000Z',
      endsAt: '2026-09-25T09:30:00.000Z',
      status: 'PENDING',
      notices: [
        {
          kind: 'DAY_BEFORE',
          status: 'PENDING',
          lastError: null,
          scheduledFor: '2026-09-24T09:00:00.000Z',
        },
      ],
    };
    const confirmedMeeting = {
      id: randomUUID(),
      customerName: 'Vikram Sethi',
      customerEmail: 'vikram@retainer.test',
      purpose: 'Design retainer kickoff',
      meetingTypeId: randomUUID(),
      startsAt: '2026-09-26T11:00:00.000Z',
      endsAt: '2026-09-26T11:45:00.000Z',
      status: 'CONFIRMED',
      notices: [
        {
          kind: 'STATUS_UPDATE',
          status: 'SENT',
          lastError: null,
          scheduledFor: '2026-09-25T11:00:00.000Z',
        },
      ],
    };
    if (upcoming === 'true') {
      await route.fulfill({ json: [pendingMeeting, confirmedMeeting] });
      return;
    }
    if (upcoming === 'false') {
      await route.fulfill({ json: [] });
      return;
    }
    await route.fulfill({
      json:
        status === 'PENDING'
          ? [pendingMeeting]
          : status === 'CONFIRMED'
            ? [confirmedMeeting]
            : [],
    });
  });

  // Sign-in screenshot & accessibility before authenticating
  await page.goto('/?view=Leads');
  await expect(
    page.getByRole('button', { name: 'Sign in securely' }),
  ).toBeVisible();
  const signInAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(signInAxe.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('sign-in-1440.png'),
  });

  await signInPortfolio(page, '/?view=Leads');
  await expect(
    page.getByRole('heading', { name: 'Leads', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Ananya Rao/ }).click();
  await expect(page.getByText('AI confidence: 91%')).toBeVisible();

  // Interactive KPI card filters
  const newLeadMetric = page
    .getByLabel('Lead summary')
    .getByRole('button', { name: /New leads/i });
  await newLeadMetric.click();
  await expect(newLeadMetric).toHaveAttribute('aria-pressed', 'true');
  const activeLeadMetric = page
    .getByLabel('Lead summary')
    .getByRole('button', { name: /Active leads/i });
  await activeLeadMetric.click();
  await expect(activeLeadMetric).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Ananya Rao/ }).click();

  await assertNoHorizontalOverflow(page, 'Leads desktop 1440');
  const leadsAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(leadsAxe.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('leads-desktop-1440.png'),
  });

  // Tablet 768px rail geometry check
  await page.setViewportSize({ width: 768, height: 1024 });
  const aside = page.locator('.desktop-sidebar');
  const activeNav = aside.locator('.nav-item.active');
  const asideBox = await aside.boundingBox();
  const activeNavBox = await activeNav.boundingBox();
  expect(asideBox).not.toBeNull();
  expect(activeNavBox).not.toBeNull();
  expect(activeNavBox?.x ?? -1).toBeGreaterThan(asideBox?.x ?? 0);
  expect((activeNavBox?.x ?? 0) + (activeNavBox?.width ?? 0)).toBeLessThan(
    (asideBox?.x ?? 0) + (asideBox?.width ?? 0),
  );
  await assertNoHorizontalOverflow(page, 'Leads tablet 768');
  await page.screenshot({
    path: test.info().outputPath('leads-tablet-768.png'),
  });

  // Calendar desktop
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Calendar' }).click();
  await expect(
    page.getByRole('heading', { name: 'Calendar', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Ananya Rao')).toBeVisible();
  await expect(page.getByText('Vikram Sethi')).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Calendar desktop 1440');
  const calAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(calAxe.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('calendar-desktop-1440.png'),
  });

  // Settings (Questions & replies + Availability & meetings)
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /Questions & replies/ }).click();
  const aiToggle = page.getByRole('checkbox', { name: 'Enable AI replies' });
  await expect(aiToggle).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Settings questions 1440');
  const settingsAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(settingsAxe.violations).toEqual([]);
  await aiToggle.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath('settings-questions-1440.png'),
  });

  await page.getByRole('button', { name: /Availability & meetings/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Availability and meetings' }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Settings availability 1440');
  await page.screenshot({
    path: test.info().outputPath('settings-availability-1440.png'),
  });

  await page.setViewportSize({ width: 768, height: 1024 });
  await assertNoHorizontalOverflow(page, 'Settings tablet 768');
  await page.screenshot({
    path: test.info().outputPath('settings-tablet-768.png'),
  });

  // Smallest phone 320x568 bottom mobile navigation truncation & savebar check
  await page.setViewportSize({ width: 320, height: 568 });
  await assertNoHorizontalOverflow(page, 'Mobile 320px settings');
  const saveBarBox = await page.locator('.settings-v2-savebar').boundingBox();
  const mobileNavBox = await page.locator('.mobile-navigation').boundingBox();
  expect(saveBarBox).not.toBeNull();
  expect(mobileNavBox).not.toBeNull();
  expect(
    (saveBarBox?.y ?? 999) + (saveBarBox?.height ?? 0),
  ).toBeLessThanOrEqual(mobileNavBox?.y ?? 0);
  const navLabelsFit = await page.evaluate(() => {
    const labels = Array.from(
      document.querySelectorAll('.mobile-nav-item span'),
    );
    return labels.every((el) => el.scrollWidth <= el.clientWidth + 1);
  });
  expect(navLabelsFit, '320px mobile nav labels should not clip').toBeTruthy();
  await page.screenshot({
    path: test.info().outputPath('mobile-320-settings.png'),
  });
});

test('inbox keeps composer reachable under stacked alerts and closed 24h template state, and dirty savebar clears 320px nav', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 520 });
  await installDeterministicApi(page, {
    inboxManagement: true,
    settingsManagement: true,
  });
  await page.route('**/business/current/summary', async (route) => {
    await route.fulfill({
      json: { todayMeetings: 1, pendingMeetings: 1, newInquiries: 2 },
    });
  });
  await page.route('**/api/v1/business/current', async (route) => {
    await route.fulfill({
      json: {
        id: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
        name: 'Studio North Creative',
        ownerName: 'Priya Rao',
        category: 'CONSULTANT',
        description: 'Independent strategy and design.',
        website: 'https://studio.example',
        phone: null,
        email: null,
        address: null,
        timezone: 'Asia/Kolkata',
        updatedAt: '2026-11-10T00:00:00.000Z',
      },
    });
  });
  await page.route('**/business/current/booking-policy', async (route) => {
    await route.fulfill({
      json: {
        businessId: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
        mode: 'OWNER_APPROVAL',
        timezone: 'Asia/Kolkata',
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        minimumNoticeMinutes: 60,
        maximumAdvanceDays: 60,
        meetingTypes: [
          {
            id: randomUUID(),
            name: 'Consultation',
            durationMinutes: 30,
            active: true,
          },
        ],
        weeklyHours: Array.from({ length: 7 }, (_, weekday) => ({
          weekday,
          windows: [],
          breaks: [],
        })),
        closedDates: [],
        updatedAt: '2026-11-10T00:00:00.000Z',
      },
    });
  });
  await page.route('**/whatsapp/templates/business*', async (route) => {
    await route.fulfill({
      json: [
        {
          id: randomUUID(),
          provider: 'META',
          providerTemplateName: 'inquiry_follow_up',
          languageCode: 'en_US',
          category: 'UTILITY',
          approvalStatus: 'APPROVED',
          purpose: 'BUSINESS_INQUIRY_FOLLOW_UP',
          parameterMappings: [],
          isActive: true,
          components: [
            {
              type: 'BODY',
              text: 'Hi! Following up on your recent inquiry.',
            },
          ],
          createdAt: '2026-11-10T00:00:00.000Z',
          updatedAt: '2026-11-10T00:00:00.000Z',
        },
      ],
    });
  });
  await page.route('**/business/current/meetings?*', async (route) => {
    await route.fulfill({
      json: [
        {
          id: randomUUID(),
          customerName: 'Vikram Sethi',
          customerEmail: 'vikram@retainer.test',
          purpose: 'Design retainer kickoff',
          meetingTypeId: randomUUID(),
          startsAt: '2026-09-26T11:00:00.000Z',
          endsAt: '2026-09-26T11:45:00.000Z',
          status: 'CONFIRMED',
          notices: [],
        },
      ],
    });
  });
  await page.route(
    '**/conversations/*/response-obligations?*',
    async (route) => {
      await route.fulfill({
        json: [
          {
            id: '12345678-1234-4234-8234-123456789abc',
            sourceTurnId: '23456789-1234-4234-8234-123456789abc',
            sourceSpanId: 'fixture-span',
            sourceMessageId: 'f3333333-3333-4333-8333-333333333333',
            startUtf16: 0,
            endUtf16: 55,
            kind: 'CUSTOMER_REQUEST',
            state: 'DELIVERY_FAILED_NEEDS_RECOVERY',
            createdAt: '2026-09-24T04:00:00.000Z',
            updatedAt: '2026-09-24T04:05:00.000Z',
          },
        ],
      });
    },
  );

  await signInPortfolio(page, '/?view=Inbox');
  await page.getByRole('button', { name: /Asha Mehta/ }).click();

  // Keep Request tracking OPEN + inquiry notification bar active on 390x520
  const trackingPanel = page.getByLabel('Customer request tracking');
  await trackingPanel.locator('summary').click();
  await expect(
    trackingPanel.getByText('Reply failed; needs attention', { exact: true }),
  ).toBeVisible();

  const messageArea = page.locator('.inbox-v2-message-area');
  const shortMsgBox = await messageArea.boundingBox();
  expect(shortMsgBox?.height ?? 0).toBeGreaterThanOrEqual(72);

  const sendButton = page.getByRole('button', { name: 'Send', exact: true });
  await sendButton.scrollIntoViewIfNeeded();
  const sendBox = await sendButton.boundingBox();
  const mobileNav = page.locator('.mobile-navigation');
  const mobileNavBox = await mobileNav.boundingBox();
  expect(sendBox).not.toBeNull();
  expect(mobileNavBox).not.toBeNull();
  expect(sendBox?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((sendBox?.y ?? 999) + (sendBox?.height ?? 0)).toBeLessThanOrEqual(
    (mobileNavBox?.y ?? 520) + 1,
  );
  await assertNoHorizontalOverflow(page, 'Inbox 390x520 alert+tracking open');

  // Test 24-hour closed starting message composer on 390x844 and 1440x900
  await page.setViewportSize({ width: 390, height: 844 });
  const closedLastMessage = {
    id: 'f3333333-3333-4333-8333-333333333333',
    conversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    createdAt: '2026-09-20T04:00:00.000Z',
    direction: 'INBOUND',
    senderType: 'PATIENT',
    messageType: 'TEXT',
    status: 'RECEIVED',
    textBody: 'Checking last week quote details.',
    structuredPayload: null,
    failureCode: null,
    failureMessage: null,
    providerMessageId: 'wamid.old-1',
    sentByUser: null,
  };
  const closedDetail = {
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    clinicId: '11111111-1111-4111-8111-111111111111',
    patient: {
      id: '99999999-9999-4999-8999-999999999999',
      name: 'Asha Mehta',
      whatsappE164: '+919876543210',
    },
    assignedUser: {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Owner',
    },
    botState: 'ROOT_MENU',
    mode: 'HUMAN',
    status: 'OPEN',
    unreadCount: 0,
    handoffRequestedAt: '2026-09-20T04:00:00.000Z',
    takenOverAt: '2026-09-20T04:01:00.000Z',
    takenOverBy: {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Owner',
    },
    lastInboundAt: '2026-09-20T04:00:00.000Z',
    lastOutboundAt: null,
    lastMessageAt: closedLastMessage.createdAt,
    lastMessage: closedLastMessage,
    upcomingAppointment: null,
  };
  await page.route('**/conversations?*', async (route) => {
    await route.fulfill({ json: [closedDetail] });
  });
  await page.route('**/conversations/*/templates*', async (route) => {
    await route.fulfill({
      json: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          approvalStatus: 'APPROVED',
          category: 'UTILITY',
          languageCode: 'en_US',
          name: 'inquiry_follow_up',
          preview:
            'Hi! Following up on your consultation request—let us know if Friday still works.',
          provider: 'META',
          purpose: 'PATIENT_CONTACT',
        },
      ],
    });
  });
  await page.route(
    '**/conversations/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee*',
    async (route) => {
      const url = route.request().url();
      if (
        url.includes('/messages') ||
        url.includes('/templates') ||
        url.includes('/response-obligations')
      ) {
        await route.fallback();
        return;
      }
      await route.fulfill({ json: closedDetail });
    },
  );
  await page.route('**/conversations/*/messages?*', async (route) => {
    await route.fulfill({ json: [closedLastMessage] });
  });
  await trackingPanel.locator('summary').click();
  await page.getByRole('button', { name: 'Back to conversations' }).click();
  await page.getByRole('button', { name: 'Refresh Inbox' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  await expect(page.getByText('24-hour reply window closed')).toBeVisible();
  const templateSelect = page.getByLabel('Approved starting message');
  await templateSelect.selectOption('33333333-3333-4333-8333-333333333333');
  await expect(
    page.getByText(/Following up on your consultation/),
  ).toBeVisible();
  const selectBox = await templateSelect.boundingBox();
  expect(selectBox?.width ?? 0).toBeGreaterThanOrEqual(220);
  const templateMsgBox = await messageArea.boundingBox();
  expect(templateMsgBox?.height ?? 0).toBeGreaterThanOrEqual(200);
  const startMsgBtn = page.getByRole('button', {
    name: 'Send starting message',
  });
  await startMsgBtn.scrollIntoViewIfNeeded();
  const startBtnBox = await startMsgBtn.boundingBox();
  const navAt390 = await page.locator('.mobile-navigation').boundingBox();
  expect(startBtnBox).not.toBeNull();
  expect(
    (startBtnBox?.y ?? 999) + (startBtnBox?.height ?? 0),
  ).toBeLessThanOrEqual((navAt390?.y ?? 844) + 1);
  await assertNoHorizontalOverflow(page, 'Inbox 24h closed 390x844');
  await page.screenshot({
    path: test.info().outputPath('inbox-24h-closed-390.png'),
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(templateSelect).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Inbox 24h closed 1440x900');
  await page.screenshot({
    path: test.info().outputPath('inbox-24h-closed-1440.png'),
  });

  // Check dirty settings savebar at 320x568 + WhatsApp templates settings tab
  await page.setViewportSize({ width: 320, height: 568 });
  await page
    .getByRole('button', { name: 'More navigation destinations' })
    .click();
  await page.getByRole('button', { name: 'Settings' }).click();
  const sectionPicker = page.getByRole('combobox', {
    name: 'Settings section',
  });
  await expect(sectionPicker).toBeVisible();
  await sectionPicker.selectOption('business');
  const nameField = page.getByLabel('Business name');
  await expect(nameField).toBeVisible();
  await nameField.fill('Studio North Dirty Test');
  await expect(page.locator('.settings-v2-form')).toHaveAttribute(
    'data-dirty',
    'true',
  );
  await nameField.scrollIntoViewIfNeeded();
  const dirtySaveBar = await page.locator('.settings-v2-savebar').boundingBox();
  const dirtyNavBox = await page.locator('.mobile-navigation').boundingBox();
  expect(dirtySaveBar).not.toBeNull();
  expect(dirtyNavBox).not.toBeNull();
  expect(
    (dirtySaveBar?.y ?? 999) + (dirtySaveBar?.height ?? 0),
  ).toBeLessThanOrEqual((dirtyNavBox?.y ?? 0) + 1);
  await assertNoHorizontalOverflow(page, 'Settings dirty 320x568');
  await page.screenshot({
    path: test.info().outputPath('settings-dirty-320.png'),
  });
  await page.getByRole('button', { name: 'Discard' }).click();

  // Check Availability lower sections + WhatsApp settings section at 1440px
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: /Availability & meetings/ }).click();
  const rulesSummary = page.getByText('Timing & notice rules (optional)');
  await rulesSummary.click();
  await expect(
    page.getByText('Set how early customers must book'),
  ).toBeVisible();
  await page.getByLabel('Pick a date').fill('2026-10-02');
  await page.getByRole('button', { name: 'Block this date' }).click();
  await expect(page.getByText(/Fri, (?:2 Oct|Oct 2), 2026/)).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Settings Availability rules 1440');
  const rulesAxe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(rulesAxe.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('settings-availability-rules-1440.png'),
  });
  await page.getByRole('button', { name: 'Discard' }).click();

  await page.getByRole('button', { name: /WhatsApp/ }).click();
  await expect(
    page.getByRole('heading', { name: 'WhatsApp message templates' }),
  ).toBeVisible();
  const businessTplSelect = page.getByLabel('Approved template');
  await expect(businessTplSelect).toBeVisible();
  await businessTplSelect.selectOption({ index: 1 });
  await expect(
    page.getByText('Hi! Following up on your recent inquiry.'),
  ).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await assertNoHorizontalOverflow(page, 'Settings WhatsApp 1440');
  await page.screenshot({
    fullPage: true,
    path: test.info().outputPath('settings-whatsapp-1440.png'),
  });

  // Check Calendar Reschedule form open state at 1440px
  await page.getByRole('button', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Reschedule' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Reschedule meeting' }),
  ).toBeVisible();
  await assertNoHorizontalOverflow(page, 'Calendar Reschedule 1440');
  await page.screenshot({
    path: test.info().outputPath('calendar-reschedule-1440.png'),
  });
});
