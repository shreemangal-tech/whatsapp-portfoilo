# WhatsApp Portfolio business release checklist

The product is for **any startup or business**. Its owner manages answers, customer
inquiries, a single meeting calendar, and WhatsApp. A meeting is only an optional
menu choice. No video-call link, calendar invite or AI integration is generated.

## Code implemented on the business hardening branch

1. Opening the business workspace as an owner invokes an idempotent, audited
   `POST /v1/business/current/activate`. This creates a business profile only
   if one is missing. Entering the legacy clinic workspace does **not** opt in.
2. The existing, signed inbound WhatsApp webhook and outbound send worker remain
   the delivery source. No new messaging vendor or SDK is introduced.
3. Owner decisions and the corresponding customer status notice commit together
   in PostgreSQL. An instant WhatsApp booking is acknowledged in the existing
   bot reply and **does not** stage an additional confirmation notice.
4. A confirmed meeting records two independent reminder jobs for 24 hours and
   one hour beforehand, only when those times are still in the future. Owners'
   later rejection/cancellation invalidates unsent scheduled reminders.
5. A background reconciler stages through `OutboundMessageService.stageMessage`
   and reuses the stored message ID when re-enqueuing after interruption.
   Provider status is visible as queued/sent/manual/failed; QUEUED is **never**
   presented as delivered.
6. A text reply is attempted only inside the existing WhatsApp 24-hour customer
   service window. Otherwise, the code requires an **active, Meta-approved,
   UTILITY** message template. Missing/invalid templates produce an explicit
   manual follow-up, never an unapproved send.

## Meta utility template configuration (manual external approval required)

Create and obtain Meta approval for **two** basic utility templates in the
business's WhatsApp Business Account. The status notice template should contain
only the meeting status/date/time, e.g.:

`Your meeting is {{1}}. Scheduled time: {{2}}.`

The reminder template can say:

`Reminder: Your meeting is scheduled for {{1}}.`

After Meta approves each template, configure its existing `message_templates`
record (through an authorized template setup workflow) with:

| Field | Status notification | Reminder |
| --- | --- | --- |
| `provider` | `META` | `META` |
| `purpose` | `BUSINESS_MEETING_STATUS` | `BUSINESS_MEETING_REMINDER` |
| `category` | `UTILITY` | `UTILITY` |
| `approval_status` | `APPROVED` | `APPROVED` |
| `is_active` | `true` | `true` |
| `components_json` | `[{"type":"BODY","text":"Your meeting is {{1}}. Scheduled time: {{2}}."}]` | `[{"type":"BODY","text":"Reminder: Your meeting is scheduled for {{1}}."}]` |
| `parameter_mapping_json` | `["MEETING_STATUS","MEETING_DATETIME"]` | `["MEETING_DATETIME"]` |

Also supply the exact approved `provider_template_name` and `language_code`.
Allowed mapping keys are `BUSINESS_NAME`, `CUSTOMER_NAME`, `MEETING_DATETIME`,
`MEETING_STATUS`. The runtime rejects links, unapproved categories, missing
parameters and unsupported extra template components.

**Do not** mark the WhatsApp account connected or notices delivered until the
existing provider's actual connection and delivery status say so.

## Deployment / acceptance gates (not executed in the code-only pass)

- Review and apply the additive `20261110160000_portfolio_meeting_outbox`
  migration **before** deploying API code that reads the new table.
- Generate the Prisma client in the normal deployment pipeline, and confirm the
  API and worker use the same schema version.
- Obtain Meta approval of the two UTILITY templates; create the tenant-scoped
  template records and verify they match the approved body and language.
- With an authorized test WhatsApp number, verify new business welcome/menu,
  custom FAQs, appointment confirmation with time only, owner approval/rejection,
  reminder expiry and cancellation. Test inside and outside the 24-hour window.
- Verify restart/retry races, tenant separation, reconnect behavior and the
  dashboard's `QUEUED` versus `SENT` statuses. Monitor failed/manual notices.
- No tests, builds, GitHub Actions, migrations, real WhatsApp messages or
  production deployments were run as part of this write-only implementation.
