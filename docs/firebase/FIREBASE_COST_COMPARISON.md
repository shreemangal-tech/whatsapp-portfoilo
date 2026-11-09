# Cost comparison — planning estimates, 2026-10-13

USD/month, excluding tax, domain registration, engineering/support labor and
Meta charges. These are workload-based planning ranges, not an observed bill or
regional price quotation. `node infra/firebase/cost-model.mjs` produces the
[complete inputs and line items](S01_COST_MODEL.json). No billing resources were
created. Reconfirm the chosen India SKU in the Cloud calculator before approval.

## Workload assumptions

Per clinic: 40 appointments × 26 booking days = 1,040/month; 12 messages per
appointment = 12,480/month; two active staff; 332,240 reads including booking,
message/status processing, administrative queries, listener updates/reconnects
and Rules lookups; 103,600 writes including minute occupancy, messages/statuses,
audit and outbox; 35,000 HTTP/task calls; 24,000 task operations (create + attempts,
payload below 32 KB); 0.3 GiB data; 1.5 GB web transfer. Seven backup copies plus
PITR are budgeted. Message content retention and indexes can exceed these values.
Internal testing represents 20% of one clinic, not 100 idle clinics.

Compute assumes 0.25 CPU-seconds/call, 0.5 GiB memory, zero minimum instances and
three shared scheduler jobs. SDK transaction retries and contention must be
metered; emulator failures already show why nominal counts are insufficient.
Daily Firestore quota is calculated using uniform 30-day usage: it cannot be
pooled to hide a burst day. Other projects may consume account-level allowances.

| Scenario         | Firestore-native budget | Hosting + managed PostgreSQL + compatible backend | Existing VPS architecture budget |
| ---------------- | ----------------------: | ------------------------------------------------: | -------------------------------: |
| Internal testing |                   $1–11 |                                            $15–35 |                           $12–30 |
| 10 clinics       |                   $7–21 |                                           $65–130 |                           $20–50 |
| 50 clinics       |                  $54–93 |                                          $120–240 |                          $40–100 |
| 100 clinics      |                $118–192 |                                          $200–400 |                          $70–170 |

Native reference subtotals before uncertainty reserve: $0.33 / $5.10 / $41.36 /
$90.62. Ranges include region/retry/usage uncertainty, but not uncontrolled abuse.
SQL/VPS figures are explicit sizing provisions, not sourced provider invoices.
At 10 clinics SQL allows a small dedicated managed instance plus storage/backups,
Cloud Run and worker/task costs; 50/100 provision larger capacity and HA allowance.
VPS budgets include VM(s), off-machine backup/storage and monitoring; database/
Redis are bundled and operational labor is excluded. Obtain actual vendor quotes
and workload saturation tests before choosing a cheaper configuration.

## Prices, fixed costs and caveats checked against official documentation

| Component             | Reference / consequence                                                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Classic Hosting       | 10 GB storage, 10 GB/month transfer free; extra $0.026/GB storage and $0.15/GB transfer on Blaze. Website allowance is independent of backend. [Hosting](https://firebase.google.com/docs/hosting/usage-quotas-pricing)                                                                                                                                                       |
| Firestore Standard    | One eligible database: 1 GiB, 50k reads/day, 20k writes/day, 20k deletes/day, 10 GiB monthly egress. Named databases have no free quota. Regional reference displayed rates $0.03/$0.09/$0.01 per 100k reads/writes/deletes; select actual region. [Pricing](https://cloud.google.com/firestore/pricing)                                                                      |
| Storage/backups       | Model uses $0.15/GiB-month operational storage and PITR, $0.03/GiB-month backups, plus retention copies. These are converted reference hourly rates. Restore/export/TTL are charged; free quota is not a backup. [Billing](https://firebase.google.com/docs/firestore/pricing)                                                                                                |
| Listeners             | Initial result docs, changes, reconnects and rule-dependent reads are billed. Large unread/history subscriptions can dominate transaction costs; do not listen to full message history. Index-entry reads and query shapes need Query Explain. [Pricing](https://cloud.google.com/firestore/pricing)                                                                          |
| Functions/Cloud Run   | Blaze required; regional CPU/memory/request costs apply. Model uses published Cloud Run reference allowances 180k CPU-sec, 360k GiB-sec, 2M requests and $0.000024/$0.0000025/$0.40-million overage. Shared allowances and regional tiers need verification; always-on instances alter baseline. [App Hosting cost table](https://firebase.google.com/docs/app-hosting/costs) |
| Tasks                 | First 1M operations/account-month free; then $0.40/M. Creation and delivery attempts both bill; payload chunks >32KB multiply costs. [Tasks pricing](https://cloud.google.com/tasks/pricing)                                                                                                                                                                                  |
| Scheduler             | Three jobs/account free; then $0.10/job/month even paused. Use shared sweepers, not one job per appointment. [Scheduler](https://cloud.google.com/scheduler/pricing)                                                                                                                                                                                                          |
| Secrets/logging/build | Eight project secret versions cost $0.12 after six-free; accesses exceed 10k at $0.03/10k. Logs allowance 50 GiB/month; overage $0.50/GiB and extended retention extra. Builds/artifacts/network remain separately billed. [Secrets](https://cloud.google.com/secret-manager/pricing), [cost table](https://firebase.google.com/docs/app-hosting/costs)                       |
| Cloud Storage         | Blaze required since February 2026; bucket location determines storage/operation/network allowances. Model reserves asset storage, not free India storage. [Storage billing changes](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)                                                                                                       |
| Firebase Auth         | Non-SMS identity costs depend on standard Auth vs upgraded Identity Platform and MAU tier. Clinic staff volume is small in the scenarios; portal WhatsApp OTP stays outside Firebase phone Auth. SMS is not assumed free. [Auth limits](https://firebase.google.com/docs/auth/limits)                                                                                         |
| SQL Connect           | Separate connector + Cloud SQL bills; 250k Blaze connector operations/month free then $0.90/M, 10 GiB egress allowance. Advertised Cloud SQL floor $9.37/month is not HA/production sizing. It is GraphQL/schema tooling, not Prisma drop-in. [SQL Connect pricing](https://firebase.google.com/docs/sql-connect/pricing)                                                     |
| Meta WhatsApp         | Separate per-delivered-template charges depend on category, recipient market, volume tier and messaging window; service-window free-form traffic differs. No current Meta rate was successfully retrieved, so no invented unit price is used. See cost formula below.                                                                                                         |

The API bandwidth and storage-asset lines are conservative budget provisions,
not a selected GCP network SKU. Same-region database/backend reduces network
costs. Singapore App Hosting with an India database introduces regional traffic
and latency; Classic CDN avoids that SSR compute placement problem.

Meta estimate formula: delivered billable utility templates × current recipient
market utility rate + authentication templates × auth rate, applying applicable
window/volume rules. At 1,040 appointments/clinic, one out-of-window confirmation
plus one reminder yields at most 2,080 utility-template candidates; actual billable
delivery and OTP volume must be measured. Keep this separate from cloud totals.

## Cost decision

Firestore can be inexpensive at low volume, but the spike's occupancy write
amplification, hot counters, rich relational reporting and listener reads can
erase savings at 50–100 clinics. An 8-hour two-staff inbox repeatedly loading
history is a different workload from these estimates. Keep at least 2× sensitivity
for reads/writes/duration, meter staged bursts, set alerts/rate/max-instance limits
and test backups. Budget alerts are not hard caps. Reliability and accepted
domain parity take precedence over a low spreadsheet subtotal.
