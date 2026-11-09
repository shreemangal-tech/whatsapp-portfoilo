import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

import { installDeterministicApi } from './fixtures/mock-api';
import { expectVisibleFieldFocus } from './fixtures/field-focus';

test('Inbox displays provider-confirmed read status with success semantics', async ({
  page,
}) => {
  await installDeterministicApi(page, {
    inboxManagement: true,
    outboundStatus: 'READ',
  });
  await page.goto('/?view=Inbox');
  await page.getByLabel('Email or login ID').fill('owner@example.test');
  await page
    .getByLabel('Password', { exact: true })
    .fill('synthetic-browser-password');
  await page.getByRole('button', { name: 'Sign in securely' }).click();
  await page.getByRole('button', { name: /Asha Mehta/ }).click();
  const status = page.getByText('Read', { exact: true });
  await expect(status).toBeVisible();
  await expect(status).toHaveCSS('color', 'rgb(22, 101, 52)');
  await expect(page.getByText('Failed', { exact: true })).toHaveCount(0);
});

async function review(page: Page, info: TestInfo, name: string): Promise<void> {
  const width = page.viewportSize()?.width;
  if (!width) throw new Error('Review requires a viewport');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  const dialogs = page.getByRole('dialog');
  const surface =
    (await dialogs.count()) > 0 ? dialogs.last() : page.locator('body');
  // Check the actual MUI controls across every workspace, not just a preview.
  expect(
    await surface.locator('button.MuiButton-root:visible').count(),
  ).toBeGreaterThan(0);
  const fields = surface.locator(
    'input:visible:not([type="checkbox"]):not([type="radio"]), select:visible, textarea:visible',
  );
  await page.keyboard.press('Tab');
  for (const field of await fields.all()) {
    const box = await field.boundingBox();
    expect(box, `${name}: field must have bounds`).not.toBeNull();
    if (!box) continue;
    expect(await field.getAttribute('class')).toContain('MuiInputBase-input');
    expect(box.x, `${name}: field clipped on left`).toBeGreaterThanOrEqual(-1);
    expect(
      box.x + box.width,
      `${name}: field clipped on right`,
    ).toBeLessThanOrEqual(width + 1);
    if (width <= 390) {
      const fieldName = await field.evaluate(
        (element) =>
          element.getAttribute('aria-label') ||
          element.id ||
          element.className ||
          element.tagName,
      );
      expect(
        await field.evaluate((element) =>
          parseFloat(getComputedStyle(element).fontSize),
        ),
        `${name}: ${fieldName} phone field must avoid input zoom`,
      ).toBeGreaterThanOrEqual(16);
    }
    if (await field.isEnabled()) {
      await expectVisibleFieldFocus(field, name);
    }
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });
  for (const button of await page
    .locator('[role="dialog"] .desktop-drawer-footer button:visible')
    .all()) {
    expect(
      await button.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const target = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return (
          box.top >= 0 &&
          box.bottom <= window.innerHeight &&
          target !== null &&
          element.contains(target)
        );
      }),
      `${name}: drawer footer action must be unobscured`,
    ).toBe(true);
  }
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axe.violations.filter(
      ({ impact }) => impact === 'serious' || impact === 'critical',
    ),
  ).toEqual([]);
  // Axe and keyboard review can leave a long page scrolled. Capture the page
  // from its start so sticky chrome does not appear halfway through the image.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  const screenshot = await page.screenshot({
    path: info.outputPath(`${name}.png`),
    fullPage: (await dialogs.count()) === 0,
    animations: 'disabled',
    style: 'nextjs-portal { visibility: hidden !important; }',
  });
  await info.attach(name, { body: screenshot, contentType: 'image/png' });
}

for (const width of [320, 390, 768, 1440]) {
  for (const view of [
    'Patients',
    'Doctors',
    'Services',
    'Settings',
    'Inbox',
    'Clinics',
    'Plans',
    'Billing',
    'My work',
  ]) {
    test(`UI review ${view} at ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const persona = ['Clinics', 'Plans', 'Billing'].includes(view)
        ? 'platform'
        : view === 'My work'
          ? 'doctor'
          : 'owner';
      await installDeterministicApi(page, {
        persona,
        patientDirectory: true,
        catalogManagement: true,
        settingsManagement: true,
        platformManagement: true,
        inboxManagement: true,
      });
      await page.goto(`/?view=${encodeURIComponent(view)}`);
      await page
        .getByLabel('Email or login ID')
        .fill(
          persona === 'doctor'
            ? 'doctor-browser-fixture'
            : `${persona}@example.test`,
        );
      await page
        .getByLabel('Password', { exact: true })
        .fill('synthetic-browser-password');
      await page.getByRole('button', { name: 'Sign in securely' }).click();
      await expect(
        page.getByRole('heading', {
          name: view === 'My work' ? 'Welcome, Dr. Mira Shah' : view,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.locator('.workspace-content').getByText(/^Loading/),
      ).toHaveCount(0);
      await review(page, info, `${view}-directory`);
      if (view === 'Inbox') {
        await page.getByRole('button', { name: /Asha Mehta/ }).click();
        await expect(page.getByPlaceholder('Write a message…')).toBeVisible();
        await review(page, info, 'Inbox-thread');
        for (const bubble of await page
          .locator('.inbox-v2-message-bubble')
          .all()) {
          expect(
            await bubble.evaluate(
              (element) => element.scrollWidth <= element.clientWidth + 1,
            ),
            'Message content wraps inside its bubble',
          ).toBe(true);
        }
        const history = page.getByRole('log', {
          name: 'Conversation messages',
        });
        await history.focus();
        await expect(history).toBeFocused();
        const historyOverflow = await history.evaluate(
          (element) => element.scrollHeight > element.clientHeight,
        );
        if (historyOverflow) {
          const previousScroll = await history.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return element.scrollTop;
          });
          await history.press('PageUp');
          await expect
            .poll(() => history.evaluate((element) => element.scrollTop))
            .toBeLessThan(previousScroll);
        }
        await page
          .getByPlaceholder('Write a message…')
          .fill('A draft that stays visible while checking the phone layout.');
        if (width === 390) {
          await page.setViewportSize({ width, height: 520 });
          await review(page, info, 'Inbox-short-viewport');
          const send = page.getByRole('button', { name: 'Send', exact: true });
          await expect(send).toBeEnabled();
          expect(
            await send.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const target = document.elementFromPoint(
                box.x + box.width / 2,
                box.y + box.height / 2,
              );
              return (
                box.top >= 0 &&
                box.bottom <= window.innerHeight &&
                target !== null &&
                element.contains(target)
              );
            }),
            'Reply action stays visible in a short phone viewport',
          ).toBe(true);
        }
      } else if (view === 'Settings') {
        for (const [section, label] of [
          ['clinic', 'Clinic details'],
          ['hours', 'Clinic hours'],
          ['booking', 'Booking & messages'],
          ['whatsapp', 'WhatsApp'],
          ['staff', 'Staff access'],
        ]) {
          if (!section || !label) throw new Error('Invalid Settings section');
          const picker = page.getByRole('combobox', {
            name: 'Settings section',
          });
          if (await picker.isVisible()) await picker.selectOption(section);
          else
            await page
              .getByRole('navigation', { name: 'Settings sections' })
              .getByRole('button', {
                name: new RegExp(label.replace('&', '\\&')),
              })
              .click();
          await review(page, info, `Settings-${section}`);
        }
      } else if (
        view === 'Patients' ||
        view === 'Doctors' ||
        view === 'Services'
      ) {
        const singular =
          view === 'Patients'
            ? 'patient'
            : view === 'Doctors'
              ? 'doctor'
              : 'service';
        await page
          .locator('.page-heading')
          .getByRole('button', { name: `Add ${singular}`, exact: true })
          .click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await review(page, info, `${view}-add`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
        if (view === 'Patients') {
          await page
            .getByRole('button', { name: /Open Asha Mehta details/ })
            .filter({ visible: true })
            .first()
            .click();
        } else if (view === 'Doctors') {
          await page.getByRole('button', { name: 'Manage doctor' }).click();
        } else {
          await page
            .getByRole('button', { name: 'Manage General consultation' })
            .click();
        }
        await expect(page.getByRole('dialog')).toBeVisible();
        await review(page, info, `${view}-details`);
        if (view === 'Doctors') {
          for (const tab of ['Working hours', 'Date exceptions']) {
            await page
              .getByRole('dialog')
              .getByRole('tab', { name: tab })
              .click();
            await review(page, info, `Doctors-${tab}`);
          }
        }
      } else if (view === 'Plans') {
        await page
          .getByRole('button', { name: 'Add plan', exact: true })
          .click();
        await expect(
          page.getByRole('heading', { name: 'Create plan' }),
        ).toBeVisible();
        await review(page, info, 'Plans-create');
      } else if (view === 'Billing') {
        await page
          .getByRole('button', { name: 'Record payment', exact: true })
          .click();
        await expect(
          page.getByRole('dialog', { name: 'Record payment' }),
        ).toBeVisible();
        await review(page, info, 'Billing-payment');
      }
    });
  }
}
