# Secure UI Redesign — P12 Settings and Meta Setup

## Outcome

Settings now uses one permission-filtered workspace for setup readiness, clinic
details, clinic hours, booking/message rules, WhatsApp, and team access. Desktop
keeps the readable settings sub-navigation and focused form column; phones use
a native labelled section picker instead of compressing the desktop navigation.
Each form keeps its own validation, pending state, save confirmation and dirty
guard.

Optional readiness requests fail independently. A WhatsApp, message-readiness,
team, Doctor, or Service status failure is reported without replacing clinic
settings that loaded successfully. WhatsApp uses the stored provider state for
Not connected, Setup in progress, Connected, and Needs attention; it shows the
connected number and capability evidence without exposing stored credentials.
Sensitive developer controls remain development-only and destructive connection
changes use the shared accessible confirmation dialog.

## Verification

- Settings unit coverage proves permission-filtered sections, partial API
  failure isolation, opening-hour overlap validation, copied hours, booking
  units/ranges, dirty forms, staff safeguards and WhatsApp error recovery.
- Deterministic Chromium covers the 375px section picker, connected WhatsApp
  state, secret non-disclosure, screenshot evidence and axe.
- PostgreSQL integration covers clinic-setting validation, tenant permissions,
  webhook authenticity and encrypted provider setup behavior.
