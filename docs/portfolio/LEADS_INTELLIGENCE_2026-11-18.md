# Leads workspace — implementation and release gate (2026-11-18)

## Scope and dependencies

This feature branch was originally stacked on
`fix/whatsapp-inbox-ai-handoff-reliability-20261118` (PR #5). On 2026-11-18 the
owner requested review and merge of the latest lead branch into `main`. The
combined review includes the messaging dependency and the lead work together;
the separate coexistence branch is excluded.

Leads is a dedicated business-only owner workspace between Inbox and Calendar, with authenticated business-scoped list, counts, search, status workflow, private notes, follow-up date, customer evidence, and a conversation link. It reuses `PortfolioInquiry` and guided inquiry histories. No Firebase, production dummy leads, hardcoded service/price/company, automated promotional WhatsApp text, or business-specific rules were introduced.

The business-owner support view remains read-only; the API additionally enforces `CLINIC_READ` for reading and `CLINIC_UPDATE` plus owner role for mutations.

## Data and state

- Existing `portfolio_inquiries` keeps `NEW`, `FOLLOW_UP`, `WON`, `LOST`, subject, source events, and **owner-authored notes**.
- Nullable `aiPurpose`, `aiSummary`, `aiNextAction`, `aiUrgency`, `aiConfidence`, `aiEvidenceMessageIds`, `aiAnalyzedAt`, and `conversationId` preserve provenance independently. AI never edits owner notes, manually set status, or follow-up date.
- `sourceKind` distinguishes existing guided inquiries from AI-detected opportunities. All existing rows retain default `GUIDED`.
- `PortfolioLeadAnalysisCursor` is keyed by business and conversation. A DB lease plus processed-through timestamp prevent concurrent worker duplication and allow later messages to be analyzed without reprocessing every event.
- The source-message evidence viewer reads original messages only when the message belongs to the same authenticated business and conversation.

## Automatic detection: intentionally opt-in

An existing business can use Leads immediately for guided inquiries even when automatic AI lead analysis is disabled.

To enable background AI detection, the owner must explicitly enable **AI replies** and **Automatically detect and summarize leads** under Settings → Questions & replies. The second setting is independent, defaults **OFF**, and can be turned off at any time.

The worker scans only conversations where the tenant has both toggles ON and the latest inbound is newer than the business's current assistant settings. This deliberately avoids silent bulk backfill of old conversations and avoids surprise AI costs. It waits for short message bursts to settle before processing and uses an incremental cooldown.

The analysis:

1. Selects recent, tenant-owned **incoming text** only, capped by count and length. Email and phone-like strings are redacted before sending to OpenRouter. The model never receives the complete customer profile or the entire Inbox.
2. Ignores greetings without any provider call.
3. Reserves against the existing plan-aware AI attempt budget, then performs structured extraction and a separate grounding verification. The prompt is language-neutral (English/Hindi/Hinglish), business-neutral and treats message content as untrusted data.
4. Rejects unknown/duplicate source message IDs, unverified outputs, invented details, and model errors. The model is not authorized to make booking decisions.
5. Upserts into the **active** case for the same verified WhatsApp number; a later opportunity after a genuinely closed case can create a new case. Competing writes serialize on the business record.
6. Stores only validated summary/evidence fields; stale inference cannot overwrite newer messages. No lead analysis path stages or sends a WhatsApp message.

## APIs

- `GET /business/current/inquiries?group=OPEN&search=...&limit=...` — server-side tenant-scoped search and cursor pagination.
- `GET /business/current/inquiries?group=OPEN&dueOnly=true` — due owner follow-ups only.
- `GET /business/current/inquiries/stats` — active/new/follow-up/won/lost/due counts for that business.
- `GET /business/current/inquiries/:id` — lead details, inquiry events, verified source-message evidence and linked conversation ID.
- `PATCH /business/current/inquiries/:id` — owner-only status/private notes/follow-up date; mutations are audited.
- Existing `GET/PUT /business/current/assistant` — adds opt-in `leadAnalysisEnabled`.

## Worker controls

The lead scanner only runs when `QUEUE_WORKERS_ENABLED=true`, `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` are configured. Its optional **operational settings** are:

| Environment variable                    | Default | Purpose                                   |
| --------------------------------------- | ------: | ----------------------------------------- |
| `PORTFOLIO_LEADS_SCAN_INTERVAL_MS`      |   60000 | Background polling interval               |
| `PORTFOLIO_LEADS_DEBOUNCE_MS`           |   45000 | Coalesce rapid inbound messages           |
| `PORTFOLIO_LEADS_REANALYZE_COOLDOWN_MS` |  300000 | Avoid one AI extraction per message       |
| `PORTFOLIO_LEADS_LEASE_MS`              |  300000 | Crash recovery and competing worker lease |

These are _technical timeouts_, not hardcoded customer messages or business facts. Existing `PORTFOLIO_AI_*` budgets also apply to lead extraction + verification. The lead worker now requests its AI reservation as `LEAD_ANALYSIS`, while interactive answers use the unchanged `CUSTOMER_REPLY` default. The shared budget guard reserves at least one daily attempt and one concurrent slot for customer replies; it also protects a configurable fraction of the business's plan-aware daily AI attempts before admitting background lead work. The `PORTFOLIO_LEADS_REPLY_CAPACITY_PERCENT` environment variable defaults to 25 (a technical capacity percentage, not business content). If the plan budget is very small, lead analysis may pause while live customer replies retain priority. Customers are never auto-contacted by the Leads feature, so it does not introduce a new Meta template/message charge.

## Rollout verification — mandatory before merging

1. Regenerate the Prisma client and apply the migration to a staging PostgreSQL database.
2. Run format, lint, strict TypeScript, unit tests, API integration tests, browser/mobile tests and a production build on the **exact** branch head.
3. Verify the tenant security matrix: owner, read-only platform support, another business, missing permissions, deleted customer.
4. Verify that 50 messages sent in short bursts do not produce 50 lead analyses; a greeting produces none; all background calls are reflected in the existing AI budget and plan thresholds. Test a business on a small plan: automated lead extraction must defer once the protected customer reply headroom is reached; live customer replies must retain their usual admission rules.
5. Test model prompt injection, false price/urgency, invented evidence ID, malformed JSON, provider 429/5xx/timeouts, queue-worker restart, two concurrent workers, repeated signed webhooks and out-of-order messages.
6. Test active guided case enrichment, closed-case preservation, separate new case after a later customer request, follow-up time zones, search, pagination and no accidentally overwritten private notes.
7. Test responsive layouts and keyboard navigation with many real tenants/contacts, without any production fixture rows.
8. Verify no non-greeting hardcoded WhatsApp response bypasses PR #5's final outbound guard.

**Verification update, 2026-11-18:** local formatting, lint, strict typecheck,
Portfolio production build, workspace units, 277 PostgreSQL/Redis integration
tests, six API E2E tests and six Chromium journeys passed across the full suites
and targeted reruns. New lead tests verify real PostgreSQL leases, 50-message
coalescing, independent opt-in, evidence validation, expired-worker recovery,
consent changes, customer deletion, owner-closed cases, audit and HTTP isolation.
The owner requested the combined PR #6 merge after these checks. Hosted CI and
live Meta/OpenRouter pilot results remain separate; local providers were fixtures.
See `IMPLEMENTATION_STATUS.md` and PR #6 for the recorded merge/check outcome.

## Future optional enhancements

Export with permission checks and safe CSV injection handling; contact-level multi-opportunity model; owner-assigned lead labels; owner-controlled follow-up reminders with Meta-compliant approved templates. None are claimed as implemented here.
