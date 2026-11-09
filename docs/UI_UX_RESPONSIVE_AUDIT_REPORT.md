# Comprehensive UI/UX, Responsive Layout & Design System Audit Report

**Target**: `apps/admin` (Clinic Receptionist Admin Workspace & Patient Portal)
**Date**: October 7, 2026
**Focus**: Mobile & Web Ergonomics, Padding/Margin Inconsistencies, Overlapping Elements, Scroll Clipping, Touch Targets, and Visual Hierarchy.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Global Layout & Shell Deficiencies](#2-global-layout--shell-deficiencies)
3. [Component & Workspace Layout Issues](#3-component--workspace-layout-issues)
   - [3.1 WhatsApp Inbox (Chat Stream, Composer & Responsive De-sync)](#31-whatsapp-inbox)
   - [3.2 Appointments & Booking Workbench](#32-appointments--booking-workbench)
   - [3.3 Doctor Directory & Working Hours Grid Collapse](#33-doctor-directory--working-hours-grid-collapse)
   - [3.4 Patients & Services Catalogs](#34-patients--services-catalogs)
   - [3.5 Authentication Screen Mobile Ergonomics](#35-authentication-screen-mobile-ergonomics)
   - [3.6 Patient Self-Service Portal](#36-patient-self-service-portal)
4. [Breakpoint Conflict & Cascade Leakage Analysis](#4-breakpoint-conflict--cascade-leakage-analysis)
5. [Blueprint: Making the UI Feel Superior](#5-blueprint-making-the-ui-feel-superior)
   - [5.1 Unified 4-Tier Semantic Breakpoints](#51-unified-4-tier-semantic-breakpoints)
   - [5.2 Mobile Bottom Sheets for All Drawers](#52-mobile-bottom-sheets-for-all-drawers)
   - [5.3 Touch Target & iOS Form Zoom Fixes](#53-touch-target--ios-form-zoom-fixes)
   - [5.4 True Backdrop Tap Dismissal](#54-true-backdrop-tap-dismissal)
   - [5.5 Mobile WhatsApp Inbox Viewport Lock](#55-mobile-whatsapp-inbox-viewport-lock)
   - [5.6 Micro-interactions & Tactile Feedback](#56-micro-interactions--tactile-feedback)
   - [5.7 Tabular Numerics & Ambient Elevation](#57-tabular-numerics--ambient-elevation)
6. [Prioritized Implementation Plan](#6-prioritized-implementation-plan)

---

## 1. Executive Summary

This deep audit evaluates the visual appeal, layout stability, responsive behavior, and ergonomic feel of `apps/admin` across mobile (< 768px), tablet (768px–1023px), and desktop (1024px+) viewports.

While the desktop foundation is functional, several critical visual defects degrade the user experience:

1. **The 64px Mobile Drawer Void**: Drawers shrink to `calc(100vw - 4rem)` on phones, creating an awkward gap on the left instead of rendering full-width or as a bottom sheet.
2. **Backdrop Trap**: Clicking the backdrop overlay outside drawers or modals does not dismiss them; users are forced to reach for small close buttons.
3. **The 761px–767px Breakpoint Dead Zone**: Mismatched media queries between shell (`767px`) and inbox (`760px`) break layouts on small tablets.
4. **Action Clipping in Scroll Containers**: Popover menus (like appointment actions) are trapped inside scrollable drawer bodies, cutting off action buttons.
5. **Mobile Login Page Shoving Inputs Below the Fold**: A large marketing banner pushes login inputs completely off-screen on smartphones.
6. **iOS Safari Form Zoom**: Sub-16px font sizes trigger unwanted viewport zooms on iPhones.

---

## 2. Global Layout & Shell Deficiencies

### Issue 1: 64px Void on Mobile Drawers

- **Location**: [`apps/admin/app/desktop-architecture.css:208`](apps/admin/app/desktop-architecture.css#L208)
- **Code**:
  ```css
  .desktop-drawer {
    width: min(32rem, calc(100vw - 4rem));
  }
  .desktop-drawer-wide {
    width: min(40rem, calc(100vw - 4rem));
  }
  ```
- **Defect**: On mobile viewports (e.g., iPhone 390px), `calc(100vw - 4rem)` renders the drawer at 326px with a 64px void on the left. The drawer is squished, form inputs wrap awkwardly, and the layout looks broken.
- **Superior Fix**: On `@media (max-width: 767px)`, convert all drawers into native bottom sheets with `width: 100vw; height: 92dvh; border-radius: 1.25rem 1.25rem 0 0;`.

---

### Issue 2: Modal Backdrop Does Not Dismiss on Tap

- **Location**: [`apps/admin/components/ui/modal-surface.tsx:119-141`](apps/admin/components/ui/modal-surface.tsx#L119-L141)
- **Defect**: The backdrop `div[data-modal-backdrop="true"]` has no `onClick` handler. Tapping outside the modal does nothing. Users are forced to hunt for tiny close buttons.
- **Superior Fix**: Add a backdrop click listener that compares `event.target === event.currentTarget` and invokes `onClose()`.

---

### Issue 3: Topbar Clinic Picker Micro Tap Target & iOS Zoom

- **Location**: [`apps/admin/app/shell-v2.css:291-298`](apps/admin/app/shell-v2.css#L291-L298)
- **Code**:
  ```css
  @media (max-width: 767px) {
    .desktop-clinic-picker select {
      max-width: 12rem;
      min-height: 1.75rem; /* 28px */
      font-size: var(--font-size-sm); /* 14px */
    }
  }
  ```
- **Defect**:
  - `min-height: 28px` is 16px below Apple and WCAG touch target standards (44px/48px).
  - `font-size: 14px` causes iOS Safari to automatically zoom the viewport on tap, shifting layout.
  - `max-width: 12rem` aggressively truncates clinic names on mobile.
- **Superior Fix**: Set `min-height: 2.75rem; font-size: 1rem;` on mobile.

---

### Issue 4: Mobile "More" Menu Trapped Without Overlay

- **Location**: [`apps/admin/app/shell-v2.css:398-430`](apps/admin/app/shell-v2.css#L398-L430)
- **Defect**: The mobile bottom navigation "More" drawer lacks a full backdrop overlay and lacks click-outside dismissal. On landscape phones, items at the top are clipped without scroll capability.
- **Superior Fix**: Wrap the panel in a dismissal backdrop and enforce `max-height: calc(100dvh - 5rem); overflow-y: auto;`.

---

## 3. Component & Workspace Layout Issues

### 3.1 WhatsApp Inbox

- **Location**: [`apps/admin/app/inbox-v3.css`](apps/admin/app/inbox-v3.css), [`apps/admin/components/inbox-workspace-v2.tsx`](apps/admin/components/inbox-workspace-v2.tsx)
- **Defects**:
  1. **Composer Pushed Behind Bottom Bar**: When opening a conversation on mobile, the page exceeds viewport height, pushing the message input box and Send button behind the fixed bottom navigation bar.
  2. **768px Tablet De-sync**: On iPad portrait (768px), the conversation list takes `minmax(17rem, 19rem)`, leaving only ~220px for the message stream. Chat bubbles and timestamps wrap onto 5+ vertical lines.
  3. **Micro Typography**: Message timestamps use `0.65rem` (10.4px) and unread badges use `0.66rem` (10.56px), failing readability criteria.
- **Superior Fix**:
  - Lock mobile thread view to `position: fixed; inset: 0 0 calc(4.5rem + env(safe-area-inset-bottom)) 0;`.
  - On tablets (768px–1023px), collapse the sidebar into an icon rail to give the chat stream 600px+ width.
  - Increase metadata typography to `0.75rem` (12px) with tabular numbers.

---

### 3.2 Appointments & Booking Workbench

- **Location**: [`apps/admin/components/appointments-page-v2.tsx:2213-2250`](apps/admin/components/appointments-page-v2.tsx#L2213-L2250), [`apps/admin/app/appointments-architecture.css:957-973`](apps/admin/app/appointments-architecture.css#L957-L973)
- **Defects**:
  1. **Action Menu Clipped in Scroll Container**: The "More Actions" popover (`.appointment-more-menu`) has `position: absolute` inside a scrollable drawer body (`overflow-y: auto`). Opening it extends the drawer scroll height downward instead of floating above, clipping off "Cancel" and "Reschedule".
  2. **Table Column Clipping (640px–900px)**: The appointment table shell lacks horizontal scroll containers on tablet viewports, causing Status and Source columns to be cut off.
  3. **Booking Drawer 5-Step Stepper Collision**: On mobile, the 5-step stepper forces all steps into a single row, colliding labels ("1 Patient", "2 Doctor", etc.).
- **Superior Fix**:
  - Render action popovers via a floating portal outside the scroll container or sticky at the drawer footer.
  - Add smooth horizontal scroll indicators with gradient fades on table edges.
  - Convert mobile stepper into a compact progress bar with current step name (e.g., `Step 2 of 5: Doctor`).

---

### 3.3 Doctor Directory & Working Hours Grid Collapse

- **Location**: [`apps/admin/components/doctors/doctor-schedule-panel.tsx:444-460`](apps/admin/components/doctors/doctor-schedule-panel.tsx#L444-L460), [`apps/admin/app/doctors-architecture.css:612-616`](apps/admin/app/doctors-architecture.css#L612-L616)
- **Defects**:
  1. **Schedule Range Grid Overflow**:
     ```css
     .doctor-range-row-v2 {
       display: grid;
       grid-template-columns: 8.5rem auto 8.5rem auto;
     }
     ```
     Two 8.5rem time pickers plus buttons require over 304px. In a squished drawer on a 360px screen, this forces horizontal scrolling inside the schedule configuration.
  2. **Doctor Leave Panel Input Zoom**: Time inputs use `0.82rem` (13px), triggering iOS Safari auto-zoom on every edit.
  3. **Quick-Fill Buttons Stacking**: "Start with clinic hours" and "Copy Monday" buttons wrap onto two rows without vertical spacing.
- **Superior Fix**:
  - Collapse schedule time ranges into a 2-line layout on mobile: Line 1 = Start Time to End Time; Line 2 = Remove / Add Break buttons.
  - Enforce `font-size: 1rem; min-height: 2.75rem;` on all schedule inputs.

---

### 3.4 Patients & Services Catalogs

- **Location**: [`apps/admin/app/services-architecture.css:579`](apps/admin/app/services-architecture.css#L579), [`apps/admin/components/patients-workspace.tsx`](apps/admin/components/patients-workspace.tsx)
- **Defects**:
  1. **Services Table Overflow (861px–1050px)**: The services table wrapper only applies `overflow-x: auto` at `< 860px`. Between 861px and 1050px, the 736px table overflows outside the container.
  2. **Phone Number Mid-Digit Wrapping**: WhatsApp phone numbers in the Patients table wrap mid-digit on 700px screens due to `width: 16%; overflow-wrap: anywhere;`.
  3. **Missing Mobile Drawer Styles**: Patient and Service detail drawers have no mobile overrides, retaining the 64px void.
- **Superior Fix**:
  - Set `white-space: nowrap; font-variant-numeric: tabular-nums;` on phone numbers.
  - Apply `overflow-x: auto` to all table containers at all viewports below 1100px.

---

### 3.5 Authentication Screen Mobile Ergonomics

- **Location**: [`apps/admin/app/globals.css:1692-1704`](apps/admin/app/globals.css#L1692-L1704)
- **Defects**:
  ```css
  @media (max-width: 820px) {
    .login-story {
      min-height: 24rem; /* 384px! */
      padding: 2.5rem;
    }
  }
  ```
  On smartphones, this decorative marketing block occupies 400px+ of vertical height above the login form, pushing email, password, and sign-in buttons completely off-screen below the fold.
- **Superior Fix**: On `@media (max-width: 767px)`, hide `.login-story` or collapse it to a clean 3rem brand logo bar so the login card appears immediately at the top of the viewport.

---

### 3.6 Patient Self-Service Portal

- **Location**: [`apps/admin/app/patient-portal.css:71-98`](apps/admin/app/patient-portal.css#L71-L98)
- **Defects**:
  1. **Token Card Squeeze on Mobile**:
     ```css
     .portal-token-panel {
       grid-template-columns: repeat(3, 1fr);
     }
     ```
     On 320px–360px phones (the primary device when patients tap WhatsApp links), 3 columns force stat numbers (`1.8rem`) and labels to collide and wrap into 4 staggered lines.
  2. **Sluggish Touch Feedback**: Buttons lack active press scale effects (`transform: scale(0.98)`).
- **Superior Fix**: Stack token status into 2 columns or a hero "Current Token" card with secondary stats underneath.

---

## 4. Breakpoint Conflict & Cascade Leakage Analysis

### The 761px–767px Dead Zone

Different stylesheets use conflicting breakpoints:

- `shell-v2.css` switches to mobile at `@media (max-width: 767px)`.
- `inbox-architecture.css` switches to mobile at `@media (max-width: 760px)`.
- `doctors-architecture.css` patches drawers at `@media (max-width: 640px)`.
- `doctor-forms.css` patches drawers at `@media (max-width: 480px)`.

**Result**: On a 765px viewport, the shell hides the desktop sidebar, but the inbox still renders desktop layout. On a 650px screen, doctor drawers render with the 64px void because neither the 640px nor 480px patch applies.

### Global CSS Leaks in Feature Stylesheets

[`apps/admin/app/appointments-architecture.css:100-136`](apps/admin/app/appointments-architecture.css#L100-L136) contains global rules for `.desktop-workspace-shell .nav-item`, `.desktop-topbar`, and `.password-field-shell`. These leak outside the appointments page and conflict with `shell-v2.css`.

---

## 5. Blueprint: Making the UI Feel Superior

To elevate the UI to executive-grade polish (matching Linear, Stripe, and Apple HIG), implement the following architectural enhancements:

### 5.1 Unified 4-Tier Semantic Breakpoints

Replace all 18 scattered media queries with 4 semantic breakpoints across the CSS bundle:

```css
/* Standard Breakpoints */
@media (max-width: 767px) {
  /* Mobile: Single column, bottom sheets, bottom nav */
}
@media (min-width: 768px) and (max-width: 1023px) {
  /* Tablet: Collapsed icon rail, scrollable tables */
}
@media (min-width: 1024px) and (max-width: 1439px) {
  /* Desktop: Full sidebar, dual-column workbench */
}
@media (min-width: 1440px) {
  /* Wide: Centered container, max-width 90rem */
}
```

### 5.2 Mobile Bottom Sheets for All Drawers

```css
@media (max-width: 767px) {
  .desktop-drawer,
  .desktop-drawer-wide,
  .booking-drawer,
  .doctor-drawer-v2,
  .service-drawer-v2 {
    position: fixed !important;
    inset: auto 0 0 0 !important;
    width: 100vw !important;
    max-width: 100vw !important;
    height: 92dvh !important;
    border-top-left-radius: 1.25rem !important;
    border-top-right-radius: 1.25rem !important;
    border-left: 0 !important;
    box-shadow: 0 -0.5rem 2.5rem rgba(10, 29, 25, 0.25) !important;
  }

  /* Sheet Drag Handle Indicator */
  .desktop-drawer::before {
    content: '';
    display: block;
    width: 2.75rem;
    height: 0.25rem;
    margin: 0.5rem auto 0.25rem;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.18);
  }

  .desktop-drawer-footer {
    padding-bottom: calc(1rem + env(safe-area-inset-bottom)) !important;
  }
}
```

### 5.3 Touch Target & iOS Form Zoom Fixes

```css
@media (max-width: 767px), (pointer: coarse) {
  /* Prevent iOS Safari automatic zoom */
  input,
  select,
  textarea {
    font-size: 1rem !important;
    min-height: 2.75rem !important; /* 44px minimum touch target */
  }

  button,
  .secondary-button,
  .primary-action-button {
    min-height: 2.75rem !important;
    padding: 0.65rem 1rem !important;
  }
}
```

### 5.4 True Backdrop Tap Dismissal

In [`modal-surface.tsx`](apps/admin/components/ui/modal-surface.tsx):

```tsx
<div
  className={backdropClassName ? `desktop-drawer-backdrop ${backdropClassName}` : 'desktop-drawer-backdrop'}
  data-modal-backdrop="true"
  role="presentation"
  onClick={(event) => {
    if (event.target === event.currentTarget && onClose) {
      onClose();
    }
  }}
>
```

### 5.5 Mobile WhatsApp Inbox Viewport Lock

```css
@media (max-width: 767px) {
  .inbox-v3-page.mobile-thread-open {
    position: fixed;
    inset: 0 0 calc(4.5rem + env(safe-area-inset-bottom)) 0;
    height: auto !important;
    z-index: 30;
    background: var(--color-surface);
  }
}
```

### 5.6 Micro-interactions & Tactile Feedback

```css
/* Tactile button press feedback */
button:active,
.primary-action-button:active,
.secondary-button:active {
  transform: scale(0.985);
  transition: transform 80ms ease-out;
}
```

### 5.7 Tabular Numerics & Ambient Elevation

```css
/* Prevent jitter when counters and timestamps change */
.queue-token-number,
.portal-token-panel strong,
.appointment-time,
.table-phone-number,
.metric-value {
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum';
}

/* Layered soft shadows */
.elevated-card {
  box-shadow:
    0 1px 3px rgba(10, 29, 25, 0.04),
    0 6px 16px rgba(10, 29, 25, 0.03);
}
.elevated-popover {
  box-shadow:
    0 10px 30px rgba(10, 29, 25, 0.12),
    0 2px 6px rgba(10, 29, 25, 0.04);
}
```

---

## 6. Prioritized Implementation Plan

| Priority | Task                                          | Affected Files                                              | Impact                                                                |
| -------- | --------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| **P0**   | **Mobile Bottom Sheets & 64px Void Fix**      | `desktop-architecture.css`                                  | All drawers become native bottom sheets on mobile.                    |
| **P0**   | **Backdrop Tap Dismissal**                    | `modal-surface.tsx`                                         | Tapping outside modals/drawers dismisses them naturally.              |
| **P0**   | **iOS Input Auto-Zoom Elimination**           | `desktop-architecture.css`, `shell-v2.css`                  | Enforces 16px font and 44px touch targets on mobile.                  |
| **P1**   | **Mobile Login Above-the-Fold Fix**           | `globals.css`                                               | Removes 24rem marketing banner on phones; inputs immediately visible. |
| **P1**   | **Breakpoint Dead Zone Alignment**            | `shell-v2.css`, `inbox-architecture.css`, `inbox-v3.css`    | Aligns all mobile breakpoints to 767px.                               |
| **P1**   | **Appointment More Actions Menu Portaling**   | `appointments-page-v2.tsx`, `appointments-architecture.css` | Prevents action buttons from clipping inside scrollable drawers.      |
| **P2**   | **Doctor Schedule Range Mobile Stacking**     | `doctors-architecture.css`, `doctor-schedule-panel.tsx`     | Eliminates horizontal scroll inside working hours configuration.      |
| **P2**   | **Patient Portal Mobile Token Card Redesign** | `patient-portal.css`                                        | Fixes token stat squeeze on WhatsApp patient links.                   |
| **P3**   | **Micro-interactions & Tabular Numbers**      | `globals.css`, `design-system.css`                          | Delivers executive-grade tactile polish across buttons and stats.     |
