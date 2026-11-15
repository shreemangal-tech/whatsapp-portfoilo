# Admin aur client UI confusion audit

Date 11 November 2026. Running localhost Docker app, build label owner-onboarding. This report supplements the source/module audit with actual rendered screens and normal navigation.

## Source changes discovered when publishing

The remote branch advanced through commit 351c9d7 while the running Docker UI was being reviewed. Those changes were merged without conflicts. The Docker observations in this report remain evidence for the owner-onboarding image, not a claim that the updated source renders identically.

The remediation log records business-only directory/navigation wording and hides the legacy Plans/Billing editors in portfolio mode, including deep links. Therefore U01 and U02–U04 need verification on a rebuilt image before being treated as current visible defects. Hiding commerce screens removes the confusing legacy form but leaves the new portfolio plan/subscription experience pending a commercial decision. Onboarding, recovery, calendar and audit fixes are also present in source. Their execution is not verified by this UI review.

See ADMIN_CLIENT_REMEDIATION_2026-11-11.md for the exact source changes. The next UI pass should explicitly compare the new build against these observed findings.

## Method and coverage

Admin session was inspected in Billing, Plans, Create plan, Clinics directory, Add business and the selected business support workspace. The existing demo owner was signed in through the login form. Owner Dashboard, Inbox, Calendar, Business profile, Questions & replies, Availability & meetings and WhatsApp were inspected.

The initial narrow browser view showed mobile navigation. Owner settings were additionally inspected at a 1366 × 900 viewport with a full-page screenshot. A blank FAQ draft was added to inspect validation and unsaved-change protection, then discarded through the confirmation dialog. No plan, subscription, payment, business, message or saved configuration was created by this audit.

On resumption Docker Desktop was stopped. It and the four existing preview containers were restarted. The earlier browser tab had disappeared, so a new audit tab was opened and the demo owner signed in again. The temporary viewport override was reset after review.

Observed statements below come from accessibility trees and screenshots. The predicted confusion is expert judgement, not measured customer-test results. Each recommendation is proposed work, not an implemented fix.

## Main conclusion

The app has a recognizable owner workspace and useful settings sections. The highest confusion risk comes from contradictory readiness indicators, clinic terminology inside the business product, missing next-step actions, and plan controls that require knowledge of the underlying implementation. These issues affect repeated daily decisions, not just appearance.

## Admin findings

### U01 — High — Business identity changes between screens

Observed route Clinics shows Clinics, Your clinics, Search clinics and CLINIC WORKSPACE, while its action is Add business. Opening a business changes the main content to Business overview but the header still says Managing clinic. Meta setup says Connect this clinic and Patient messaging setup, with Staff follow-up.

Likely thought — “Am I setting up a generic business or a doctor clinic? Which product should my client use?”

Repeated exposure — directory, setup, support and billing all reuse the mismatch.

Recommendation — use Businesses, Business workspace, Customer messaging and Owner follow-up consistently in portfolio mode. Keep any legacy terminology behind the legacy product mode.

Acceptance — an admin can create, configure and bill a nonmedical business without seeing patient/doctor/clinic language.

### U02 — High — The default plan does not match the advertised product

Create plan initially selects Appointments, Patients, Services and Doctor availability. WhatsApp, Reminders and Automation are unchecked. Doctor limit and Receptionist limit are both visible with value 1. The access preview refers to Doctors and schedules and staff permissions.

Likely thought — “Which boxes do I need to sell a WhatsApp assistant? Why am I choosing doctors and receptionists?”

Recommendation — provide a business-specific capability set and an explicit WhatsApp-business plan starting point. Show dependencies and the actual owner screens that will be enabled. Confirm business semantics before applying defaults.

Acceptance — provider can explain the resulting client access from the form without knowing clinic feature keys.

### U03 — High — Price entry requires technical unit conversion

Observed field is Price (minor units), with a formatted Current price beneath it.

Likely thought — “For ₹999 should I type 999 or 99900?”

The formatted preview helps catch a mistake, but the input still invites a 100× pricing error.

Recommendation — accept ordinary currency values, label Price per month/year with the selected currency, and perform minor-unit conversion internally.

Acceptance — entering 999 with INR and Monthly visibly means ₹999/month before submission.

### U04 — Medium — Billing blocks setup without offering the next action

Billing shows No subscription, Create an active plan before assigning a subscription and a disabled Create subscription button. There is no contextual Create plan action in that panel. Plans is available in global navigation.

Likely loop — Billing → hunt for Plans → create plan → remember to return to Billing → find business again.

Recommendation — link the prerequisite message directly to plan creation, preserve selected business, and return to subscription assignment after completion.

Acceptance — a new provider can finish the prerequisite without losing business context.

### U05 — Medium — Several business statuses compete without an overall setup state

Directory shows Active while WhatsApp is not connected. Owner invitation says Owner activated. Billing separately says No subscription.

Each status can be technically valid, but the screens do not summarize whether the business is ready to serve customers.

Recommendation — separate Account access, Owner verification, Subscription and WhatsApp readiness, then show one explicit next required step. Explain that Active refers to account access.

Acceptance — admin can answer “What is blocking this client?” from one business detail view.

### U06 — High — Meta configuration failure offers a retry without responsibility guidance

Observed Preparing WhatsApp setup changes to Try again with Meta Embedded Signup is not configured for this platform.

Likely loop — user retries a configuration problem that they cannot solve within the form.

Recommendation — distinguish platform configuration from a transient network failure. Owners should see that the provider must finish setup. Admin should see the required configuration category and a setup-help destination. Retain retry for recoverable failures.

Acceptance — owner knows whom to contact and admin knows what must change before retry is useful.

### U07 — Medium — Support mode is clearer in Settings than elsewhere

Settings explicitly says Read-only platform support view and disables edits. Dashboard header says Managing clinic. In the narrow support view the bottom navigation is Clinics, Plans, Billing and Dashboard, rather than the owner's Inbox/Calendar/Settings destinations.

Likely thought — “Am I acting as this client? Why do controls differ between screens? How do I get back to their inbox?”

Recommendation — persistent Viewing business · Read-only banner, a clear return-to-platform action and a visible business subnavigation while inspecting a client.

Acceptance — admin can identify role, business and permitted actions on every support screen.

### U08 — Medium — Destructive lifecycle actions compete with ordinary setup

Directory exposes Delete and restore records beside Add business. Selected business exposes Suspend clinic and Mark inactive beside Open workspace. The difference between suspend and inactive is not explained in the visible detail area.

This review did not execute those operations or inspect their confirmation dialogs.

Recommendation — group lifecycle controls under Business actions, explain consequences before execution, and give Open workspace/setup actions stronger visual priority.

Acceptance — provider can distinguish suspension from inactivity before taking either action.

## Owner/client findings

### U09 — High — Availability is labelled configured when it offers no booking setup

Dashboard shows Booking availability, Owner approval required, Configured. Availability settings show no meeting types and no windows for any weekday. The settings copy explicitly says empty days are closed.

Likely loop — “It says configured, so why can nobody book?” → Calendar → no meetings → Settings → back to dashboard.

Recommendation — compute readiness from active meeting types and valid available hours, respecting inquiry-only mode. Show Add a meeting type or Set working hours as the actual next step.

Acceptance — an empty calendar policy cannot be labelled ready for booking.

### U10 — High — Active replies and disconnected WhatsApp contradict each other

Business profile says Business replies are active for this workspace. WhatsApp settings says Not connected. Dashboard says Connection needs attention.

Observed on the existing demo data. This does not prove the new activation API permits an unready connection. It proves the UI's persisted activation wording fails to communicate current operational readiness.

Recommendation — distinguish Replies enabled from WhatsApp connected. When disconnected, say replies are enabled but delivery is unavailable and link to connection recovery.

Acceptance — owner cannot mistake a saved activation flag for live messaging availability.

### U11 — High — Empty Inbox and Calendar do not lead the owner to setup

Inbox says No conversations yet and New WhatsApp conversations will appear here. Calendar says No meetings yet and Meeting requests and confirmed bookings will appear here.

In this account WhatsApp is disconnected and availability is empty, but neither empty state explains those prerequisites or provides a direct setup action.

Recommendation — use prerequisite-aware empty states. Offer Connect WhatsApp in Inbox and Configure availability in Calendar. Show a normal “waiting for customers” state only once setup is ready.

Acceptance — owner can identify and fix the blocker without repeatedly visiting unrelated screens.

### U12 — High — FAQ creation immediately produces a developer-style error

Clicking Add question creates an empty question and immediately displays Too small: expected string to have >=3 characters. The user has not yet attempted to save.

Likely thought — “Did adding the question fail? Which field is wrong?”

Recommendation — show field-specific guidance such as Enter a question with at least 3 characters, after blur or attempted publish. Associate the error with its field and focus the first invalid field when submitting.

Acceptance — adding a blank draft succeeds visibly and does not immediately show a technical error.

### U13 — Medium — Availability setup is long and repetitive

The form displays buffer before, buffer after, minimum notice, advance horizon, meeting types, then seven separate days each with Windows/Add window and Breaks/Add break, followed by closed dates.

Likely thought — “Do I need to fill every day? What does window mean? Can I repeat Monday's hours?”

Recommendation — use Working hours, day-open toggles, Copy to weekdays and collapsed advanced scheduling options. Explain buffers with a concrete time example. Keep the full policy available for users who need it.

Acceptance — a normal Monday–Friday schedule can be configured without repeating the same start/end entry five times.

### U14 — Medium — Timezone controls are inconsistent and technical

Add business provides a timezone dropdown. Owner profile asks for a text value such as Asia/Kolkata. Availability instructs the owner to change timezone in Business profile.

Likely loop — Calendar → Availability → Profile → manually type an IANA identifier → return.

Recommendation — use the same searchable human-readable timezone control, and offer a direct link from availability to that field with context preserved.

Acceptance — owner can choose their region without knowing an identifier and return to the original task.

### U15 — Medium — Save and publish semantics are inconsistent

Profile uses Save profile, availability uses Save availability and FAQ uses Publish answers. All can say Everything is up to date. The profile's active-replies statement and FAQ live preview do not communicate whether external delivery is operational.

Recommendation — explain that publishing updates saved replies, while connected WhatsApp and activation determine delivery. Show last saved/published state and pending edits consistently.

Acceptance — owner can tell draft, saved, enabled and connected states apart without inferring from button labels.

### U16 — Medium — Login and verification language creates competing entry paths

Login offers Sign in securely, Create an account, Forgot password and Resend owner activation. It describes an email or login ID.

Likely thought for a new client — “Should I create an account or activate one? What is a login ID? Did my provider already create me?”

Recommendation — make email the primary business-owner label, rename activation resend to Resend verification email and give a short explanation for provider-created accounts. Keep alternate login support where required.

Acceptance — an invited/provisioned owner and a self-registering owner can each choose the correct action on first visit.

### U17 — Low — Customer copy implies a team in a single-owner product

The default unmatched-question answer says our team can reply here. The preview also always presents Meetings & timings, Our services, Business information and Talk to owner.

Recommendation — use the business owner or neutral business wording, and make the preview reflect configured optional capabilities and published data.

Acceptance — the owner understands the preview is an accurate representation of their configured business.

### U18 — Medium — Dashboard repeats destinations while setup guidance comes later

The dashboard has Business settings, Open inbox and Meetings in the hero, clickable metric cards, View calendar, Review all, another Open inbox and a readiness section later in the page.

This is not evidence that all repeated shortcuts are harmful. The observed issue is that the first screen gives many navigation choices before a new owner sees the specific setup blocker.

Recommendation — prioritize a single next-step setup card for incomplete accounts. Keep the operational dashboard for ready accounts, with shortcuts ranked by task frequency.

Acceptance — first-time owner can state the next required action from the initial viewport.

## Repeated confusion loops to eliminate

| Journey                 | Current observed ingredients                 | Predicted repeated detour       | Proposed direct path                                     |
| ----------------------- | -------------------------------------------- | ------------------------------- | -------------------------------------------------------- |
| Start selling a plan    | Billing disabled until plan exists           | Billing ↔ Plans                 | Create plan CTA with return to selected business         |
| Enable customer booking | Configured badge with empty policy           | Dashboard ↔ Calendar ↔ Settings | Specific missing-type/hours checklist                    |
| Receive first chat      | Empty Inbox while disconnected               | Inbox ↔ WhatsApp settings       | Connect WhatsApp action in empty state                   |
| Recover Meta setup      | Platform misconfiguration plus Try again     | Repeated retry                  | Identify responsible provider and missing setup category |
| Publish first FAQ       | Technical error on blank draft               | Add/remove/re-add question      | Inline guidance and validation after interaction         |
| Adjust timezone         | Text identifier in another section           | Availability ↔ Profile          | Shared picker and direct return link                     |
| Support a client        | Admin global nav mixed with business content | All clinics ↔ Workspace         | Persistent role banner and business subnavigation        |

## What worked well in the inspected UI

- Owner narrow-screen navigation has four recognizable destinations, Dashboard, Inbox, Calendar and Settings.
- Desktop settings provide a separate section list with short descriptions.
- Read-only support is explicitly indicated in Settings and edit controls are disabled there.
- FAQ preview is visible alongside the desktop form.
- Unsaved changes are protected when switching settings sections. After adding an empty question and selecting Availability, Leave without saving appeared with Cancel and Discard changes. Discard returned to Availability.
- Loading indicators and refresh controls are visible, rather than silently displaying missing data.
- Billing explicitly states that recording a payment does not automatically extend or reactivate a subscription.
- Public contact fields explain that optional details can be kept private.

## Proposed interface flow

Admin starts with Businesses and a per-business setup checklist. The checklist links owner verification, subscription, WhatsApp readiness and client configuration, with a clear responsible person for each blocker. Plans uses business-facing features and ordinary currency amounts. Support mode retains a visible read-only role marker.

Client starts with Complete your setup while prerequisites are missing. Profile → optional booking → replies → WhatsApp → test readiness should each have one next action. After setup, Dashboard prioritizes conversations needing reply, pending decisions and failures. Empty states continue to link to the relevant fix when a dependency later breaks.

This is a design recommendation, not approval to make commercial policy decisions or change permissions.

## Fix order and verification

1. U09/U10 readiness truth and U11 actionable empty states.
2. U01/U02 business terminology and correct plan presentation.
3. U03 pricing input and U04 prerequisite navigation.
4. U06 owner/admin responsibility for Meta failure.
5. U12 friendly field-level errors.
6. U07 support context and U08 lifecycle clarity.
7. U13–U18 setup efficiency and consistent wording.

For each fix, verify the same admin/owner journey at narrow and desktop widths. Ask a representative user to complete setup without coaching and record wrong turns, repeated navigation, incorrect interpretations and time to recover. This audit predicts confusion from observed UI; it does not claim measured abandonment rates or satisfaction scores.

## Limits and remaining scenarios

Populated chats, lead details, confirmed/pending meetings, actual payment entries and connected Meta/template screens were not exercised because the inspected account had no such data and live Meta configuration was unavailable. Failed-save network behavior, a full keyboard/screen-reader audit, all responsive breakpoints and real-client usability sessions remain unverified. The report does not certify the full application or infer that every user will be confused. Findings above identify concrete observed screens and the reason each can create confusion.
