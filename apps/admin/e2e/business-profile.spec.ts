import { expect, test } from '@playwright/test';
import type { BusinessProfile } from '@clinic/contracts';
import { installDeterministicApi } from './fixtures/mock-api';

for (const width of [320, 390, 768, 1440]) {
  test(`owner can preview, validate, save and reload a business profile at ${String(width)}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await installDeterministicApi(page, { settingsManagement: true });
    let profile: BusinessProfile = {
      id: '3986ac96-2da2-4b5b-b060-a32e0fd16d38',
      name: 'Studio North',
      ownerName: 'Priya Rao',
      category: 'CONSULTANT',
      description: 'Independent strategy and design.',
      website: 'https://studio.example',
      phone: null,
      email: null,
      address: null,
      timezone: 'Asia/Kolkata',
      updatedAt: '2026-11-10T00:00:00.000Z',
    };
    let patch: unknown;
    let failSave = true;
    await page.route('**/api/v1/business/current', async (route) => {
      if (route.request().method() === 'PATCH') {
        patch = route.request().postDataJSON();
        if (failSave) {
          failSave = false;
          await route.fulfill({
            status: 503,
            json: { message: 'Profile service temporarily unavailable.' },
          });
          return;
        }
        profile = { ...profile, ...(patch as Partial<BusinessProfile>) };
      }
      await route.fulfill({ json: profile });
    });

    await page.goto('/?view=Settings');
    await page
      .getByLabel(/Email address|Email or login ID/)
      .fill('owner@example.test');
    await page.locator('input[type=password]').fill('synthetic-password');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    const openBusinessProfile = async () => {
      await expect(
        page.getByRole('heading', { name: 'Settings', exact: true }),
      ).toBeVisible();
      const sectionPicker = page.getByRole('combobox', {
        name: 'Settings section',
      });
      if (await sectionPicker.isVisible()) {
        await sectionPicker.selectOption('business');
      } else {
        await page.getByRole('button', { name: /Business profile/i }).click();
      }
    };
    await openBusinessProfile();
    const editor = page.getByRole('region', {
      name: 'Business profile',
      exact: true,
    });
    const preview = editor.getByRole('complementary', {
      name: 'Public profile preview',
    });
    const businessName = editor.getByLabel('Business name', { exact: true });
    const website = editor.getByLabel(/^Website/);
    const save = editor.getByRole('button', { name: 'Save profile' });
    await expect(preview.getByText('Studio North')).toBeVisible();
    await expect(save).toBeDisabled();
    await businessName.fill('New Studio');
    await expect(preview.getByText('New Studio')).toBeVisible();
    await website.fill('http://studio.example');
    await expect(editor.getByRole('alert')).toContainText(
      'Website must use HTTPS',
    );
    await expect(save).toBeDisabled();
    await editor.getByRole('button', { name: 'Discard' }).click();
    await expect(businessName).toHaveValue('Studio North');
    await businessName.fill('Studio North Creative');
    await website.clear();
    await save.click();
    await expect(editor.getByRole('alert')).toContainText(
      'temporarily unavailable',
    );
    await expect(businessName).toHaveValue('Studio North Creative');
    await save.click();
    await expect(editor.getByRole('status')).toContainText('Changes saved');
    expect(patch).toEqual({ name: 'Studio North Creative', website: null });
    await expect(preview.getByText('Studio North Creative')).toBeVisible();
    await expect(preview.getByText('https://studio.example')).toHaveCount(0);
    await page.reload();
    await openBusinessProfile();
    await expect(businessName).toHaveValue('Studio North Creative');
    expect(
      await editor.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath('business-profile.png'),
      fullPage: true,
    });
  });
}
