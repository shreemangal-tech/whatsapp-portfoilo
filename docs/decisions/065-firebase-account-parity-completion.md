# ADR 065 — Firebase login and account API parity

Status: implementation complete; local verification recorded in implementation status.

The module tracker still described account APIs as pending even though ADR028–032
had implemented bootstrap, owner activation/recovery, invitations and staff
credentials. Complete this package by auditing all nine retained authentication
operations and the provisioning/recovery dependencies, rather than introducing a
second password or invitation mechanism.

The current email/login ID must match both its private uniqueness claim and the
user profile. Login checks this before token issuance and again when committing
the device session. An old claim cannot act as an alias after the profile changes,
including changes racing the external Firebase token exchange.

Owner activation/reset confirmation also rereads the email claim in its atomic
confirmation. Email delivery rereads that claim before leasing a job; removed or
reassigned claims supersede the job and erase its encrypted payload. Existing
latest-link, credential-version, purpose, membership and expiry checks remain.
These repairs change no public route, DTO, cookie or successful response.

Keep password confirmation for permanent clinic deletion within that separate
deletion work package. It is not an additional authentication controller API.
Production identity import, real mail, custom-token IAM, browser cookie/origin
acceptance and cloud Scheduler commissioning remain deployment gates. No SQL
schema, credentials or data are replaced.
