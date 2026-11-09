# ADR 057 — Native clinic information conversation

Status: Accepted; internal information flow locally verified.

Extend the internal coordinator with configured clinic address, doctor timings,
service details and current effective fee/duration ranges. Keep PostgreSQL and
its existing behavior available. Share the retained money formatter and recurring
range/break subtraction instead of duplicating business rules.

Information actions use the existing current signed menus and verified input
scope. Read only the source clinic and check relevant services/doctor-availability
entitlements. Build the full implemented root from current plan capabilities;
do not advertise unentitled booking actions or an unimplemented human handoff.
Fees/services include active ready candidates using current effective assignments,
overrides, currencies and durations. Missing/inactive/unready data is handled
explicitly. Weekly timings use effective custom/inherited ranges, subtract breaks,
identify the clinic timezone and distinguish recurring hours from live availability.
Do not publish private leave reasons or claim a slot is available from a timetable.

Paginate catalogs within provider limits; refresh current data for every choice.
Keep full bounded information details in text rather than silently truncating
weekly schedules to an interactive body. No production sample clinic, doctor,
fee, schedule, phone or address is allowed. No new HTTP endpoint or production
conversation trigger is enabled here.

Signed-inbound Auth/Firestore integration passes 48/48 (297.88s): 13 information,
18 retained booking and 17 retained appointment cases. An additional focused
combined-menu booking/cancellation case passes 1/1 (12.75s), verifying that root
decoration preserves domain commits and signed navigation. See
`docs/firebase/NATIVE_INFORMATION_WORKFLOW.md` for scope and verification limits.

Handoff/SYSTEM acknowledgements, real appointment links and notifications, complete
consumer signing setup/retry/recovery/registration, portal, remaining APIs/UI and
cloud acceptance remain required by the full fresh-backend objective.
