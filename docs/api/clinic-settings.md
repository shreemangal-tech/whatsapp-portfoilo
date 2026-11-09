# Clinic Settings API

All routes require a bearer access token and a server-verified `X-Clinic-Id` context.

## Read profile

`GET /api/v1/clinics/current`

Requires `CLINIC_READ`. Returns the clinic identity, contact and address fields, IANA timezone, optional coordinates, default booking horizon and lead time, and sorted weekly opening-hour ranges. Receptionists have read access because these values are needed during appointment and inbox operations.

## Update profile and booking policy

`PATCH /api/v1/clinics/current`

Requires `CLINIC_UPDATE` (owner or admin). The body is a partial update with at least one field. Supported fields are:

- name and IANA timezone;
- phone and email;
- two address lines, city, state, postal code, and two-letter country code;
- latitude and longitude;
- default booking horizon from 1–365 days;
- default lead time from 0–10,080 minutes; and
- 24-hour and 2-hour appointment-reminder toggles.

The 24-hour reminder is enabled by default and the 2-hour reminder is disabled by default. Changing either toggle resynchronizes all future confirmed appointments in the same transaction, cancelling reminder records that no longer apply and creating newly enabled records.

Nullable contact/address/location fields can be cleared with `null`. Country codes are normalized to uppercase. Every successful mutation writes an append-only `CLINIC_SETTINGS_UPDATED` audit record in the same database transaction.

## Replace opening hours

`PUT /api/v1/clinics/current/opening-hours`

Requires `CLINIC_UPDATE`. The complete weekly set is replaced atomically. Weekdays use `0` through `6`; times use local `HH:mm` values. Multiple ranges per weekday are allowed, but each start must precede its end and ranges may not overlap. An empty array represents no published clinic-wide hours.

Validation failure returns `400 INVALID_CLINIC_SETTINGS` and leaves the previous schedule untouched. Database check constraints independently enforce weekday bounds and time ordering. Successful replacement writes `CLINIC_OPENING_HOURS_UPDATED` in the same transaction.
