# Service-first migration audit

The September 5 migration calculates each existing Doctor–Service effective fee before changing any catalog row.

- A Service's existing fee remains its baseline when present.
- A Service without a fee receives the lowest current effective assigned-doctor fee.
- Different effective doctor fees are materialized as DoctorService overrides.
- Equal-to-baseline overrides are cleared.
- Services without an assigned doctor and without a fee remain incomplete and require owner input before they can become bookable.
- Appointment fee, currency, start, and end snapshots are not modified.

Local pre-migration audit: no case-insensitive Service-name collisions; four Doctors had weekly schedules and two were scheduleless. All legacy Doctors were therefore migrated to `CUSTOM` to preserve behavior. New Doctors default to `INHERIT_CLINIC`.
