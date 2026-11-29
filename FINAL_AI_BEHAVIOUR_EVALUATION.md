# AI behaviour evaluation

29 November 2026. **Acceptance INCOMPLETE; production BLOCKED.**

The exact reported sequence was replayed through signed ingress and actual
outbound processing: `whats your name ?`, `i want a wevsite`,
`i want a website`, `yes please schedule the meething`. Six deterministic
provider cases cover V1/V2 and original English, Hindi follow-ups and Hinglish
follow-ups. Tests inspect actual planner/composer history, saved source-backed
requirements, booking workflow stage, absence of premature appointments,
provider-send deduplication and signed duplicate delivery receipts.
`apps/api/test/p2-booking-actions.integration-spec.ts` emits
AUDIT_M03_FIXTURE_TRACE and AUDIT_M03_FIXTURE_STAGES. See the persistent report
for the executed affected suites and initial fixture failures.

Actual defect: provider timestamps have second precision, while recent history
used an exclusive timestamp cutoff. Same-second earlier input disappeared.
M03 includes the boundary while excluding current source IDs, future inputs,
failed drafts and foreign lanes. A real PostgreSQL regression failed before
the fix and passed after it. The fixture replay demonstrates context plumbing,
not real-model understanding of those words: the test provider supplies intended
analysis by step. No production phrase matcher or response was added.

Memory tests additionally reproduced and fixed expired-name resurrection and
false conflicts on fresh post-expiry statements. Booking tests reproduced and
fixed confirmation of an internally returned but unshown slot. These changes
remove concrete causes of incorrect context/actions; they do not measure
empathy, semantic intent accuracy or the deployed incident's actual fallback.

Round 2 adds verified engineering behavior: shared-span compatible actions,
fresh calendar reads during result-only recovery, effective booking identity
that rejects expired/conflicted names, and non-resolving partial-action replies.
Name/date questions remain OPEN after actual signed delivery; completed booking
controls resolve. A signed old source with future provider time reproduced
erased-memory resurrection; first-receipt checks now prevent that write and its
model/history exposure while preserving fresh sources. Exact suite scopes and
remaining limitations are in the persistent progress report. Fixture-provider
decisions still supply the semantic interpretation in these tests.

The deployed tenant's V1/V2 pin and provider execution trace are unavailable.
V1 uses contextual planning plus inherited workflows; V2 uses durable grouped
turns and generic typed actions. This audit does not claim V2 was the incident's
active engine. Compatible compound actions and journaled result reconstruction
now have local fixture evidence; pending mutation resumption, unsupported
conditional dependencies and legacy/invalid journals can still cause safe
deferral. The exact incident's live root cause remains unproven.

266 review cases now cover frustration, apology, uncertainty, pressure,
negation, changes of topic, language/code switching, objective ambiguity,
correction, privacy and operational failures. **0/266 real-model outcomes and
0/266 independent human reviews were executed.** Offline corpus/gate tests
passed 55/55; they are not assistant outcome grades. No model was allowed to
grade its own response as release evidence.

| Measurement                                      | Actual result                           |
| ------------------------------------------------ | --------------------------------------- |
| Real-model semantic intent accuracy              | Unmeasured; no paid calls authorized    |
| Answerable-request false rejection/fallback rate | Unmeasured; denominator absent          |
| Naturalness/emotional appropriateness            | Unreviewed on actual models             |
| Baseline/candidate paired quality                | Not executed                            |
| Live original WhatsApp reproduction              | Not executed; local fixture replay only |

Release still requires authorized isolated model evaluation, complete traces,
human review, per-language denominators and the existing strict quality gates.
No claim of zero unnecessary fallback or guaranteed natural conversation is made.
