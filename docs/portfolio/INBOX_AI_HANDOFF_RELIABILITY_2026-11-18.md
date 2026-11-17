# WhatsApp Portfolio — Inbox and AI handoff reliability

Branch: `fix/whatsapp-inbox-ai-handoff-reliability-20261118`  
Baseline: `main@12adc918426002a4c2142fcf6d0b24516229d6dc`  
Scope: source-code changes and regression cases only; no production database edits or claims of verified Meta delivery.

## Customer impact being addressed

A previous AI fallback could mark an Inbox conversation as `HUMAN`. Once that happens, the standard conversation automation intentionally bypasses further messages. Repeated greetings may then look unanswered despite an earlier outgoing fallback. The support screenshot also displayed a read-only platform user beside an imperative “Review inquiries” action, showed a generic “Live” connection label, and did not clearly explain old handoffs without a reason.

## Changes

1. **Temporary OpenRouter failures do not permanently stop the bot.** Provider transport errors, HTTP 429/5xx, and request deadlines produce a neutral retry/OWNER prompt while preserving `BOT` mode. Unsupported facts, unsafe/invalid evidence, hard provider errors, and exhausted quotas continue to require human assistance.
2. **Pending AI handoff greetings get one safe acknowledgement.** For a `HUMAN` conversation with `AI_FALLBACK`, no owner takeover, and a new verified greeting after the original handoff, the inbound worker may stage a status acknowledgement if it finds neither a human reply since that handoff nor a recent bot message in the last 15 minutes. It never restarts AI or overwrites the owner's handoff.
3. **Owner handoff email recovery.** With verified-owner email and per-business opt-in configured, retry unresolved handoffs for seven days, including legacy entries without a recorded reason. The claim and existing duplicate guard remain in effect.
4. **Truthful Inbox UI.** Show “Awaiting owner” rather than ambiguous “Waiting”, indicate an AI-answer failure, and explain legacy handoffs without metadata.
5. **Support read-only clarity.** Show “View inquiries” instead of “Review inquiries” for the platform-support role. Counts refer to stored `NEW` inquiry records rather than unread WhatsApp chat messages.
6. **Live-update clarity.** Label the streaming indicator “Live updates”; it is not a Meta/AI readiness guarantee.

No business facts, prices, customer identity, WhatsApp delivery, or meeting results are hardcoded into the changes. The status acknowledgement and retry notice are generic operational explanations, not business knowledge.

## Regression scenarios

- New `BOT` conversation + “Hi” returns the configured menu without needing OpenRouter.
- Published FAQ answered by AI uses only approved evidence. Unknown/unsupported business facts still use the human owner path.
- AI timeout or 429/5xx: send the neutral temporary-unavailable reply, remain in `BOT`, and permit a new verified inbound attempt without an automatic permanent handoff.
- AI-generated unsupported claim or insufficient evidence: never fabricate an answer and preserve `HUMAN` escalation.
- `HUMAN` / `AI_FALLBACK` + new “Hi” after cooldown + no owner reply: stage one acknowledgement, keep `HUMAN`. Repeated greeting within cooldown: no second status message.
- `HUMAN` after an actual owner takeover, explicit owner request, or existing owner response: **no** automated acknowledgement.
- Older pending handoff with null reason: keep visible in owner Inbox; opt-in email retry can still locate it if it is within the recovery window.
- Platform owner support: can view conversation and inquiries but cannot respond, edit, or change booking decisions; CTA says “View inquiries”.
- Inbox “Live updates” must not be interpreted as WhatsApp connected, customer message delivered, or AI enabled.
- Existing historical `NEW` inquiries remain data; do **not** silently delete, mutate, or reclassify legitimate records during an application deployment.

## Verification gate before merge

The new unit tests and Playwright assertion are **written, not executed by this GitHub connector workflow**. On the branch head, execute repository formatting, lint, strict TypeScript check, API unit tests, Postgres integration tests, admin browser tests (including 320/390/768/1440 px), and the production build. Verify a real, signed Meta inbound/outbound pilot in a staging tenant with valid OpenRouter and Meta credentials, including a timeout/429 fault injection, an owner takeover, and an old handoff. Reconcile any runtime and test failures before merging.

The related mainline Actions runs previously failed without executed test steps; this is a verification blocker, not a basis for assuming code tests succeeded.

## Deployment and existing data

- These commits do not change PostgreSQL records or the live deployment.
- Historical handoffs with no `handoffReason` should continue requiring owner attention. Do not infer their cause or silently resume AI.
- Historical inquiry records may include earlier automatic captures. They are **not** unread-message counts. Business owners should review those records rather than running destructive bulk cleanup.
- Email delivery requires the existing verified owner, configured mail provider, and owner opt-in; it is not guaranteed merely because a message is in `HUMAN` mode.
