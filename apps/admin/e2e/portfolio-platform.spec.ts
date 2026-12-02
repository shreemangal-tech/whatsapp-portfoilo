import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type {
  BusinessPayment,
  BusinessPlan,
  BusinessSubscription,
  PlatformClinic,
} from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

const date = '2026-11-15T00:00:00.000Z';
const business: PlatformClinic = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Studio North',
  slug: 'studio-north',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  status: 'ACTIVE',
  ownerCount: 1,
  ownerStatus: 'ACTIVE',
  ownerEmail: 'owner@studio.example.test',
  invitationStatus: 'SENT',
  invitationLastAttemptAt: date,
  whatsappStatus: null,
  portfolioWorkspace: true,
};

const secondBusiness: PlatformClinic = {
  ...business,
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Zenith Consulting',
  slug: 'zenith-consulting',
};

test('portfolio platform navigation and billing work at desktop and mobile widths', async ({
  page,
}, info) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  test.setTimeout(60_000);
  await installDeterministicApi(page, {
    persona: 'platform',
    platformManagement: true,
  });
  const plans: BusinessPlan[] = [];
  const payments: BusinessPayment[] = [];
  let newInquiries = 0;
  let subscription: BusinessSubscription | undefined;
  await page.route('**/business/current/meetings?*', async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route('**/business/current/inquiries?*', async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route('**/business/current/summary', async (route) => {
    await route.fulfill({
      json: { todayMeetings: 0, pendingMeetings: 0, newInquiries },
    });
  });
  await page.route('**/platform/clinics', async (route) => {
    await route.fulfill({ json: [business, secondBusiness] });
  });
  await page.route('**/whatsapp/signup-session', async (route) => {
    await route.fulfill({
      status: 503,
      json: {
        message: 'Meta Embedded Signup is not configured for this platform.',
      },
    });
  });
  await page.route('**/platform/business-plans', async (route) => {
    if (route.request().method() === 'POST') {
      plans.push({
        ...route.request().postDataJSON(),
        id: '22222222-2222-4222-8222-222222222222',
        isActive: true,
        createdAt: date,
        updatedAt: date,
      });
      await route.fulfill({ json: plans.at(-1) });
      return;
    }
    await route.fulfill({ json: plans });
  });
  await page.route('**/platform/business-subscriptions', async (route) => {
    await route.fulfill({ json: subscription ? [subscription] : [] });
  });
  await page.route('**/platform/businesses/*/subscription', async (route) => {
    const { agreedPriceMinor, endsAt, startsAt, status } = route
      .request()
      .postDataJSON();
    const plan = plans[0]!;
    subscription = {
      agreedPriceMinor: agreedPriceMinor ?? plan.priceMinor,
      business: { id: business.id, name: business.name },
      createdAt: date,
      currency: 'INR',
      endsAt,
      id: '33333333-3333-4333-8333-333333333333',
      plan: { id: plan.id, code: plan.code, name: plan.name },
      startsAt,
      status,
      updatedAt: date,
    };
    await route.fulfill({ json: subscription });
  });
  await page.route('**/platform/business-payments?*', async (route) => {
    const businessId = new URL(route.request().url()).searchParams.get(
      'businessId',
    );
    await route.fulfill({
      json: payments.filter((payment) => payment.businessId === businessId),
    });
  });
  await page.route('**/platform/businesses/*/payments', async (route) => {
    payments.push({
      ...route.request().postDataJSON(),
      businessId: business.id,
      createdAt: date,
      currency: 'INR',
      id: '44444444-4444-4444-8444-444444444444',
      recordedByUserId: '55555555-5555-4555-8555-555555555555',
      subscriptionId: subscription!.id,
      planId: subscription!.plan.id,
    });
    await route.fulfill({ json: payments.at(-1) });
  });

  await page.goto('/?view=Clinics');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('platform@example.test');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  const desktopNav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(
    page.getByRole('heading', { name: business.name }),
  ).toBeVisible();
  await page
    .getByRole('searchbox', { name: 'Search businesses' })
    .fill('absent');
  await expect(page.getByText('No matching businesses')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search businesses' }).clear();
  await page.screenshot({
    path: info.outputPath('businesses.png'),
    fullPage: true,
  });

  await desktopNav.getByRole('button', { name: 'Plans' }).click();
  await page.getByRole('button', { name: 'Add business plan' }).click();
  await expect(page.getByLabel('Plan name')).toHaveValue('');
  await expect(page.getByLabel('Unique plan code')).toHaveValue('');
  await expect(page.getByLabel(/Price per month/)).toHaveValue('');
  await page.getByLabel('Plan name').fill('WhatsApp Business Starter');
  await page.getByLabel('Unique plan code').fill('WHATSAPP_STARTER');
  await page.getByLabel(/Price per month/).fill('999');
  await page.getByLabel(/AI reply attempts per business per day/).fill('25');
  await page
    .getByLabel('AI output tokens per business per 24 hours')
    .fill('5000');
  await page.getByLabel('AI input token threshold per 24 hours').fill('12000');
  await page
    .getByLabel('AI spend threshold in OpenRouter credits per 24 hours')
    .fill('0.125');
  await page
    .getByRole('button', { name: 'Save business plan', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'WhatsApp Business Starter' }),
  ).toBeVisible();
  expect(plans[0]?.aiDailyReplyLimit).toBe(25);
  expect(plans[0]?.aiDailyCompletionTokenLimit).toBe(5000);
  expect(plans[0]?.aiDailyPromptTokenThreshold).toBe(12000);
  expect(plans[0]?.aiDailyCostThresholdMicros).toBe(125000);
  await page.screenshot({ path: info.outputPath('plans.png'), fullPage: true });

  await page.getByRole('button', { name: 'Go to billing' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Business workspace', exact: true }),
  ).toHaveValue(business.id);
  await page.getByRole('button', { name: 'Save subscription' }).click();
  await expect(page.getByText(/subscription active saved/i)).toBeVisible();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(
    page.getByRole('button', { name: 'Save subscription' }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Save payment' }).click();
  await expect(
    page.getByText('Payment recorded.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.business-ledger-item')).toHaveCount(1);

  await page.evaluate(() => window.scrollTo(0, 0));
  for (const width of [1920, 1080, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const select = page.getByRole('combobox', {
      name: 'Business workspace',
      exact: true,
    });
    await expect(select).toBeVisible();
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(42);
    const layout = await page.evaluate(() => {
      const root = document.documentElement;
      const outsideViewport = [...document.querySelectorAll('body *')]
        .filter(
          (element) => element.getBoundingClientRect().right > root.clientWidth,
        )
        .map((element) => element.getAttribute('class') || element.tagName)
        .slice(0, 8);
      return { scrollWidth: root.scrollWidth, outsideViewport };
    });
    expect(
      layout.scrollWidth,
      `${width}px ${layout.outsideViewport.join(', ')}`,
    ).toBeLessThanOrEqual(width);
    if (width === 1920 || width === 390) {
      await page.screenshot({
        path: info.outputPath(`billing-${width}.png`),
        fullPage: true,
      });
    }
  }

  const selector = page.getByRole('combobox', { name: 'Business workspace' });
  await selector.selectOption(secondBusiness.id);
  await expect(
    page.getByText('No recorded payments for this business.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Record payment' }),
  ).toHaveCount(0);
  await selector.selectOption(business.id);
  await expect(page.locator('.business-ledger-item')).toHaveCount(1);

  const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
  await mobileNav.getByRole('button', { name: 'Businesses' }).click();
  newInquiries = 2;
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.getByText(/read-only platform support/i)).toBeVisible();
  await expect(
    page.getByText(/You are signed in as the platform administrator/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Sign in as business owner' }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const businessNav = page.getByRole('navigation', { name: 'Main navigation' });
  await businessNav.getByRole('button', { name: 'Inbox' }).click();
  const inquiryBanner = page.locator('.portfolio-inquiry-notification-bar');
  await expect(inquiryBanner).toContainText(
    '2 new inquiries recorded in this business',
  );
  await expect(
    inquiryBanner.getByRole('button', { name: 'View inquiries' }),
  ).toBeVisible();
  await expect(
    inquiryBanner.getByRole('button', { name: 'Review inquiries' }),
  ).toHaveCount(0);
  await businessNav.getByRole('button', { name: 'Dashboard' }).click();
  await expect(
    page.getByRole('heading', { name: 'Welcome to Studio North' }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('support-dashboard.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 900 });
  const more = mobileNav.getByRole('button', { name: 'More' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(mobileNav.locator('#mobile-more-navigation')).toBeVisible();
  await page.getByRole('heading', { name: 'Welcome to Studio North' }).click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(mobileNav.locator('#mobile-more-navigation')).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await mobileNav
    .getByRole('button', { name: 'Calendar', exact: true })
    .click();
  await expect(page).toHaveURL(/view=Calendar/);
  await expect(
    page.getByRole('heading', { name: 'Meeting agenda' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'No meetings yet' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'All businesses' }).click();
  await expect(
    page.getByRole('heading', { name: 'Businesses', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await page.getByRole('button', { name: 'Sign in as business owner' }).click();
  await expect(
    page.getByRole('button', { name: 'Sign in securely' }),
  ).toBeVisible();
});

test('Portfolio Inbox keeps owner handoff simple on desktop and mobile', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  const fixture = await installDeterministicApi(page, {
    inboxManagement: true,
    unclaimedInboxHandoff: true,
  });
  const assigneeRequests: string[] = [];
  const handoffRequests: URL[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/conversations/assignees')) {
      assigneeRequests.push(request.url());
    }
    if (
      url.pathname.endsWith('/conversations') &&
      url.searchParams.has('handoffOnly')
    ) {
      handoffRequests.push(url);
    }
  });

  await page.goto('/?view=Dashboard');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await expect(
    page.getByText('Customers are waiting for your reply'),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Review handoffs', exact: true })
    .click();
  const row = page.getByRole('button', { name: /Asha Mehta/ });
  await expect(row).toContainText('Awaiting owner 15 min');
  await expect(row).toContainText('Response target passed');
  expect(
    handoffRequests.some((url) => url.searchParams.get('limit') === '1'),
  ).toBe(true);
  expect(
    handoffRequests.some((url) => url.searchParams.get('limit') !== '1'),
  ).toBe(true);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await row.click();
  const thread = page.getByRole('region', {
    name: 'Conversation with Asha Mehta',
  });
  await expect(thread.getByText('Awaiting owner 15 min')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(thread.getByText('Awaiting owner 15 min')).toBeVisible();
  await expect(
    thread.getByText('Customer asked to talk to the owner'),
  ).toBeVisible();
  await expect(thread.getByText('Response target passed')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });

  await expect(
    page.getByRole('button', { name: 'Switch to automatic mode' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Conversation options' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Switch to automatic mode' }).click();
  await expect(page.getByRole('button', { name: 'Take over' })).toBeVisible();
  await expect(
    thread.getByText('Customer asked to talk to the owner'),
  ).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Take over' }).click();
  await expect(
    page.getByRole('button', { name: 'Switch to automatic mode' }),
  ).toBeVisible();
  await page.route('**/conversations/*/messages', async (route, request) => {
    if (request.method() !== 'POST') return route.fallback();
    fixture.mutationRequests.push({
      path: new URL(request.url()).pathname.replace('/api/v1', ''),
      method: request.method(),
      body: request.postDataJSON(),
    });
    await route.fulfill({
      json: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        status: 'QUEUED',
      },
    });
  });
  const reply = thread.getByRole('textbox', { name: 'Message to Asha Mehta' });
  await reply.fill('I can help with your question.');
  await thread.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(reply).toHaveValue('');
  await expect(thread.getByRole('alert')).toHaveCount(0);
  expect(fixture.mutationRequests.at(-1)?.body).toEqual({
    text: 'I can help with your question.',
  });
  expect(assigneeRequests).toEqual([]);
  const conversationActions = fixture.mutationRequests
    .map(({ path }) => path)
    .filter((path) => path.startsWith('/conversations/'));
  expect(conversationActions).toEqual([
    expect.stringMatching(/\/resume-bot$/),
    expect.stringMatching(/\/handoff$/),
    expect.stringMatching(/\/messages$/),
  ]);
  const unusedWidth = await thread.evaluate(
    (element) =>
      (element.parentElement?.clientWidth ?? 0) - element.clientWidth,
  );
  expect(unusedWidth).toBeLessThanOrEqual(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Dashboard', exact: true })
    .click();
  await expect
    .poll(
      () =>
        handoffRequests.filter((url) => url.searchParams.get('limit') === '1')
          .length,
    )
    .toBeGreaterThan(1);
  await expect(
    page.getByRole('button', { name: 'Review handoffs' }),
  ).toHaveCount(0);
});

test('owner sees the AI failure reason without a misleading reconnect instruction', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await installDeterministicApi(page, { inboxManagement: true });
  await page.route('**/conversations/*/messages?*', async (route) => {
    const conversationId = new URL(route.request().url()).pathname
      .split('/')
      .at(-2);
    await route.fulfill({
      json: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          conversationId,
          createdAt: '2026-09-24T04:05:00.000Z',
          direction: 'OUTBOUND',
          senderType: 'BOT',
          messageType: 'TEXT',
          status: 'FAILED',
          textBody: null,
          structuredPayload: null,
          failureCode: 'BUSINESS_AI_DEADLINE',
          failureMessage:
            'AI reply verification timed out. The reply was not sent.',
          providerMessageId: null,
          sentByUser: null,
        },
      ],
    });
  });
  await page.goto('/?view=Inbox');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  const thread = page.getByRole('region', {
    name: 'Conversation with Asha Mehta',
  });
  await page.getByRole('button', { name: 'Switch to automatic mode' }).click();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      thread.getByText('Automated reply needs attention'),
    ).toBeVisible();
    await expect(
      thread.getByText(
        'AI reply verification timed out. The reply was not sent.',
      ),
    ).toBeVisible();
    await expect(thread.getByText(/Reconnect WhatsApp/)).toHaveCount(0);
    await expect(
      thread.getByRole('button', { name: 'Take over' }),
    ).toBeVisible();
  }
});

test('owner can distinguish uncertain WhatsApp delivery from sending', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await installDeterministicApi(page, { inboxManagement: true });
  await page.route('**/conversations/*/messages?*', async (route) => {
    const conversationId = new URL(route.request().url()).pathname
      .split('/')
      .at(-2);
    await route.fulfill({
      json: [
        {
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          conversationId,
          createdAt: '2026-09-24T04:05:00.000Z',
          direction: 'OUTBOUND',
          senderType: 'BOT',
          messageType: 'TEXT',
          status: 'QUEUED',
          textBody: 'Synthetic uncertain message',
          structuredPayload: null,
          failureCode: 'OUTBOUND_DELIVERY_UNCERTAIN',
          failureMessage:
            'Meta may have accepted this message. Automatic resend is paused until a provider status callback reconciles it.',
          providerMessageId: null,
          sentByUser: null,
        },
      ],
    });
  });
  await page.goto('/?view=Inbox');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  const thread = page.getByRole('region', {
    name: 'Conversation with Asha Mehta',
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      thread.getByText('Delivery uncertain', { exact: true }),
    ).toBeVisible();
    await expect(thread.getByText(/Automatic resend is paused/)).toBeVisible();
    await expect(thread.getByText('Sending…', { exact: true })).toHaveCount(0);
  }
});

test('owner reviews failed request delivery and recovers ledger loading', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await installDeterministicApi(page, { inboxManagement: true });
  let mode: 'error' | 'failed' | 'empty' = 'error';
  await page.route(
    '**/conversations/*/response-obligations?*',
    async (route) => {
      if (mode === 'error')
        return route.fulfill({
          status: 503,
          json: { message: 'Tracking temporarily unavailable' },
        });
      await route.fulfill({
        json:
          mode === 'empty'
            ? []
            : [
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
  await page.goto('/?view=Inbox');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  const panel = page.getByLabel('Customer request tracking');
  await panel.locator('summary').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  mode = 'failed';
  await panel.getByRole('button', { name: 'Refresh requests' }).click();
  await expect(
    panel.getByText('Reply failed; needs attention', { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText(/Please help me choose an appointment/),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    panel.getByText('Reply failed; needs attention', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  await page.screenshot({
    path: test.info().outputPath('request-tracking-mobile.png'),
  });
  mode = 'empty';
  await panel.getByRole('button', { name: 'Refresh requests' }).click();
  await expect(
    panel.getByText('No tracked requests in this conversation.'),
  ).toBeVisible();
  await expect(
    panel.getByText('Reply failed; needs attention', { exact: true }),
  ).toHaveCount(0);
});

test('owner resolves a tracked request with explicit delivered-reply confirmation', async ({
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio');
  await page.setViewportSize({ width: 390, height: 844 });
  await installDeterministicApi(page, { inboxManagement: true });
  const obligationId = '12345678-1234-4234-8234-123456789abc';
  const replyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let submissions = 0;
  let resolved = false;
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
          textBody: 'Please clarify the next step.',
          structuredPayload: null,
          failureCode: null,
          failureMessage: null,
          providerMessageId: 'wamid.request-fixture',
          sentByUser: null,
        },
        {
          id: replyId,
          conversationId,
          createdAt: '2026-09-24T04:05:00.000Z',
          direction: 'OUTBOUND',
          senderType: 'USER',
          messageType: 'TEXT',
          status: 'DELIVERED',
          textBody: 'The owner supplied the requested clarification.',
          structuredPayload: null,
          failureCode: null,
          failureMessage: null,
          providerMessageId: 'wamid.reply-fixture',
          sentByUser: {
            id: '55555555-5555-4555-8555-555555555555',
            name: 'Owner',
          },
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
            id: obligationId,
            sourceTurnId: '23456789-1234-4234-8234-123456789abc',
            sourceSpanId: 'fixture-span',
            sourceMessageId: 'f3333333-3333-4333-8333-333333333333',
            startUtf16: 0,
            endUtf16: 29,
            kind: 'CUSTOMER_REQUEST',
            state: resolved ? 'RESOLVED' : 'OPEN',
            createdAt: '2026-09-24T04:00:00.000Z',
            updatedAt: '2026-09-24T04:05:00.000Z',
          },
        ],
      });
    },
  );
  await page.route(
    '**/conversations/*/response-obligations/*/resolve',
    async (route) => {
      submissions++;
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toEqual({
        messageId: replyId,
        confirmsRequestAnswered: true,
      });
      if (submissions === 1)
        return route.fulfill({
          status: 409,
          json: { message: 'Reply evidence changed; review and retry.' },
        });
      resolved = true;
      await route.fulfill({ json: { id: obligationId, state: 'RESOLVED' } });
    },
  );
  await page.goto('/?view=Inbox');
  await page
    .getByLabel(/Email address|Email or login ID/)
    .fill('owner@example.test');
  await page.locator('input[type=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  const panel = page.getByLabel('Customer request tracking');
  await panel.locator('summary').click();
  await expect(panel).toHaveAttribute('open', '');
  const submit = panel.getByRole('button', {
    name: 'Confirm answered',
    exact: true,
  });
  await expect(submit).toBeDisabled();
  await panel
    .getByLabel('Delivered reply', { exact: true })
    .selectOption(replyId);
  await expect(
    panel.getByText('The owner supplied the requested clarification.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await panel
      .getByLabel('Delivered reply', { exact: true })
      .evaluate((element) => element.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(40);
  await expect(submit).toBeDisabled();
  expect(submissions).toBe(0);
  await panel
    .getByRole('checkbox', { name: 'This reply fully answers the request' })
    .check();
  const accessibility = await new AxeBuilder({ page })
    .include('.inbox-request-tracking')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await page.screenshot({
    path: test.info().outputPath('owner-resolution-mobile.png'),
  });
  await submit.click();
  await expect(panel.getByRole('alert')).toHaveText(
    'Reply evidence changed; review and retry.',
  );
  await submit.click();
  await expect(panel.getByText('Delivered', { exact: true })).toBeVisible();
  await expect(submit).toHaveCount(0);
  expect(submissions).toBe(2);
});
