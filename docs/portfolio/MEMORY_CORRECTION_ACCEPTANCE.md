# Memory correction and evidence-value acceptance — 2026-11-29

Starting commit: 9ae1a0ad7cf14c628e6cab27ee12c8c476445a0f. Targeted synthetic memory acceptance now passes. This is not production approval or a claim that every product journey has been tested.

## Fix and preserved invariants

The prior raw outputs chose RECORD_MEMORY for replacement values or NO_ACTION in the presence of conflicts. The executor was not dropping valid corrections. Its existing CORRECT_MEMORY handler already preserves history transactionally and requires a current independently authorized target.

The action schema expects factRef, whereas model-facing customerFacts and memoryConflicts exposed references as id. Both projections now include an explicit factRef alias of the same authoritative ID. No fact, scope, status, visibility rule or authorization is changed. The generic analysis instruction explicitly maps correction references to those supplied fields and explains that unambiguous current correction can resolve an earlier conflict. Contradictory statements, hypothetical values and questions do not become correction authority.

Exact quote validation previously established source provenance but did not establish quote granularity: the complete introductory phrase could be stored as the field value. Analysis now requires the smallest verbatim field-value quotation, excluding attribution and unrelated material. Independent authorization separately rejects inappropriate introductory/unrelated content. No regex/name extraction, keyword detection, synthesized quote, automatically converted action, or backend overwrite rule was added.

The existing supersession transaction, partial ACTIVE uniqueness constraint, current source offsets, provenance, epoch/revision fences, authorization receipts, erasure/tombstone checks, history retention, composition evidence manifest and independent reply verification remain intact. No migrations are introduced.

## Actual live results

Provider remained RapidRouter / Together / openai/gpt-oss-120b, low reasoning. Both runs used synthetic businesses and customers only, recording Meta delivery, strict original schemas, required-parameter routing, no provider fallback, and the test-only 120-second deadline. No live WhatsApp or production request was sent.

| Scenario                                                    | Actual customer reply                                                                                                                                                                                         | Turn latency | Input tokens | Output tokens |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----------: | -----------: | ------------: |
| Fresh identity                                              | Your name Rahul and company ABC Fashion have been recorded.                                                                                                                                                   |      12.599s |         9763 |          1071 |
| Requirements and budget                                     | Your project inquiry for an ecommerce website has been created, and the requirement and budget (30000) have been recorded.                                                                                    |      16.693s |        13742 |          1529 |
| Recall                                                      | Your name is Rahul, your company name is ABC Fashion, your budget is 30000, and your website requirement is an ecommerce website.                                                                             |       7.358s |         7373 |           628 |
| Explicit correction in the retained conflicted conversation | Your company name has been updated to XYZ Studio and your budget has been updated to 35000.                                                                                                                   |      24.562s |        19153 |          1539 |
| Corrected recall plus services                              | Your name is Rahul, your company name is XYZ Studio, your budget is 35000, and your website requirement is an ecommerce website. We offer website design and development services, including ecommerce sites. |       8.895s |         9996 |           878 |

Every mutation was independently authorized and every sent reply independently accepted. Exact fresh identity values are Rahul and ABC Fashion, not introductory phrases. Requirement=ecommerce website and budget=30000 are committed under one inquiry. The correction used CORRECT_MEMORY, activated XYZ Studio and 35000, and superseded both original values and earlier conflict rows. Those historical rows remain linked through supersededById. Name and requirement remain unchanged. Corrected recall made no memory changes. No new conflict was needed for the explicit replacement.

The source reports contain each stage's output, token/reasoning counts, cost, latency, verification decisions and database rows. Local ignored consolidated evidence: .tmp/rapidrouter-correction-value-summary.json, referencing rapidrouter-correction-value-results/20261129_233658_3c9e6447.json and rapidrouter-value-fresh-results/20261129_233831_6ee32247.json. No raw customer diagnostics or keys are committed.

Spend: 16 provider requests; USD 0.01239105. At RapidRouter's returned INR 96.66/USD this is INR 1.197718893, leaving approximately INR 1.087437867 of the authorized evaluation balance. No further inference is running.

## Checks and limitations

327 deterministic V1 provider / V2 turn tests passed. All 28 focused PostgreSQL memory/history/erasure/crash-recovery tests passed with factRef-to-ID regression assertions. All 102 focused booking integration tests passed, including transactional scheduling, authorization, notification fallback and recovery cases. Total: 457 regression tests across the exercised surfaces; this is not proof of every product journey. Changed-file strict lint, API typecheck, formatting and API production build passed. Booking evidence is retained in .tmp/memory-fix-booking-regression.log. No full workspace, browser or live Meta acceptance is claimed.

The test-only timeout is not the production deadline. Correction took 24.562s including application work and is close to the unchanged shared 25-second AI deadline; these samples do not establish latency reliability under load. Production privacy approval remains blocked by the previously documented RapidRouter disconnected-response retention uncertainty.

## Inspected deployment and manual commands

The running API is the manually managed whatsapp-portfolio-preview-api-1 container, image whatsapp-portfolio-local-migrate:latest, command node apps/api/dist/main.js, working directory /workspace, restart unless-stopped, network clinic-receptionist_default, loopback port 3001, no mounts. Admin is a separate whatsapp-portfolio-preview-admin-1 container, image whatsapp-portfolio-local-admin:latest on port 3000. Their labels do not identify a Compose deployment. The PostgreSQL/Redis containers are managed by D:/Project/New folder/infra/docker/compose.yaml; that file starts databases only.

The repository's infra/deployment/compose.production.yaml describes a different stack (api, worker, admin, edge, migrate); do not use it to recreate the inspected preview by guessing missing environment settings. Its standard deploy script also defaults to origin/main; it is not appropriate for this isolated branch.

IMPORTANT: the running preview API has no AI_PROVIDER, API-key or model environment entries. Application provider selection currently supports Groq/OpenRouter; RapidRouter was exercised through the isolated test transport overlay. Copying .env.groq.local into the image or assigning its RapidRouter key to OpenRouter does not configure a correct RapidRouter integration. A rebuild alone cannot enable the tested Together path for WhatsApp. This remains a deployment/configuration blocker; no claim is made that the following code-only refresh enables it.

For a manual code-only refresh from this local checkout, with the current preview settings preserved:

```powershell
powershell.exe -NoProfile -File "C:\Users\LENOVO\.codex\worktrees\reliability-final-audit\whatsapp-portfoilo\redeploy-existing-preview.ps1"
docker ps --filter "name=whatsapp-portfolio-preview-api-1"
docker logs --tail 50 whatsapp-portfolio-preview-api-1
```

The prepared runner has been syntax-checked, NOT executed. It builds only the API's existing migration-target image, keeps the old container for rollback, recreates the API with its existing environment/network/port/command, checks readiness, and restores the old container if readiness fails. Temporary environment data is permission-restricted, never printed and cleared afterward. It never resets, migrates, recreates or removes the databases or volumes. No migration command is required for these source-only changes. Admin has no changed source and does not require rebuild/restart. Do not treat this code-only command as approval to send real customer data through RapidRouter.
