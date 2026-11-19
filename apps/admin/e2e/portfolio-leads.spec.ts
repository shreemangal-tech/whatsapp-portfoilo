import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installDeterministicApi } from './fixtures/mock-api';

test.skip(
  process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'portfolio',
  'Portfolio leads workspace',
);
for (const width of [390, 1440, 1882]) {
  test(`owner reviews evidence and saves private lead follow-ups at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page);
    const date = '2026-09-24T04:00:00.000Z';
    const base = {
      customerPhone: '+919000001234',
      subject: 'Customer requirement',
      status: 'NEW',
      notes: '',
      updatedAt: date,
      lastMessageAt: date,
      followUpAt: null,
      aiPurpose: 'Discuss project',
      aiSummary: 'Verified customer requirement.',
      aiNextAction: 'Review project details.',
      aiUrgency: 'UNKNOWN',
      aiConfidence: 0.8,
      aiAnalyzedAt: date,
      sourceKind: 'AI',
      events: [],
      conversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    };
    const leads = [
      {
        ...base,
        id: '11111111-2222-4333-8444-555555555555',
        customerName: 'Alpha fixture with a long customer name',
        evidence: [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            text: 'Alpha customer source evidence',
            receivedAt: date,
          },
        ],
      },
      {
        ...base,
        id: '66666666-7777-4888-8999-000000000000',
        customerName: 'Beta fixture',
        evidence: [
          {
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            text: 'Beta customer source evidence',
            receivedAt: date,
          },
        ],
      },
    ];
    let saved: unknown;
    let failBeta = false;
    let releaseBeta: (() => Promise<void>) | undefined;
    await page.route('**/business/current/inquiries/stats', (route) =>
      route.fulfill({
        json: { active: 2, new: 2, followUp: 0, won: 0, lost: 0, due: 0 },
      }),
    );
    await page.route('**/business/current/inquiries?*', (route) => {
      const search = new URL(route.request().url()).searchParams
        .get('search')
        ?.toLowerCase();
      return route.fulfill({
        json: search
          ? leads.filter((lead) =>
              lead.customerName.toLowerCase().includes(search),
            )
          : leads,
      });
    });
    await page.route(
      /\/business\/current\/inquiries\/[0-9a-f-]+$/,
      async (route) => {
        const lead = leads.find((item) =>
          route.request().url().endsWith(item.id),
        );
        if (!lead) {
          await route.fulfill({
            status: 404,
            json: { message: 'Missing fixture lead' },
          });
          return;
        }
        if (route.request().method() === 'PATCH') {
          saved = route.request().postDataJSON();
          Object.assign(lead, saved);
          await route.fulfill({ json: lead });
          return;
        }
        if (lead.customerName === 'Beta fixture' && failBeta) {
          await route.fulfill({
            status: 503,
            json: { message: 'Lead details temporarily unavailable.' },
          });
          return;
        }
        if (lead.customerName === 'Beta fixture' && !releaseBeta) {
          await new Promise<void>((resolve) => {
            releaseBeta = async () => {
              await route.fulfill({ json: lead });
              resolve();
            };
          });
        } else await route.fulfill({ json: lead });
      },
    );
    await page.goto('/?view=Leads');
    await page
      .getByLabel(/Email address|Email or login ID/)
      .fill('owner@example.test');
    await page
      .getByLabel('Password', { exact: true })
      .fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await expect(
      page.getByRole('heading', { name: 'Leads', exact: true }),
    ).toBeVisible();
    const alpha = page.getByRole('button', { name: /Alpha fixture/ });
    const summary = page.getByLabel('Lead summary');
    const topbar = page.locator('.desktop-topbar');
    const summaryBounds = await summary.boundingBox();
    const topbarBounds = await topbar.boundingBox();
    expect(summaryBounds?.y).toBeGreaterThanOrEqual(
      (topbarBounds?.y ?? 0) + (topbarBounds?.height ?? 0),
    );
    const nameBounds = await alpha.locator('strong').boundingBox();
    const phoneBounds = await alpha.locator('small').boundingBox();
    expect(phoneBounds?.y).toBeGreaterThanOrEqual(
      (nameBounds?.y ?? 0) + (nameBounds?.height ?? 0),
    );
    expect(phoneBounds?.height).toBeLessThanOrEqual(20);
    await page.screenshot({
      path: test.info().outputPath('leads-overview.png'),
      fullPage: true,
    });
    await alpha.focus();
    await alpha.press('Enter');
    await expect(
      page.getByText('Alpha customer source evidence'),
    ).toBeVisible();
    await expect(alpha).toHaveAttribute('aria-pressed', 'true');
    if (width > 1120) {
      await page.evaluate(() => window.scrollTo(0, 300));
      const panelBounds = await page
        .getByRole('complementary', { name: 'Lead details' })
        .boundingBox();
      const stickyHeader = await topbar.boundingBox();
      expect(panelBounds?.y).toBeGreaterThanOrEqual(
        (stickyHeader?.y ?? 0) + (stickyHeader?.height ?? 0),
      );
    }
    const accessibility = await new AxeBuilder({ page })
      .include('section[aria-label="Business leads"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: test.info().outputPath('leads-selected.png'),
      fullPage: false,
    });
    await page.getByRole('button', { name: /Beta fixture/ }).click();
    await expect(page.getByText('Alpha customer source evidence')).toHaveCount(
      0,
    );
    await expect(page.getByText('Loading details…')).toBeVisible();
    await expect.poll(() => releaseBeta !== undefined).toBe(true);
    await releaseBeta?.();
    await expect(page.getByText('Beta customer source evidence')).toBeVisible();
    await page
      .getByLabel('Private owner notes')
      .fill('Owner-only project follow-up');
    await page
      .getByLabel('Follow-up (your device time zone)')
      .fill('2026-09-25T10:30');
    await page.getByRole('button', { name: 'Save notes & follow-up' }).click();
    await expect
      .poll(() => saved)
      .toEqual({
        notes: 'Owner-only project follow-up',
        followUpAt: '2026-09-25T05:00:00.000Z',
      });
    await expect(page.getByLabel('Private owner notes')).toHaveValue(
      'Owner-only project follow-up',
    );
    failBeta = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(
      page
        .getByRole('complementary', { name: 'Lead details' })
        .getByRole('alert'),
    ).toContainText('Lead details temporarily unavailable');
    await expect(page.getByLabel('Private owner notes')).toHaveCount(0);
    failBeta = false;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByLabel('Private owner notes')).toHaveValue(
      'Owner-only project follow-up',
    );
    await page.getByLabel('Search leads').fill('Beta');
    await expect(
      page.getByRole('button', { name: /Alpha fixture/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /Beta fixture/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}
