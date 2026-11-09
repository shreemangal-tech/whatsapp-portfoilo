# Meta App Review — Template Message Video Runbook

## Purpose

This is the runbook for the **second Meta review video**. It demonstrates that Clinic Reception uses a real Meta-approved WhatsApp message template and sends that template through the real clinic Inbox workflow.

Do not use mocked approvals, fake delivery states, hardcoded review-only messages, browser developer tools, Postman, or a special demo endpoint.

## What the reviewer should understand

The video should make these points obvious:

1. The clinic has a real WhatsApp Business connection.
2. Clinic Reception reads the real template status from Meta.
3. The Staff follow-up message is approved before staff can use it.
4. Clinic staff cannot manually mark a template as approved.
5. When a normal WhatsApp reply is unavailable, staff can use the approved starting message.
6. The message is sent through the real WhatsApp Cloud API integration.
7. The real outbound status is shown in the Inbox.
8. The recipient receives the same message in WhatsApp.

## Preconditions

Do not start recording until all of these are true.

### Application

- Use the real review/staging deployment over HTTPS.
- Use the Meta app/configuration that is being submitted for review.
- API, worker, Redis, PostgreSQL, webhook processing, and admin app are healthy.

### WhatsApp connection

The selected clinic must show **Connected**.

If the Provider workspace shows **Needs attention**, **Setup in progress**, **Disabled**, or **Not connected**, fix the WhatsApp connection first. Do not record a template flow while Step 1 is blocked.

### Staff follow-up template

The real template used in the recording must be:

- Provider: Meta
- Category: Utility
- Status: Approved
- Active: Yes
- Purpose: Staff follow-up / `PATIENT_CONTACT`

Do not continue if the template is Pending, Rejected, Paused, Disabled, or inactive.

### Recipient

Use a real test/reviewer WhatsApp number that you control or are authorized to contact.

Use a real clinic patient/conversation for the test. Do not insert fake visual-only records.

### Conversation

For the clearest demonstration, prepare a conversation where the normal free-form reply is not available.

The conversation must be in staff handling / bot-paused mode before the template is sent.

## Recording preparation

Before pressing Record:

1. Close unrelated browser tabs.
2. Hide notifications and password-manager popups.
3. Use a normal browser zoom that keeps the workflow readable.
4. Do not open developer tools.
5. Never expose access tokens, app secrets, database URLs, encryption keys, webhook verify tokens, or environment files.
6. Have the recipient WhatsApp device ready.
7. Refresh Clinic Reception once before recording.

## Recommended recording sequence

### Part 1 — Show the clinic

Sign in as **Platform Owner**.

Open **Clinics** and select the review clinic.

Briefly show:

- clinic name;
- WhatsApp status;
- the Patient messaging setup section.

Do not spend time touring unrelated clinic information.

### Part 2 — Show the simple setup status

In **Patient messaging setup**, show the three status cards:

1. WhatsApp connection
2. Appointment reminders
3. Staff follow-up

For the recording clinic, Step 1 must show **Connected**.

The Staff follow-up step should show **Ready** before the send demonstration.

Click **Check status** once. This refreshes the real template status from Meta.

Narration suggestion:

> This screen shows the clinic's WhatsApp message setup. The first step confirms the WhatsApp connection. The Staff follow-up message becomes Ready only after the template status from Meta is approved.

### Part 3 — Show the approved Staff follow-up message

Open the **Staff follow-up** card.

The normal owner-facing view should show:

- current message;
- language;
- message preview;
- Ready status;
- simple text explaining that the message is approved by Meta and ready to use.

Then expand **Meta review details**.

Capture these real synchronized fields:

- Meta
- Utility
- Approved
- Active
- real template name
- language code
- last synced time
- message preview

Narration suggestion:

> The Staff follow-up message is approved by Meta and ready to use. I am opening the provider verification details so you can see the real synchronized template name, category, approval status, and language.

Do not say that Clinic Reception grants approval. The application only reflects the provider status.

### Part 4 — Switch to clinic staff

Sign out of the Platform Owner account.

Sign in with the clinic's real review/test staff account.

Open **Inbox**.

This shows that provider setup is separate from daily clinic messaging.

### Part 5 — Open the prepared conversation

Open the prepared patient conversation.

Show:

- patient identity or WhatsApp number;
- staff/bot handling state;
- conversation history;
- that a normal free-form reply is not available.

If required, click **Pause bot & reply** so staff is handling the conversation.

### Part 6 — Show the approved starting message

At the bottom of the conversation, show the approved starting-message control.

The server only returns templates that are active Meta Utility templates, approved by Meta, and assigned to Staff follow-up.

Show:

- template name;
- language;
- message preview.

Narration suggestion:

> A normal reply is not available for this conversation, so Clinic Reception offers the approved Staff follow-up template instead.

### Part 7 — Send the template once

Click the send action one time.

Do not double-click and do not leave the application to send through Postman or Graph API Explorer.

Narration suggestion:

> I am sending the approved template from the real clinic Inbox. The backend validates the template again before the WhatsApp message is queued.

### Part 8 — Show the real outbound result

Wait for the outbound template message to appear in the Inbox.

The message should identify the real template and language, for example:

`Template: patient_contact · en_US`

Show the real status that is available:

- Queued
- Sent
- Delivered
- Read

Do not fabricate Delivered or Read.

### Part 9 — Show the recipient WhatsApp

Show the authorized recipient WhatsApp account receiving the same message.

If practical, reply from the recipient and briefly show the inbound reply arriving in Clinic Reception. This is optional but gives stronger end-to-end evidence.

### Part 10 — Stop cleanly

End the video after the proof is complete.

Do not continue into unrelated settings, source code, database screens, or developer tooling.

## If you need to create a template during setup

When a message has not been configured yet:

1. WhatsApp must first show **Connected**.
2. Open Appointment reminders or Staff follow-up.
3. Select the message you want. Nothing is pre-selected automatically.
4. Click **Send to Meta for approval**.
5. Review the exact message in the confirmation dialog.
6. Click **Send to Meta** only after confirming the preview.
7. The screen will show **Waiting for Meta** while approval is pending.
8. Later, click **Check status**.
9. Continue only when the message shows **Ready**.

The confirmation exists to prevent an accidental template submission.

## Simple status meanings

### Connected

WhatsApp is ready and message setup is available.

### Locked

WhatsApp must be connected first. Do not try to set up templates yet.

### Not set up

Choose a message and send it to Meta for approval.

### Waiting for Meta

The template has been submitted. No action is needed while approval is pending.

### Ready

The template is approved by Meta and can be used by the product.

### Needs attention

The template is not ready. Review the issue in Meta and then click **Check status** again.

## Suggested complete narration

> This is Clinic Reception. I am signed in as the Platform Owner and have selected the review clinic. Under Patient messaging setup, the WhatsApp connection is Connected and Staff follow-up is Ready. I click Check status to refresh the current template status from Meta. The Staff follow-up message is approved and ready to use. Under Meta review details you can see the synchronized Meta template name, Utility category, Approved status, language, and message preview.
>
> I will now sign in as clinic staff and open the real patient Inbox. In this prepared conversation a normal free-form reply is not available, so Clinic Reception offers the approved Staff follow-up starting message. I send the approved template once from the Inbox. The message appears in the conversation with its real template identity and real delivery status. On the recipient WhatsApp account, the same message has been received.

## Permission explanation for the Meta review form

A concise explanation can be:

> Clinic Reception uses WhatsApp Business Platform messaging so authorized clinic staff can communicate with patients about appointment operations. Staff can reply to active conversations and, when a normal reply is not available, can send only an active Meta-approved Utility template configured for Staff follow-up. Messages are sent through the clinic's connected WhatsApp Business phone number, and message status is persisted from the real WhatsApp integration. V1 does not use this workflow for diagnoses, prescriptions, medical records, or marketing.

## Never show these in the video

- Meta access token
- App Secret
- Client token
- System-user token
- database credentials
- `.env` files
- webhook verify token
- encryption keys
- terminal output containing secrets
- Postman Authorization tab
- Graph API Explorer token
- manually edited Approved status
- mocked webhook events
- manually edited delivery states

## Failure handling

If **Check status** fails, stop and fix the provider/connection issue before recording again.

If the Staff follow-up template is **Waiting for Meta** or **Needs attention**, do not proceed to the send demonstration.

If Inbox says no starting message is ready, stop and verify the active `PATIENT_CONTACT` template is Meta + Utility + Approved, then refresh the synchronized status.

If sending fails, stop the recording, fix the provider/queue/credential problem, and record a clean take.

If the Inbox remains at Sent for a short period but the real WhatsApp device receives the message, the device still provides useful delivery evidence. Prefer Delivered or Read when the webhook arrives in time.

## Final checklist

- [ ] Correct clinic selected
- [ ] WhatsApp shows Connected
- [ ] Patient messaging setup is easy to read
- [ ] Check status succeeds
- [ ] Staff follow-up shows Ready
- [ ] Meta review details expanded
- [ ] Provider shows Meta
- [ ] Category shows Utility
- [ ] Status shows Approved
- [ ] Active state visible
- [ ] Real template name visible
- [ ] Language visible
- [ ] Message preview visible
- [ ] Clinic staff login works
- [ ] Prepared conversation is in staff-handling mode
- [ ] Normal free-form reply is unavailable
- [ ] Approved starting message is available
- [ ] Template sends exactly once
- [ ] Outbound message appears in Inbox
- [ ] Real message status is visible
- [ ] Recipient WhatsApp receives the same message
- [ ] No secret values appear in the recording
- [ ] No mock/demo-only data or developer tooling is shown

## Product safeguards used by this flow

- Template listing is clinic/tenant scoped.
- Inbox only lists active Meta Utility templates with Approved status assigned to `PATIENT_CONTACT`.
- The send endpoint checks the template again before staging the message.
- Staff must have conversation write permission.
- Staff template sends require Human/Staff handling mode.
- The outbound messaging policy controls whether normal text is available.
- Outbound messages are persisted before queue dispatch.
- Provider message IDs and webhook delivery states are persisted when available.
- Provider template verification metadata is visible only to Platform Owner operations.

These safeguards are part of the real product, not a review-only implementation.
