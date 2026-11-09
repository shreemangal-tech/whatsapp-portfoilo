# Admin appointments workspace

The admin home route is the responsive appointment operations workspace. It
uses only authenticated API data; there are no production fixtures or fallback
appointment records.

## Session and tenant selection

On load, the client attempts refresh-token rotation using the secure HTTP-only
cookie. If no valid session exists, it presents the login form. The resulting
access token remains in memory. Active clinic choices come from
`GET /api/v1/tenancy/memberships`, and every clinic-owned request sends the
selected membership's clinic ID in `X-Clinic-Id` for server-side verification.
Signing out revokes the refresh session and clears client state.

## Appointment operations

The workspace opens with a simple **Upcoming** list from the clinic's current
local date, so future WhatsApp and staff bookings are visible immediately. Day
and Week views remain available for schedule work, and all views support doctor
and status filters. Each API response is validated with the shared Zod
contracts. Staff can confirm held appointments, complete or mark confirmed
appointments as no-shows, cancel with an optional reason, and reschedule using
clinic-local wall time. Rescheduling converts the selected wall time to a UTC
instant with IANA timezone rules and rejects nonexistent daylight-saving times.

The Dashboard keeps its totals explicitly scoped to the selected day, while
**Next appointments** always shows the clinic's next active bookings across
future dates. Operational content appears before owner setup guidance so a
future booking is not hidden below configuration cards.

Mutation dialogs require an explicit confirmation, show submitting and error
states, then reload the server-filtered collection after success. Terminal
appointments expose no invalid actions.

## UI states and accessibility

Session restoration, membership discovery, and appointments have distinct
loading states. Empty memberships, empty result sets, API failures, mutation
errors, and success feedback are explicit. Controls have programmatic labels,
dialogs use modal semantics, status is never communicated by color alone, and
reduced-motion preferences are respected. The desktop layout becomes a
card-first interface with bottom navigation on narrow screens, avoiding a wide
table as the core mobile interaction.

At narrow widths, appointment, patient, and service tables become labeled
cards; Inbox becomes a list/detail flow with an explicit back button; and all
main navigation items remain reachable in the fixed bottom bar. No screen
requires horizontal page scrolling to reach core data or actions.
