# Comprehensive UI Visual Affordance, Search Bars, Date Collision & Clickability Audit

**Target**: `apps/admin` (Clinic Receptionist Admin Workspace & Patient Portal)
**Date**: October 7, 2026
**Focus**: Root cause analysis of the 4 visual defect categories identified in real user screenshots across all workspace pages.

**Remediation status**: Implemented in the current worktree on October 7, 2026.
The shared button variants, toolbar/search alignment, date spacing, explicit row
actions, static-status presentation, Inbox hierarchy, Settings actions, and
patient portal cancellation hierarchy are covered by Admin lint, typecheck,
177 unit/component tests, a production build, the Chromium journey suite, and
the Edge navigation-boundary check. Firefox and WebKit could not launch on this
Windows host; details are recorded in `docs/IMPLEMENTATION_STATUS.md`.

---

## Table of Contents

1. [Executive Summary & Direct Anomaly Verification](#1-executive-summary--direct-anomaly-verification)
2. [Category 1: Buttons That Do Not Look Like Buttons (Naked Text & Underlined Actions)](#2-category-1-buttons-that-do-not-look-like-buttons)
   - [2.1 The Missing `.secondary-action-button` Bug (19 Broken Buttons Across 5 Workspaces)](#21-the-missing-secondary-action-button-bug)
   - [2.2 Unstyled Doctor Self Actions in Mobile & Desktop Tables](#22-unstyled-doctor-self-actions)
   - [2.3 The `.plain-button` Anti-Pattern (Underlined Links Instead of Buttons)](#23-the-plain-button-anti-pattern)
   - [2.4 Bare Action Buttons Without Any CSS Class Names](#24-bare-action-buttons-without-any-css-class-names)
3. [Category 2: Search Bar Misalignment, Inconsistent Heights & Toolbar Collapses](#3-category-2-search-bar-misalignment-inconsistent-heights--toolbar-collapses)
   - [3.1 Appointments Toolbar Grid Column Overflow & Sunken Search Input](#31-appointments-toolbar-grid-column-overflow--sunken-search-input)
   - [3.2 Doctors Workspace Sunken Search Bar](#32-doctors-workspace-sunken-search-bar)
   - [3.3 Comprehensive Search Bar Disparity Matrix Across All Workspaces](#33-comprehensive-search-bar-disparity-matrix)
4. [Category 3: Date View Collisions, Touching Elements & Broken Vertical Rhythm](#4-category-3-date-view-collisions-touching-elements--broken-vertical-rhythm)
   - [4.1 Dashboard: Date Controls Physically Touching "Needs Staff Now" Metric Card](#41-dashboard-date-controls-physically-touching-needs-staff-now-card)
   - [4.2 Appointments: Date Navigator Colliding with Orphaned Refresh Button](#42-appointments-date-navigator-colliding-with-orphaned-refresh-button)
   - [4.3 Platform Billing: Dual Date Input Crowding & Calendar Icon Clipping](#43-platform-billing-dual-date-input-crowding)
5. [Category 4: Ambiguous Affordance & Alignment of Clickable Elements](#5-category-4-ambiguous-affordance--alignment-of-clickable-elements)
   - [5.1 Patients Directory: Dead Table Rows with Single Text Cell Clickability](#51-patients-directory-dead-table-rows)
   - [5.2 Services Directory: Tiny Underlined Green Text Link as Sole Row Action](#52-services-directory-tiny-underlined-green-text-link)
   - [5.3 Doctors Workspace: Definition Lists Mimicking Clickable Filter Tiles](#53-doctors-workspace-definition-lists-mimicking-clickable-tiles)
   - [5.4 Doctor Self-Workspace: Fake Filter Pills](#54-doctor-self-workspace-fake-filter-pills)
   - [5.5 Dashboard: Outcomes Static Divs vs. Priority Metric Card Buttons](#55-dashboard-outcomes-static-divs-vs-metric-card-buttons)
   - [5.6 Platform Plans: Success Alert Banners Masquerading as Toggle Buttons](#56-platform-plans-success-alert-banners-masquerading-as-toggle-buttons)
   - [5.7 Platform Clinics: Setup Status Steps Mimicking Actionable Cards](#57-platform-clinics-setup-status-steps-mimicking-actionable-cards)
   - [5.8 WhatsApp Inbox: Low-Contrast Filter Tabs Blending into Topbar](#58-whatsapp-inbox-low-contrast-filter-tabs)
6. [Master Page-by-Page Defect Matrix](#6-master-page-by-page-defect-matrix)
7. [Exact Code Fixes & Remediation Blueprint](#7-exact-code-fixes--remediation-blueprint)

---

## 1. Executive Summary & Direct Anomaly Verification

The 3 user screenshots illustrate four fundamental visual bugs present across the application:

1. **Screenshot 2 (Clinics / Provider Workspace)**: "Suspend clinic" and "Mark inactive" appear as naked, unbordered body text next to the green "Open workspace" button.
   - **Root Cause**: Developers applied `className="secondary-action-button"`, but `.secondary-action-button` **does not exist in any CSS file**. The browser reset strips all borders, backgrounds, and padding.
2. **Screenshot 1 (Appointments Workspace)**: The Search bar looks sunken, squeezed, and misaligned, while the "Refresh" button sits isolated on a second row.
   - **Root Cause**: The toolbar grid defines only 5 columns for 6 children, ejecting Refresh to row 2. The search bar has no `min-height` while neighboring selects have stacked labels and `2.55rem` height, sinking the search bar by ~26px.
3. **Screenshot 3 (Dashboard Workspace)**: The "Date" input and "Today" / "Refresh" buttons physically touch the top border of the "Needs staff now" card.
   - **Root Cause**: `.page-heading` has `margin-bottom: 0`, and `.metric-grid` has `margin-top: 0`. With `align-items: flex-end`, the bottom edge of the date controls sits at 0px distance from the top border of card 4.
4. **Clickable Things Look Non-Clickable (and vice-versa)**: Table rows cannot be clicked, crucial actions are styled as faint underlined links, and static summary cards use pill styling that makes them look like interactive filters.

---

## 2. Category 1: Buttons That Do Not Look Like Buttons

### 2.1 The Missing `.secondary-action-button` Bug

In `globals.css`, the design system defines `.secondary-button`, `.primary-action-button`, and `.danger-button`. However, developers wrote `className="secondary-action-button"` across 5 workspace files. Because this class has **zero CSS definitions**, all 19 buttons render as unbordered, plain floating text:

1. [`apps/admin/components/platform-workspace.tsx:475`](apps/admin/components/platform-workspace.tsx#L475): `<button className="secondary-action-button">Suspend clinic</button>`
2. [`apps/admin/components/platform-workspace.tsx:485`](apps/admin/components/platform-workspace.tsx#L485): `<button className="secondary-action-button">Mark inactive</button>`
3. [`apps/admin/components/platform-workspace.tsx:497`](apps/admin/components/platform-workspace.tsx#L497): `<button className="secondary-action-button">Reactivate clinic</button>`
4. [`apps/admin/components/platform-workspace.tsx:580`](apps/admin/components/platform-workspace.tsx#L580): `<button className="secondary-action-button">Cancel</button>`
5. [`apps/admin/components/platform-workspace.tsx:617`](apps/admin/components/platform-workspace.tsx#L617): `<button className="secondary-action-button">Edit email</button>`
6. [`apps/admin/components/platform-workspace.tsx:630`](apps/admin/components/platform-workspace.tsx#L630): `<button className="secondary-action-button">Retry invitation</button>`
7. [`apps/admin/components/platform-plans-workspace.tsx:632`](apps/admin/components/platform-plans-workspace.tsx#L632): `<button className="secondary-action-button">Close editor</button>`
8. [`apps/admin/components/platform-plans-workspace.tsx:734`](apps/admin/components/platform-plans-workspace.tsx#L734): `<button className="secondary-action-button">Create new version</button>`
9. [`apps/admin/components/platform-plans-workspace.tsx:745`](apps/admin/components/platform-plans-workspace.tsx#L745): `<button className="secondary-action-button"><Pencil size={16} /> Edit</button>`
10. [`apps/admin/components/platform-plans-workspace.tsx:754`](apps/admin/components/platform-plans-workspace.tsx#L754): `<button className="secondary-action-button">Archive</button>`
11. [`apps/admin/components/platform-billing-workspace.tsx:431`](apps/admin/components/platform-billing-workspace.tsx#L431): `<button className="secondary-action-button"><ReceiptText size={17} /> Refresh billing</button>` (icon stacks above text due to missing button flex layout)
12. [`apps/admin/components/platform-billing-workspace.tsx:802`](apps/admin/components/platform-billing-workspace.tsx#L802): `<button className="secondary-action-button"><CirclePlus size={17} /> Record payment</button>` (icon stacks vertically)
13. [`apps/admin/components/platform-billing-workspace.tsx:989`](apps/admin/components/platform-billing-workspace.tsx#L989): `<button className="secondary-action-button">Cancel payment recording</button>`
14. [`apps/admin/components/platform-billing-workspace.tsx:1146`](apps/admin/components/platform-billing-workspace.tsx#L1146): `<button className="secondary-action-button">Clear filters</button>`
15. [`apps/admin/components/clinic-workspace.tsx:1524`](apps/admin/components/clinic-workspace.tsx#L1524): `<button className="secondary-action-button">Forgot password?</button>`
16. [`apps/admin/components/clinic-workspace.tsx:1535`](apps/admin/components/clinic-workspace.tsx#L1535): `<button className="secondary-action-button">Resend owner activation</button>`
17. [`apps/admin/components/clinic-workspace.tsx:1549`](apps/admin/components/clinic-workspace.tsx#L1549): `<button className="secondary-action-button">Back to sign in</button>`
18. [`apps/admin/components/clinic-workspace.tsx:1684`](apps/admin/components/clinic-workspace.tsx#L1684): `<button className="secondary-action-button">Sign out</button>`
19. [`apps/admin/components/whatsapp-embedded-signup.tsx:253`](apps/admin/components/whatsapp-embedded-signup.tsx#L253): `<button className="secondary-action-button"><RefreshCw size={16} /> Refresh status</button>`

### 2.2 Unstyled Doctor Self Actions in Mobile & Desktop Tables

In [`doctor-self-workspace.tsx:482–502`](apps/admin/components/doctor-self-workspace.tsx#L482-L502) (mobile) and [`lines 534–554`](apps/admin/components/doctor-self-workspace.tsx#L534-L554) (desktop):

```tsx
<div className="doctor-self-appointment-actions-v2">
  <button disabled={actionState.status === 'pending'} type="button" onClick={...}>Complete</button>
  <button disabled={actionState.status === 'pending'} type="button" onClick={...}>No-show</button>
</div>
```

Neither `.doctor-self-appointment-actions-v2` nor the `<button>` tags have any CSS rules. They render as raw unstyled inline words with no button chrome.

### 2.3 The `.plain-button` Anti-Pattern (Underlined Links Instead of Buttons)

In `globals.css:2884`, `.plain-button` applies: `border: 0; background: transparent; color: var(--muted); cursor: pointer; text-decoration: underline;`.
Critical operational actions are wrongly styled with this class:

- **Inbox "Return to bot" ([`inbox-thread.tsx:282, 378`](apps/admin/components/inbox/inbox-thread.tsx#L282-L292)):** Switches live chat back to automated WhatsApp bot handling, but appears as a tiny faint underlined footnote.
- **Services "Manage" ([`services-workspace.tsx:382`](apps/admin/components/services-workspace.tsx#L382)):** `<button className="plain-button service-row-action-v2">Manage</button>` renders as an underlined green text link in the table cell instead of a button.
- **Staff Access Table ([`settings-staff.tsx:246, 257`](apps/admin/components/settings/settings-staff.tsx#L246-L257)):** "Reset password" and "Deactivate" are `.plain-button`, while "Reactivate" in the same cell is a fully styled `.secondary-button compact`.
- **Settings Save Bar ([`settings-ui.tsx:150`](apps/admin/components/settings/settings-ui.tsx#L150)):** The "Discard" button next to "Save changes" is `.plain-button`.

### 2.4 Bare Action Buttons Without Any CSS Class Names

- **Appointments Empty Day Card ([`appointment-workbench.tsx:88`](apps/admin/components/appointments/appointment-workbench.tsx#L88)):** "Book appointment" button has no class. CSS (`.doctor-day-empty button`) sets `border: 0; background: transparent; color: var(--accent); font-weight: 760;`. It renders as an unbordered bare green link in the center of the card.
- **Dashboard Panel Headers ([`dashboard-workspace.tsx:463`](apps/admin/components/dashboard-workspace.tsx#L463)):** "View schedule" and "Open inbox" buttons have no class. CSS (`.panel-heading button`) renders them as unbordered naked green text.
- **Doctor Leave Exceptions ([`doctor-leave-panel.tsx:360`](apps/admin/components/doctors/doctor-leave-panel.tsx#L360)):** `<button className="text-danger">Remove</button>` renders as an unstyled red word.
- **Patient Portal Cancellation ([`portal-actions.tsx:270–280`](apps/admin/components/patient-portal/portal-actions.tsx#L270-L280)):** Both "Yes, cancel" and "Keep appointment" use generic `.portal-flow button` (green border, green text), with zero danger affordance on cancellation.

---

## 3. Category 2: Search Bar Misalignment, Inconsistent Heights & Toolbar Collapses

### 3.1 Appointments Toolbar Grid Column Overflow & Sunken Search Input

In [`appointments-page-v2.tsx:495–642`](apps/admin/components/appointments-page-v2.tsx#L495-L642), the toolbar contains 6 direct children:

1. `<div className="date-navigator">`
2. `<div className="view-segmented">`
3. `<label className="appointments-board-search">`
4. `<label className="appointments-compact-filter">` (Doctor)
5. `<label className="appointments-compact-filter">` (Status)
6. `<button className="refresh-button appointments-refresh">`

In [`appointments-architecture.css:164–176`](apps/admin/app/appointments-architecture.css#L164-L176):

```css
.appointments-v2-toolbar {
  display: grid;
  grid-template-columns:
    auto auto minmax(10rem, 0.75fr) minmax(10rem, 0.7fr)
    auto;
  align-items: end;
  gap: 0.7rem;
}
```

**Two direct visual defects result:**

1. **Grid Column Overflow**: `grid-template-columns` defines only **5 columns**. The 6th child (Refresh button) is ejected to Row 2, Column 1, sitting stranded underneath the Date Navigator.
2. **Sunken Search Input**: `.appointments-board-search` in `appointments-unified.css:100–109` has **no `min-height` defined** (total height ~2rem / 32px). The neighboring Doctor and Status filters use stacked top labels (`<span>Doctor</span>` + `<select min-height: 2.55rem>`), giving them a total height of ~3.7rem (58px). With `align-items: end`, the search input is bottom-aligned, leaving an awkward **~26px empty gap above the search input**.

### 3.2 Doctors Workspace Sunken Search Bar

In [`doctors-architecture.css:10–20`](apps/admin/app/doctors-architecture.css#L10-L20):

- `.doctor-search-v2` has an invisible label (`<span className="sr-only">Search doctors</span>`) and `min-height: 2.7rem`.
- `.doctor-filter-v2` has a visible stacked label (`<span>Status</span>`) above `<select min-height: 2.7rem>`, producing a total height of ~4.2rem.
- Because `align-items: end` is active, the search bar sits sunken by **~1.5rem (24px)** below the top line of the Status filter.

### 3.3 Comprehensive Search Bar Disparity Matrix

| Workspace            | Component File                 | CSS Selector                 | Min-Height       | Radius    | Label Pattern         | Enclosing Card?                    |
| -------------------- | ------------------------------ | ---------------------------- | ---------------- | --------- | --------------------- | ---------------------------------- |
| **Appointments**     | `appointments-page-v2.tsx:562` | `.appointments-board-search` | Unset (~2.0rem)  | `0.62rem` | `sr-only` (Invisible) | Yes (`.appointments-v2-toolbar`)   |
| **Doctors**          | `doctors-workspace.tsx:171`    | `.doctor-search-v2`          | `2.7rem`         | `0.7rem`  | `sr-only` (Invisible) | Yes (`.doctors-toolbar-v2`)        |
| **Services**         | `services-workspace.tsx:210`   | `.services-search-v2`        | `2.55rem`        | `0.6rem`  | `sr-only` (Invisible) | Yes (`.services-toolbar-v2`)       |
| **Patients**         | `patients-workspace.tsx:165`   | `.patients-search-field`     | `2.75rem`        | `0.7rem`  | `sr-only` (Invisible) | **No (Naked on page background)**  |
| **Inbox**            | `inbox-workspace-v2.tsx:624`   | `.inbox-v2-search`           | `2.35rem`        | `0.65rem` | `sr-only` (Invisible) | Topbar grid (`minmax(15rem, 1fr)`) |
| **Platform Clinics** | `platform-workspace.tsx:390`   | `.platform-clinic-search`    | `2.6rem` (input) | `0.65rem` | `sr-only` (Invisible) | Sidebar panel                      |

---

## 4. Category 3: Date View Collisions, Touching Elements & Broken Vertical Rhythm

### 4.1 Dashboard: Date Controls Physically Touching "Needs Staff Now" Metric Card

- **DOM Structure ([`dashboard-workspace.tsx:143–192`](apps/admin/components/dashboard-workspace.tsx#L143-L192)):**
  ```tsx
  <div className="workspace-content dashboard-workspace">
    <section className="page-heading dashboard-heading">
      <div>...title & paragraph...</div>
      <div className="dashboard-date-actions">
        <button className="secondary-button">Today</button>
        <label><span>Date</span><input type="date" value={date} /></label>
        <button className="refresh-button">Refresh</button>
      </div>
    </section>
    <DashboardContent ...> // Renders .metric-grid
  ```
- **CSS Spacing Defect:**
  - In `globals.css:887`, `.workspace-content` has no flex gap.
  - In `globals.css:893`, `.page-heading` has **`margin-bottom: 0`**.
  - In `globals.css:2214`, `.metric-grid` has **`margin-top: 0`**.
  - `.metric-grid` is a 4-column grid (`repeat(4, minmax(7rem, 1fr))`). Column 4 is the **"Needs staff now"** card.
  - In `globals.css:2187–2195`, `.dashboard-heading` uses `align-items: flex-end`, positioning `.dashboard-date-actions` at the bottom edge of `.page-heading` directly above Column 4.
- **Visual Failure**: With zero vertical margin between `.page-heading` and `.metric-grid`, the bottom border of the Date input and the Refresh button **physically touches the top border of the "Needs staff now" card**.
- In `.dashboard-date-actions`, "Today" and "Refresh" have no labels, while "Date" has `<span>Date</span>`. With `align-items: flex-end`, "Today" and "Refresh" drop lower, creating an uneven jagged baseline.

### 4.2 Appointments: Date Navigator Colliding with Orphaned Refresh Button

Due to the 5-column grid constraint in `appointments-architecture.css:164–176`, the Refresh button is ejected to Row 2, directly underneath `<div className="date-navigator">`, colliding vertically with only `0.7rem` of unbuffered space and creating an asymmetrical orphaned button.

### 4.3 Platform Billing: Dual Date Input Crowding

In `platform-billing-workspace.tsx:677–705` ("Starts on" / "Ends on") and lines 927–955 ("Period from" / "Period to"), two adjacent date inputs in a tight 2-column grid lack horizontal breathing room and calendar glyph padding compensation, causing text to crowd against browser calendar icons.

---

## 5. Category 4: Ambiguous Affordance & Alignment of Clickable Elements

### 5.1 Patients Directory: Dead Table Rows

In [`patients-workspace.tsx:337–362`](apps/admin/components/patients-workspace.tsx#L337-L362):

- **Only Cell 1 (Patient Name)** contains `<button className="patient-row-action">`.
- Cells 2 through 6 (Phone, Next appointment, Last visit, Appointment count, Status badge) are plain `<td>` elements with static text.
- There is no click handler on `<tr>`. Clicking anywhere on the row outside the name text does nothing.
- There is no chevron or "Manage" button, and `.patient-row-action` has `border: 0; background: transparent; color: inherit; font: inherit;`, so the patient name does not even look clickable.

### 5.2 Services Directory: Tiny Underlined Green Text Link as Sole Row Action

In [`services-workspace.tsx:380–390`](apps/admin/components/services-workspace.tsx#L380-L390):

- Table rows are non-clickable.
- The sole interactive element is a tiny green underlined word `<button className="plain-button service-row-action-v2">Manage</button>` at the far right.
- It fails standard button affordance and requires precise clicking on a small text target.

### 5.3 Doctors Workspace: Definition Lists Mimicking Clickable Filter Tiles

In [`doctors-workspace.tsx:351–364`](apps/admin/components/doctors-workspace.tsx#L351-L364):

- Doctor cards render `<dl className="doctor-facts-v2"><div><dt>Services</dt><dd>1</dd></div><div><dt>Working hours</dt><dd>Custom hours</dd></div></dl>`.
- Styled with `padding: 0.7rem; border-radius: 0.7rem; background: var(--surface-quiet);`, they appear identical to filter pills or interactive tab tiles, but are completely non-interactive.

### 5.4 Doctor Self-Workspace: Fake Filter Pills

In [`doctor-self-workspace.tsx:278–302`](apps/admin/components/doctor-self-workspace.tsx#L278-L302):

- The header renders pills: `0 appointments`, `0 upcoming`, `0 completed`.
- Styled inside `.settings-v2-staff-summary`, they look like tab filters to toggle between upcoming and completed appointments, but they are static `<span>` elements.

### 5.5 Dashboard: Outcomes Static Divs vs. Priority Metric Card Buttons

In [`dashboard-workspace.tsx:287–309`](apps/admin/components/dashboard-workspace.tsx#L287-L309):

- The top 4 cards ("Appointments that day", "Confirmed that day", "Pending that day", "Needs staff now") are all interactive `<button className="metric-card...">`.
- Directly underneath them, "Day outcomes" renders 3 identical stat boxes: `0 Completed`, `0 Cancelled`, `0 No-show`.
- These outcome boxes are static `<div>` elements. Users expecting them to filter or open appointment lists find them unresponsive.

### 5.6 Platform Plans: Alert Banners Masquerading as Toggle Buttons

In [`platform-plans-workspace.tsx:828–832`](apps/admin/components/platform-plans-workspace.tsx#L828-L832):

- 13 plan features are rendered inside `.form-grid` using `className="success-banner"`.
- In `globals.css:1164`, `.success-banner` provides a green background, dark green bold text, and `border-radius: 0.62rem`.
- They visually mimic large clickable toggle buttons, but are purely read-only `<span>` elements.

### 5.7 Platform Clinics: Setup Status Steps Mimicking Actionable Cards

In [`provider-message-setup.tsx:621–633`](apps/admin/components/provider-message-setup.tsx#L621-L633):

- Steps 1–4 ("WhatsApp connection", "Appointment confirmations", "Appointment reminders", "Staff follow-up") are rendered with step numbers, borders, status pills (`Not connected`, `Locked`), and descriptions.
- They visually imitate an interactive setup wizard, but are non-clickable `<article>` elements.

### 5.8 WhatsApp Inbox: Low-Contrast Filter Tabs

In [`inbox-workspace-v2.tsx:636–655`](apps/admin/components/inbox-workspace-v2.tsx#L636-L655):

- The filter tab container `.inbox-v2-filter-tabs` has a white background on a white topbar.
- Active filters use a white background with a subtle shadow, while inactive filters have transparent backgrounds with muted text.
- There are no pill boundaries or clear track borders, making filters look like scattered plain text words.

---

## 6. Master Page-by-Page Defect Matrix

| Page / Workspace                                        | Defect 1: Button Looks Like Text                                                                                                                                         | Defect 2: Search Bar Misalignment / Sizing                                                                                              | Defect 3: Date View Collision / Touching                                                                                                        | Defect 4: Ambiguous Affordance / Alignment                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Platform Clinics** (`platform-workspace.tsx`)         | "Suspend clinic" (L475), "Mark inactive" (L485), "Reactivate clinic" (L497), "Edit email" (L617), "Retry invitation" (L630) use non-existent `.secondary-action-button`. | `.platform-clinic-search` has unique grid layout (`platform-setup.css:117`) and `2.6rem` height.                                        | Clinic card metadata dates lack container padding.                                                                                              | Steps 1–4 (`provider-message-setup.tsx:621`) look like clickable setup cards but are static `<article>`. |
| **Platform Plans** (`platform-plans-workspace.tsx`)     | "Close editor" (L632), "Create new version" (L734), "Edit" (L745), "Archive" (L754) use non-existent `.secondary-action-button`.                                         | Plan search input has no clear button; height `2.55rem` differs from others.                                                            | N/A                                                                                                                                             | 13 features (L829) use `.success-banner`, looking like clickable toggle buttons.                         |
| **Platform Billing** (`platform-billing-workspace.tsx`) | "Refresh billing" (L431), "Record payment" (L802), "Cancel payment" (L989), "Clear filters" (L1146) use `.secondary-action-button` (icons stack above text).             | Table search input lacks top label; padding inconsistent.                                                                               | "Starts on" & "Ends on" (L681, 696) touch grid borders; "Period from/to" tight.                                                                 | Table rows lack row clickability and chevrons.                                                           |
| **Dashboard** (`dashboard-workspace.tsx`)               | "View schedule" and "Open inbox" panel headers (L463) have no class; `.panel-heading button` strips all borders/backgrounds.                                             | N/A                                                                                                                                     | **`dashboard-date-actions` physically touches top border of "Needs staff now" card** (`0px` margin between `.page-heading` and `.metric-grid`). | Outcome cards ("0 Completed", "0 Cancelled", "0 No-show") look like filter buttons but are static divs.  |
| **Appointments** (`appointments-page-v2.tsx`)           | Empty day "Book appointment" (`appointment-workbench.tsx:88`) has no class; styled as bare green link. Doctor header `+` has no label.                                   | **5-column grid has 6 items, booting Refresh to row 2. Search input has no min-height; sits sunken ~26px below Doctor/Status filters.** | Orphaned Refresh button collides underneath date navigator (`0.7rem` gap).                                                                      | Doctor section header `+` button is tiny and icon-only.                                                  |
| **Doctors** (`doctors-workspace.tsx`)                   | Leave exception "Remove" (`doctor-leave-panel.tsx:360`) uses `.text-danger` without button frame.                                                                        | **Search input sunken ~24px; Status select has top label while Search has no label.**                                                   | Leave exceptions date picker (L237) lacks field margin.                                                                                         | Stat boxes ("Services 1", "Working hours") look like clickable pills/tabs.                               |
| **Doctor Self** (`doctor-self-workspace.tsx`)           | **"Complete" & "No-show" buttons in both mobile (L482) and desktop (L534) use non-existent `.doctor-self-appointment-actions-v2` (unstyled text).**                      | N/A                                                                                                                                     | "My Day" date subtitle is unstyled string.                                                                                                      | Stat pills ("0 upcoming", "0 completed") look like clickable filters; patient table has no actions.      |
| **Services** (`services-workspace.tsx`)                 | **"Manage" action in table (L382) is `.plain-button` (underlined green link).**                                                                                          | Toolbar is flex `align-items: center` with inline Status label (inconsistent with Doctors/Appointments).                                | N/A                                                                                                                                             | Table rows not clickable; users must click tiny green "Manage" word.                                     |
| **Patients** (`patients-workspace.tsx`)                 | Patient row action button (L343) has unstyled text appearance (`border: 0; background: transparent;`).                                                                   | Standalone search field has no containing toolbar card; height `2.75rem`.                                                               | N/A                                                                                                                                             | **Only Name cell is clickable; phone/date/count/status cells are dead space without chevrons.**          |
| **Inbox** (`inbox-workspace-v2.tsx`)                    | **"Return to bot" (L282, 378) is `.plain-button` (plain underlined text).**                                                                                              | Search input stretches across entire screen (`minmax(15rem, 1fr)`) with no max width; height `2.35rem`.                                 | N/A                                                                                                                                             | Filter tabs look like unstyled words; chat header lacks action hierarchy.                                |
| **Settings** (`settings-workspace-v2.tsx`)              | Save bar "Discard" (`settings-ui.tsx:150`) is `.plain-button`. Staff "Reset password" & "Deactivate" (`settings-staff.tsx:246`) are `.plain-button`.                     | N/A                                                                                                                                     | Opening hours & date exception pickers crowded against column borders.                                                                          | Setup checklist rows are full `<button>` with unstyled `<b>Ready</b>` text.                              |
| **Patient Portal** (`patient-portal.tsx`)               | "Yes, cancel" and "Keep appointment" (`portal-actions.tsx:270–280`) share identical green outline styles without danger hierarchy.                                       | N/A                                                                                                                                     | Reschedule date picker (`portal-actions.tsx:297`) lacks container card.                                                                         | Sign out / back actions look like plain text links.                                                      |

---

## 7. Exact Code Fixes & Remediation Blueprint

### Fix 1: Define `.secondary-action-button` Globally (Instant Fix for 19 Broken Buttons)

In [`apps/admin/app/globals.css:1285`](apps/admin/app/globals.css#L1285):

```css
.secondary-button,
.secondary-action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-height: 2.55rem;
  padding: 0.55rem 0.95rem;
  border: 1px solid var(--line);
  border-radius: 0.65rem;
  background: white;
  color: var(--ink);
  font-weight: 760;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(23, 53, 47, 0.05);
  transition: all 120ms ease-out;
  white-space: nowrap;
}

.secondary-button:hover,
.secondary-action-button:hover {
  background: #f7faf9;
  border-color: #c2d6ce;
  color: var(--accent);
}
```

### Fix 2: Expand Appointments Toolbar Grid to 6 Columns & Equalize Heights

In [`apps/admin/app/appointments-architecture.css:164–176`](apps/admin/app/appointments-architecture.css#L164-L176):

```css
.appointments-v2-toolbar {
  display: grid;
  grid-template-columns:
    auto auto minmax(11rem, 1fr) minmax(9rem, 0.75fr)
    auto auto; /* 6 columns for 6 children */
  align-items: end;
  gap: 0.7rem;
}

.appointments-board-search {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.55rem; /* Matches Doctor and Status select heights */
  padding: 0 0.75rem;
  border: 1px solid var(--line);
  border-radius: 0.65rem;
  background: #fbfdfc;
}
```

### Fix 3: Add Vertical Rhythm Between Dashboard Header and Metric Grid

In [`apps/admin/app/globals.css:2187–2195`](apps/admin/app/globals.css#L2187-L2195):

```css
.dashboard-heading {
  align-items: flex-end;
  margin-bottom: 1.5rem; /* Eliminates collision with "Needs staff now" card */
}

.dashboard-date-actions {
  display: flex;
  align-items: flex-end;
  gap: 0.75rem;
}

.dashboard-date-actions label {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
```

### Fix 4: Universal Table Row Hover & Click Affordance

In `globals.css`:

```css
/* Interactive Table Row Standardization */
.table-interactive tbody tr {
  cursor: pointer;
  transition: background-color 100ms ease;
}
.table-interactive tbody tr:hover {
  background-color: rgba(23, 53, 47, 0.035);
}
.table-interactive tbody tr:active {
  background-color: rgba(23, 53, 47, 0.07);
}
```
