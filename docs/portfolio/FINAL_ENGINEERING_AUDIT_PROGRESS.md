# Final engineering audit — persistent progress

28 November 2026. Overall status: **INCOMPLETE; production BLOCKED**.
Work one subsystem per milestone. No merge, deployment or paid model evaluation
is authorized by this report.

## Source and environment

Remote reliability HEAD was verified with `git ls-remote` and fetched:
`a6795554bdc5924007bc9c2e1e4bfc306088e757`, PR #15. The original checkout was
`main` at `45fa686`, 37 commits behind it. Its pre-existing changes to
`portfolio-automation.service.spec.ts` and `portfolio-whatsapp-menu.ts` remain
untouched in the original checkout, which is back on main.

Audit work uses the isolated managed `reliability-final-audit/whatsapp-portfoilo`
worktree on `codex/conversation-reliability-simplification` at the verified HEAD.
Node 26.7.0; pinned pnpm 11.16.0; frozen installation passed. Docker CLI 29.6.2,
Compose v5.3.1; daemon access was denied in the sandbox, and isolated PostgreSQL
and Redis connectivity have not yet been established. Initial Git/pnpm sandbox
network failures were resolved through authorized escalated execution.

## M01 — offline multilingual release gate

**Implemented and locally verified for this subsystem.** This does not accept
the nine reliability phases or certify production conversation quality.

### AUD-001: excessive rejection hidden by aggregate quality

Root cause: `infra/scripts/p3/release-evidence.mjs` checked per-language recall
and accuracy, but not the `answerable` denominator or `falseRejectionRate`
already produced by `reviewed-quality.mjs`. Only aggregate rejection was gated
by `promotion-gate.mjs`.

Reproduction: reject four answerable reviews in any one required language.
Aggregate rejection is 4/200 (2%), while the affected language rejects 4/67 or
4/66 (>5%). Language accuracy remains above 90%; the original gate incorrectly
returns eligible. Missing language-specific denominators also lacked a blocker.

Fix: each required language needs at least `minLanguageQueries` answerable
independent reviews and a finite rejection rate strictly below the existing
`maxFalseRejection`. Aggregate and deployment gates remain mandatory. Explicit
Node imports let the existing CLI pass repository ESLint. README documents the
denominator and strict threshold. No runtime model, business reply, schema,
security bypass or production action was introduced.

| Executed check                                     | Actual result                                                  |
| -------------------------------------------------- | -------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                   | PASS, pnpm 11.16.0                                             |
| New tests against original HEAD release module     | Expected RED: 13 tests, 8 pass, 5 fail                         |
| `node --test infra/scripts/p3/*.test.mjs` with fix | PASS: 53 tests; zero failures/skips                            |
| Changed JavaScript ESLint with zero warnings       | PASS                                                           |
| Changed JavaScript `node --check`                  | PASS                                                           |
| Changed JavaScript Prettier                        | PASS                                                           |
| `pnpm format:check`                                | FAIL: existing model-runtime syntax error and formatting drift |

Six added tests cover each language, absent/insufficient answerable samples,
allowed nonzero rejection and strict threshold equality. The 53 checks include
15 paired-review gate checks with synthetic verdicts, not actual AI responses.
Local evidence is in `.tmp/audit-m01/{red,green,format-workspace}.log` and
`audit-m01-install.log` in this worktree. Red reproduction copies the original
HEAD module and unchanged dependencies into a temporary directory with new tests.

### Discovered next blocker: AUD-002

`pnpm format:check` reports a TypeScript parser error at
`apps/api/src/portfolio/turns/portfolio-turn-model.service.ts:229:3287`.
Investigate and fix separately as M02; do not label whole-workspace verification
green based on the isolated JavaScript tests.

## Remaining milestones and evidence

| Milestone | Required work                                                                                         | Status      |
| --------- | ----------------------------------------------------------------------------------------------------- | ----------- |
| M02       | Model-runtime parser failure; toolchain/CI baseline; isolated DB/Redis; classify every check failure  | NEXT        |
| M03       | Runtime selection/context; original four-message trace; published evidence; multilingual continuity   | NOT STARTED |
| M04       | Tool/booking authorization; exact visible-slot tracking; concurrency; multi-mutation recovery         | NOT STARTED |
| M05       | Memory/objectives; correction; expiry; legacy reconciliation; complete erasure/replay                 | NOT STARTED |
| M06       | Verification/recovery/delivery; budgets; bounded retries; unresolved obligations; uncertain sends     | NOT STARTED |
| M07       | At least 250 meaningful scenarios in requested categories with independently reviewed actual outcomes | NOT STARTED |
| M08       | Authorized real-model evaluation; paired performance; Meta pilot; security and final release review   | NOT STARTED |

Full workspace lint/typecheck/units, PostgreSQL integration, API/browser E2E,
build, dependency audit, containers, chaos and hosted CI were not run in M01.
The original reported conversation has not been replayed. Real-model testing
requires an explicitly authorized budget and isolated credentials; live Meta
acceptance requires a test connection. No provider calls or production access
occurred. P-001–P-008 and all nine phases retain incomplete acceptance status.

## Final report tracking

The eight master-prompt deliverables remain pending their relevant audits:
`FINAL_AI_ARCHITECTURE_AUDIT.md`, `FINAL_BUG_REPORT.md`,
`FINAL_HARDCODING_AUDIT.md` (existing report requires fresh inventory),
`FINAL_250_SCENARIO_TEST_REPORT.md`, `FINAL_AI_BEHAVIOUR_EVALUATION.md`,
`FINAL_SECURITY_AND_PRIVACY_REPORT.md`, `FINAL_PERFORMANCE_REPORT.md`, and
`FINAL_PRODUCTION_READINESS_REPORT.md`. Existing similarly named reports are
historical evidence, not current acceptance. No unexecuted scenario is a pass.
