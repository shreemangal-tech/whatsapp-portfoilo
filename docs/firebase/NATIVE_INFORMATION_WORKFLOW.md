# Internal clinic information conversation

ADR057 adds configured clinic information to the internal Firebase conversation
coordinator. PostgreSQL remains available. No HTTP operation or production
workflow trigger is added by this package.

The root menu uses the stored clinic name and current entitlements. It offers
booking and My appointments only with appointment access, doctor timings with
doctor availability access, and services/fees with service and doctor availability
access. Address information remains available within the executor's verified BOT
authority. ADR058 adds Talk to Reception with a bounded acknowledgement path;
see [patient handoff](NATIVE_PATIENT_HANDOFF.md).

## Current data and isolation

Every action originates from a verified signed inbound source and the existing
ordered executor. Current menu signatures bind the patient, conversation, clinic,
BOT epoch, state and expiry. A resource selected from an earlier menu is checked
again against the current source clinic. Changing entitlements invalidates access
even when the patient still holds a valid signed choice.

Address responses use configured address/contact fields and explicitly explain
when the address is missing. Doctor timings use current custom or inherited clinic
weekly hours, subtract recurring breaks and identify the clinic timezone. They
explain that special-date hours and leave may change availability; private leave
reasons are never included. Timings do not promise a bookable slot.

Service information uses active services with ready, active doctor assignments.
Fees and durations use current effective overrides and the clinic currency; a
genuine zero fee is retained. Exact booking prices still require the booking
confirmation flow. Larger catalogs use signed pagination within provider limits.
Long service descriptions remain reachable through individual detail responses.
Missing, inactive or no-longer-available resources receive explicit empty or
refreshed-selection responses.

The retained money formatter and schedule-break subtraction are shared with the
PostgreSQL implementation to keep those business rules consistent. They contain
no persistence or provider calls. Information responses use the existing atomic
workflow-state/source-completion/durable-reply commit and never call Meta inside
the transaction.

## Verification and remaining scope

Signed-inbound integration passes 48/48 (297.88s), covering 13 information cases,
18 retained booking cases and 17 retained appointment cases. A subsequent focused
combined-menu test passes 1/1 (12.75s), proving booking and cancellation commits
survive root decoration and the resulting information menu remains usable. The
information suite now contains 14 cases; the 13 existing cases passed in the
combined run, and the added case passed separately.

Cases cover stored and missing addresses, effective fee/duration overrides,
configured currency and zero fees, custom/inherited hours and breaks, private
leave-reason exclusion, catalog pagination and long descriptions, fresh selection
prices, inactive resources, foreign-tenant resource rejection, entitlement changes
and unsupported text resembling inherited JavaScript object properties. Fixtures
use real local Auth/Firestore emulators and isolated synthetic test records;
production behavior does not depend on fixture data.

Workspace build 12/12, lint 20/20, strict typecheck 24/24, scheduling units 21/21,
native units 53/53 and retained API units 155/155 pass. The existing exported
Functions runtime smoke also passes with live provider calls disabled. This
smoke covers the existing exported handlers, not a registered information-flow
consumer. The local Functions host used Node 26; target Node 24 cloud acceptance
and scheduled recovery acceptance remain pending. No new public-flow/browser E2E
claim is made for the internal coordinator.

Real portal links, appointment/reminder SYSTEM notifications, consumer
signing configuration, retries/recovery and production registration remain pending.
Remaining APIs/UI and cloud acceptance are also required for the full Firebase
backend. This internal module alone does not establish public-flow completion.
