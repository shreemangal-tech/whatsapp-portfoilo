-- Read-only release preflight, run as the intended deployment role.
SELECT current_user AS runtime_role, current_database() AS database_name;
SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'portfolio_meetings'::regclass
  AND conname IN ('portfolio_meetings_no_confirmed_overlap', 'portfolio_meetings_valid_interval', 'portfolio_meetings_idempotent');
SELECT count(*) AS invalid_intervals
FROM portfolio_meetings
WHERE starts_at >= ends_at OR reserved_starts_at > starts_at OR reserved_ends_at < ends_at;
SELECT count(*) AS conflicting_confirmed_pairs
FROM portfolio_meetings a JOIN portfolio_meetings b
 ON a.calendar_id = b.calendar_id AND a.id < b.id
 AND a.status = 'CONFIRMED' AND b.status = 'CONFIRMED'
 AND a.reserved_starts_at < b.reserved_ends_at AND b.reserved_starts_at < a.reserved_ends_at;
-- No personal identifiers returned. Any missing constraint/overlap is a release blocker.
