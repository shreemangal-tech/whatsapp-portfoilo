# Secure UI Redesign — P11 Services Directory

## Outcome

The Services workspace retains server-backed search/status grouping and shows
name, description, duration, exact clinic-currency fee, active Doctor count and
booking readiness. Desktop uses a semantic table with one labelled Manage/View
control per row; phones use stacked service cards without horizontal scrolling.

The service drawer has Details and Doctors tabs with roving keyboard behavior,
linked tab panels and guarded dirty navigation. Details preserves name,
description, duration, fee and active-state validation. Doctors remains the
canonical eligibility editor with optional fee/duration overrides and one save
area. Read-only users can inspect both tabs but cannot mutate fields, status or
Doctor eligibility.

Successful saves now keep their visible confirmation after the updated service
record is projected back into the drawer.

## Verification

- Service runtime tests cover server readiness, active/ready Doctor counts,
  exact minor-unit conversion, override preservation, validation and ordering.
- Drawer tests cover ARIA tab relationships, Arrow/Home/End behavior, dirty-tab
  confirmation and read-only permissions.
- Deterministic Chromium covers phone service cards, tab keyboard navigation,
  a real PATCH save, persistent success feedback, screenshots and axe.
- Existing catalog API integration remains authoritative for CRUD, conflicts,
  tenancy and Doctor eligibility persistence.
