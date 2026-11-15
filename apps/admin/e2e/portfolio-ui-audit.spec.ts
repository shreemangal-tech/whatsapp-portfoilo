import { expect, test } from '@playwright/test';

const BASE_URL = process.env.ADMIN_BASE_URL ?? 'http://localhost:3000';

test.describe('WhatsApp Portfolio UI Audit & Verification Suite', () => {

  test('Area 1: Sign-in and account recovery flows', async ({ page }) => {
    await page.goto(`${BASE_URL}/`);
    await page.waitForLoadState('networkidle');

    // Title and Branding
    await expect(page).toHaveTitle(/WhatsApp Portfolio/i);
    await expect(page.getByRole('heading', { name: /Run your business from one place|Sign in/i }).first()).toBeVisible();

    // 1.1 Password visibility toggle
    const pwdInput = page.locator('.password-field-shell input').first();
    await expect(pwdInput).toHaveAttribute('type', 'password');
    const toggleBtn = page.getByRole('button', { name: /Show password/i });
    if (await toggleBtn.isVisible()) {
      await toggleBtn.click();
      await expect(page.locator('.password-field-shell input').first()).toHaveAttribute('type', 'text');
      await page.getByRole('button', { name: /Hide password/i }).click();
      await expect(page.locator('.password-field-shell input').first()).toHaveAttribute('type', 'password');
    }

    // 1.2 Invalid credentials feedback
    await page.getByLabel(/Email address|Email or login ID/).fill('invalid-user@example.com');
    await pwdInput.fill('WrongPassword123!');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await expect(page.locator('.inline-error')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('.inline-error')).toContainText(/invalid/i);

    // 1.3 Mode switch to "Register a new business"
    const registerBtn = page.getByRole('button', { name: /Register a new business/i });
    if (await registerBtn.isVisible()) {
      await registerBtn.click();
      await expect(page.getByRole('heading', { name: /Create your owner account/i })).toBeVisible();
      await expect(page.getByLabel('Your name')).toBeVisible();
      await expect(page.getByLabel('Owner email address')).toBeVisible();

      // Return to sign in
      await page.getByRole('button', { name: /Back to sign in/i }).click();
      await expect(page.getByRole('heading', { name: /Sign in to your workspace/i })).toBeVisible();
    }

    // 1.4 Mode switch to "Forgot password?"
    const forgotBtn = page.getByRole('button', { name: /Forgot password\?/i });
    if (await forgotBtn.isVisible()) {
      await forgotBtn.click();
      await expect(page.getByRole('heading', { name: /Reset your password/i })).toBeVisible();
      await expect(page.getByLabel('Owner email address')).toBeVisible();
      await page.getByRole('button', { name: /Back to sign in/i }).click();
      await expect(page.getByRole('heading', { name: /Sign in to your workspace/i })).toBeVisible();
    }

    // 1.5 Mode switch to "Resend verification email"
    const resendBtn = page.getByRole('button', { name: /Resend verification email/i });
    if (await resendBtn.isVisible()) {
      await resendBtn.click();
      await expect(page.getByRole('heading', { name: /Resend verification email/i })).toBeVisible();
      await page.getByRole('button', { name: /Back to sign in/i }).click();
      await expect(page.getByRole('heading', { name: /Sign in to your workspace/i })).toBeVisible();
    }
  });

  test('Area 2: Business onboarding for unassigned verified owner', async ({ page }) => {
    await page.goto(`${BASE_URL}/`);
    await page.waitForLoadState('networkidle');

    await page.getByLabel(/Email address|Email or login ID/).fill('unassigned-owner@portfolio.test');
    await page.locator('.password-field-shell input').first().fill('Portfolio123!');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await page.waitForLoadState('networkidle');

    // Should display Create your business workspace
    await expect(page.getByRole('heading', { name: /Create your business workspace/i })).toBeVisible({ timeout: 7000 });
    const businessNameInput = page.getByLabel(/Business name/i);
    await expect(businessNameInput).toBeVisible();
    const tzSelect = page.getByLabel(/Business timezone/i);
    await expect(tzSelect).toBeVisible();
    const currSelect = page.getByLabel(/Business currency/i);
    await expect(currSelect).toBeVisible();

    // Verify default selections restored by our fix
    await expect(tzSelect).toHaveValue('Asia/Kolkata');
    await expect(currSelect).toHaveValue('INR');

    // Check button state: disabled when name is empty, enabled when name is provided
    const createBtn = page.getByRole('button', { name: /Create business/i });
    await expect(createBtn).toBeDisabled();

    await businessNameInput.fill('Creative Nexus Labs');
    await expect(createBtn).toBeEnabled();
  });

  test('Areas 3-10: Configured Business Owner full workspace journeys', async ({ page }) => {
    await page.goto(`${BASE_URL}/?view=Dashboard`);
    await page.waitForLoadState('networkidle');

    await page.getByLabel(/Email address|Email or login ID/).fill('owner@portfolio.test');
    await page.locator('.password-field-shell input').first().fill('Portfolio123!');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await page.waitForLoadState('networkidle');

    // --- Area 3: Dashboard & Inquiries Overview ---
    await expect(page.getByRole('heading', { name: /Recent inquiries|Overview/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByText('Studio North').first()).toBeVisible();

    // Check seeded inquiries
    await expect(page.getByText('Rohan Gupta').first()).toBeVisible();
    await expect(page.getByText('Brand identity consultation').first()).toBeVisible();

    // --- Area 4: Inquiries filter & details update ---
    // Expand details and check customer details header
    await page.getByRole('button', { name: /Rohan Gupta/i }).first().click();
    await expect(page.getByText('Inquiry: Rohan Gupta')).toBeVisible();
    const noteTextarea = page.locator('textarea').first();
    await expect(noteTextarea).toBeVisible();
    const saveNoteBtn = page.getByRole('button', { name: /Save note/i }).first();
    // Button is disabled when note is unchanged
    await expect(saveNoteBtn).toBeDisabled();
    const updatedNote = `Follow up scheduled ${Date.now()}`;
    await noteTextarea.fill(updatedNote);
    await expect(saveNoteBtn).toBeEnabled();
    await saveNoteBtn.click();
    await expect(page.getByText(/Private note saved/i)).toBeVisible();
    await expect(saveNoteBtn).toBeDisabled();

    // Show closed inquiries toggle
    const closedCheckbox = page.getByLabel(/Show closed inquiries/i);
    await expect(closedCheckbox).toBeVisible();
    await closedCheckbox.check();
    await expect(page.getByText('Devendra Sharma').first()).toBeVisible();
    await closedCheckbox.uncheck();

    // --- Area 5: WhatsApp inbox & conversations ---
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('button', { name: 'Inbox', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Inbox/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByText(/Chats/i).first()).toBeVisible();
    await expect(page.getByText(/WhatsApp is not connected|No conversations yet/i).first()).toBeVisible();

    // --- Area 6: Calendar, meetings & confirmation dialogs ---
    await nav.getByRole('button', { name: 'Calendar', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Calendar|Meetings/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByText('Karan Singhania').first()).toBeVisible();
    await expect(page.getByText('Ananya Roy').first()).toBeVisible();

    // 6.1 Confirmed meeting: Cancel confirmation dialog
    const cancelBtn = page.getByRole('button', { name: 'Cancel', exact: true }).first();
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    const cancelDialog = page.locator('.settings-v2-confirm-dialog');
    await expect(cancelDialog).toBeVisible();
    await expect(cancelDialog.getByRole('button', { name: /Keep meeting/i })).toBeVisible();
    await expect(cancelDialog.getByRole('button', { name: /Cancel meeting/i })).toBeVisible();
    // Dismiss dialog
    await cancelDialog.getByRole('button', { name: /Keep meeting/i }).click();
    await expect(cancelDialog).not.toBeVisible();

    // 6.2 Pending request: Reject confirmation dialog
    const rejectBtn = page.getByRole('button', { name: 'Reject', exact: true }).first();
    await expect(rejectBtn).toBeVisible();
    await rejectBtn.click();
    const rejectDialog = page.locator('.settings-v2-confirm-dialog');
    await expect(rejectDialog).toBeVisible();
    await expect(rejectDialog.getByRole('button', { name: /Keep request/i })).toBeVisible();
    await expect(rejectDialog.getByRole('button', { name: /Reject request/i })).toBeVisible();
    // Dismiss dialog
    await rejectDialog.getByRole('button', { name: /Keep request/i }).click();
    await expect(rejectDialog).not.toBeVisible();

    // 6.3 Copy customer message action
    await expect(page.getByRole('button', { name: /Copy customer message/i }).first()).toBeVisible();

    // --- Area 7: Business Profile & preview & validation ---
    await nav.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Settings/i }).first()).toBeVisible({ timeout: 7000 });

    await page.getByRole('button', { name: /Business profile/i }).click();
    const editor = page.getByRole('region', { name: 'Business profile' });
    const businessName = editor.getByLabel('Business name', { exact: true });
    await expect(businessName).toBeVisible();
    await expect(businessName).toHaveValue('Studio North');

    // Public preview check
    const preview = page.getByRole('complementary', { name: 'Public profile preview' });
    await expect(preview.getByText('Studio North')).toBeVisible();

    // Website field HTTPS validation & discard unsaved change
    const website = editor.getByLabel(/^Website/);
    await website.fill('http://insecure.example.com');
    await expect(editor.getByRole('alert')).toContainText(/Website must use HTTPS/i);
    await editor.getByRole('button', { name: 'Discard' }).click();

    // --- Area 8: Questions & replies (FAQ management) ---
    await page.getByRole('button', { name: /Questions & replies/i }).click();
    await expect(page.getByRole('heading', { name: /Questions & replies/i })).toBeVisible();
    await expect(page.getByLabel('Welcome message')).toBeVisible();
    await expect(page.getByLabel('When no answer matches')).toBeVisible();
    await expect(page.getByText('What services do you provide?')).toBeVisible();
    await expect(page.getByRole('button', { name: /Move question 1 down/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Remove question 1/i })).toBeVisible();

    // --- Area 9: Availability & booking policy ---
    await page.getByRole('button', { name: /Availability & meetings/i }).click();
    await expect(page.getByRole('heading', { name: /Availability and meetings/i })).toBeVisible();
    const modeSelect = page.getByLabel(/Booking mode/i);
    await expect(modeSelect).toBeVisible();
    await expect(modeSelect).toHaveValue('OWNER_APPROVAL');
    await expect(page.getByRole('heading', { name: 'Monday' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Friday' })).toBeVisible();

    // --- Area 10: WhatsApp connection & templates ---
    await page.getByRole('button', { name: /WhatsApp\b/i }).click();
    await expect(page.getByRole('heading', { name: /WhatsApp/i }).first()).toBeVisible();
    await expect(page.getByText(/Not connected|Setup incomplete/i)).toBeVisible();
  });

  test('Areas 11-13: Platform Admin, Plans, Billing, Support & Tenant Isolation', async ({ page }) => {
    await page.goto(`${BASE_URL}/?view=Clinics`);
    await page.waitForLoadState('networkidle');

    await page.getByLabel(/Email address|Email or login ID/).fill('abhikumar28996@gmail.com');
    await page.locator('.password-field-shell input').first().fill('Portfolio123!');
    await page.getByRole('button', { name: 'Sign in securely' }).click();
    await page.waitForLoadState('networkidle');

    // --- Area 11: Business directory ---
    await expect(page.getByRole('heading', { name: /Businesses|Provider workspace/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByRole('button', { name: /Add business/i })).toBeVisible();
    await expect(page.getByText('Studio North').first()).toBeVisible();
    await expect(page.getByText('Zenith Consulting').first()).toBeVisible();

    // Verify mobile navigation displays "Businesses" instead of "Clinics"
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobileNav.getByRole('button', { name: 'Businesses' })).toBeVisible();
    await expect(mobileNav.getByRole('button', { name: 'Clinics' })).not.toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    // --- Area 12: Platform plans and billing ---
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('button', { name: 'Plans', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Business plans|Platform plans/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByText('WHATSAPP_STARTER').first()).toBeVisible();

    await nav.getByRole('button', { name: 'Billing', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Billing/i }).first()).toBeVisible({ timeout: 7000 });
    await expect(page.getByText(/Provider billing|Offline payments/i).first()).toBeVisible();

    // --- Area 13: Read-only support view ---
    await nav.getByRole('button', { name: 'Businesses', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Businesses/i }).first()).toBeVisible({ timeout: 7000 });
    await page.getByRole('button', { name: /Studio North/i }).first().click();
    await page.getByRole('button', { name: /Open workspace/i }).first().click();
    await page.waitForTimeout(2000);

    // Read-only support banner should be rendered
    await expect(page.getByText(/Viewing business: Studio North|read-only platform support/i).first()).toBeVisible();
  });

  test('Area 14: Responsive viewports, horizontal overflow check and error routes', async ({ page }) => {
    // 14.1 404 Route
    await page.goto(`${BASE_URL}/non-existent-page-xyz-123`);
    await expect(page.getByText(/404/i).first()).toBeVisible();
    await expect(page.getByText(/This screen does not exist/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Return home/i }).first()).toBeVisible();

    // 14.2 Public booking portal error handling
    await page.goto(`${BASE_URL}/a#invalid-token-xyz`);
    await page.waitForTimeout(1500);
    await expect(page.getByText(/unavailable|expired|not found/i).first()).toBeVisible();

    // 14.3 Check Responsive Viewports & Zero Horizontal Overflow
    const viewports = [
      { width: 320, height: 568, name: '320px Ultra-mobile' },
      { width: 390, height: 844, name: '390px Mobile (iPhone 12/13/14)' },
      { width: 768, height: 1024, name: '768px Tablet (iPad portrait)' },
      { width: 1440, height: 900, name: '1440px Desktop' },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${BASE_URL}/`);
      await page.waitForLoadState('networkidle');

      const overflow = await page.evaluate(() => {
        const docEl = document.documentElement;
        const body = document.body;
        return {
          docDiff: docEl.scrollWidth - docEl.clientWidth,
          bodyDiff: body.scrollWidth - body.clientWidth,
        };
      });

      expect(overflow.docDiff, `Doc overflow at ${vp.name}`).toBeLessThanOrEqual(1);
      expect(overflow.bodyDiff, `Body overflow at ${vp.name}`).toBeLessThanOrEqual(1);
    }
  });

});