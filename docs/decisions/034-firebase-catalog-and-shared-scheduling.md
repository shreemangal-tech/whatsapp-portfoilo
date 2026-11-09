# ADR 034 — Native catalog relationships and shared scheduling

Status: Accepted for implementation; cloud acceptance pending.

Keep SQL available and implement native doctor/service contracts separately.
Extract the existing pure SlotEngine and effective fee/duration resolver into
`@clinic/scheduling`; legacy imports remain compatible. Native readiness uses
that engine with actual clinic/doctor hours, breaks, exceptions and service terms.
No fixture or optimistic readiness flag supplies production availability.

Both sides can replace up to 500 doctor/service assignments atomically. A single
Firestore commit cannot update 500 edges plus authorization, audit and removals.
Store each endpoint's latest bounded replacement snapshot instead: revision and
at most 500 counterpart IDs/overrides. Clinic `catalogRevision` increases in the
same conditional commit. For any pair, the newer endpoint revision determines
membership and overrides, including absence. A newer empty replacement removes
all older relationships for that endpoint. Initial revision zero means no edits.
Revisions are unique positive safe integers within one clinic. Public reads
derive the same effective graph from both endpoint snapshots; there are no
partially published edges, asynchronous relationship mirrors or dual writers.

`ConditionalTransaction.gatedSnapshot` reads query data protected entirely by a
read-and-written gate rather than individually fencing every returned document.
All writers changing ANY returned catalog/schedule field (not only membership)
must atomically touch the clinic gate. This includes staff doctor linkage,
deletion/restore, schedule changes and future appointment-administration writers.
The gate's update-time precondition protects replacements and large read sets
without exceeding the commit limit. Ordinary document reads and queries retain
their existing stronger individual fences. Unwritten/unread gates are rejected.
Use this API only for a domain with that complete writer invariant. Tests must
cover a row-field change and phantom insertion before commit.

Native clinic documents remain canonical for currency (ADR033). Catalog records
are clinic scoped, IDs and references are revalidated, service names are unique
case-insensitively among all retained records, and deactivation preserves history.
Audits snapshot bounded stored endpoint records and assignment snapshots, rather
than potentially unbounded expanded inverse relationship lists. Doctor
admission/reactivation checks real plan limits inside the same commit.
Changing booking mode requires no future HELD/CONFIRMED appointments, protected
by the clinic gate shared with all future appointment writers.

Bounded weekly hours/breaks live on native doctor records; dated exceptions live
in clinic `scheduleExceptions` with doctorId and clinicId. Scheduling APIs follow
in the next work package. Configured global specialization items live in the
version-fenced `referenceData/specializations` document; a missing document means
an empty directory. No startup seed taxonomy or sample clinic/doctor is created.
