# Dashboard analytics API

Both analytics routes are under `/api/v1/analytics`, require an authenticated clinic context, and require `DASHBOARD_READ`. The selected clinic is derived from the user's active membership; request data cannot broaden that scope.

## `GET /dashboard?date=YYYY-MM-DD`

Returns a clinic-local operational snapshot:

- appointment totals for the selected local calendar day, including held/pending, confirmed, cancelled, completed, and no-show;
- the number of open human-handoff conversations;
- the next five held or confirmed appointments;
- the five most recent conversations;
- the five most recently failed outbound messages requiring attention.

The response includes the clinic timezone. Day boundaries are converted to UTC only for persistence queries.

## `GET /appointments?from=YYYY-MM-DD&to=YYYY-MM-DD`

Returns appointment totals and a zero-filled daily series for the inclusive clinic-local date range. Ranges must be ordered and may span at most 366 days. Invalid ranges return `INVALID_ANALYTICS_RANGE`.

All results are current reads from PostgreSQL; analytics do not depend on cached, seeded, or client-computed business data.
