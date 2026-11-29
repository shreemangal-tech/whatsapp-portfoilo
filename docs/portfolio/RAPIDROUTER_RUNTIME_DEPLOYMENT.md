# Native RapidRouter integration and MilesWeb redeployment — 2026-11-30

Native runtime implementation is ready for operator redeployment. No automatic deployment or main merge occurred. Existing WhatsApp routing, signatures, business accounts, appointments, memory, authorization and data are preserved. There is no phone-number allowlist. The earlier test-number restriction was explicitly cancelled by the user.

## Runtime configuration

AI_PROVIDER=rapidrouter selects the shared application transport for V1/V2, lead extraction and other existing shared AI consumers. The server reads RAPIDROUTER_API_KEY and RAPIDROUTER_MODEL, independently of Groq/OpenRouter credentials. Endpoint is fixed to https://rapidrouter.ai/api/v1/chat/completions; model is openai/gpt-oss-120b; route is Together only, allow_fallbacks=false, require_parameters=true, low reasoning, strict original response_format. Price ceilings are USD 0.15 input / 0.60 output per million tokens. A response reporting a different provider is rejected. No customer context, prompts, schema validation or memory behavior was changed.

Account ZDR, training-disabled and capture-disabled attestations are required. OpenRouter request-level privacy parameters are deliberately not used as a claim that RapidRouter enforces those controls. Opt-in response cache headers are false and no Idempotency-Key is sent. RapidRouter's disconnected-response retention uncertainty remains a production privacy acceptance blocker; enabling native runtime is not a new provider-side privacy guarantee.

RapidRouter verification/lead reasoning reserves use the existing reasoning-capable token limits. Existing Groq/OpenRouter selections retain their settings and behavior. Sanitized RAPIDROUTER_AI_CALL logs contain stage, model, outcome, duration and reported usage/cost, never prompts or keys.

The prior 24.562-second correction sample had little headroom against the shared 25-second V2 deadline. RapidRouter now has a bounded 45-second V2 deadline, inside the existing 60-second worker lease; Groq/OpenRouter keep 25 seconds. Existing fencing and current-lease checks are unchanged. This provides headroom, not a latency or throughput guarantee.

## Actual verification

345 API provider/V1/V2/lead regression tests passed, plus 13 runtime-config tests. Strict changed-file API lint, config-package lint and API/config typechecks passed. An API Docker image was built successfully (sha256:40b388ba9b748c6ef58ee27d9a71be0d043dbc74fa6e1391c35d59ae8a0318c8). A temporary network-isolated container loaded the existing local key through a restricted temporary env file and verified provider=rapidrouter, model=openai/gpt-oss-120b, deadline=45000, credentialPresent=true, route=together, fallbacks=false. It did not bootstrap the application, access a database or make an inference call. Both PowerShell runners and the POSIX VPS runner were syntax-checked. No paid calls were made in this integration task; the previous remaining evaluation balance is unchanged.

The final lint-only empty-setting expression cleanup is behavior equivalent to the Docker-verified expression. Source tests and typechecks cover it. The existing running API/worker were never replaced. Native routing has deterministic request/response coverage; the first actual WhatsApp native-runtime test remains for the operator after redeployment. Prior paid synthetic conversation acceptance used the same endpoint/model/Together request policy through the isolated transport.

## Correct existing server

Recent deployment chats establish a MilesWeb Linux VPS: repository /opt/whatsapp-portfolio, Compose project whatsapp-portfolio, containers whatsapp-portfolio-api-1 and whatsapp-portfolio-worker-1, base file infra/deployment/compose.production.yaml plus /etc/whatsapp-portfolio/compose.milesweb.yaml. The existing server env is discovered from the API container's Compose label. The local preview container is a different environment and must not be confused with this VPS.

### 1. Windows PowerShell: upload only the existing RapidRouter key/settings

```powershell
powershell.exe -NoProfile -File "C:\Users\LENOVO\.codex\worktrees\reliability-final-audit\whatsapp-portfoilo\upload-rapidrouter-vps-settings.ps1"
```

Enter the existing VPS SSH address, such as root@your-server-IP, when prompted. The runner reads only RAPIDROUTER_API_KEY from .env.groq.local. It sends that key and the required settings through encrypted SSH stdin, not command arguments, into /etc/whatsapp-portfolio/.env.rapidrouter.local with mode 600. Existing copies are backed up; existing main env, Groq/OpenRouter keys and databases are not overwritten. It does not deploy. Do not paste the key into chat or print either env file.

### 2. Existing VPS terminal (root@server): deploy the reliability branch

```sh
cd /opt/whatsapp-portfolio
git diff --quiet && git diff --cached --quiet &&
git fetch origin codex/reliability-groq-final &&
git switch --detach FETCH_HEAD &&
sh infra/scripts/redeploy-rapidrouter-milesweb.sh
```

No main merge is performed. The runner checks the rendered API and worker environment, including the external MilesWeb override, before modifying containers. It backs up the old API/worker/admin images and prints a retained rollback.sh path. It then rebuilds those services and the existing migration image, runs only the repository's forward migration deploy command, and recreates API/worker/admin with the existing project/network/volumes/settings. It does not run down, reset, volume removal or database replacement. This provider integration adds no migration; the normal migration-deploy step safely applies any previously unapplied release migrations. Readiness and runtime provider/key-presence/release checks must pass.

Use the printed `sh /etc/whatsapp-portfolio/rollback-rapidrouter-<timestamp>/rollback.sh` command if application rollback is needed. It restores the old application images and original server env; it does not roll back schema or delete data. Do not run the old main-default deploy script for this branch.

### Logs and status on the VPS

```sh
docker logs --since 5m -f whatsapp-portfolio-api-1
docker logs --since 5m -f whatsapp-portfolio-worker-1
```

AI-only worker view:

```sh
docker logs --since 5m -f whatsapp-portfolio-worker-1 2>&1 | grep --line-buffered -E 'RAPIDROUTER_AI_CALL|BUSINESS_AI_PROVIDER_FAILURE|PORTFOLIO_'
```

Show release/provider without credentials:

```sh
for service in api worker; do
  docker exec "whatsapp-portfolio-${service}-1" node -e 'console.log({release:process.env.APP_RELEASE,provider:process.env.AI_PROVIDER,model:process.env.RAPIDROUTER_MODEL,keyPresent:Boolean(process.env.RAPIDROUTER_API_KEY)})'
done
```

No automatic test-number restriction or WhatsApp workflow change is introduced. Existing owner AI opt-in and V1/V2 business/runtime settings remain authoritative; provider configuration does not silently migrate a business to a different engine or opt it into AI. Production acceptance is still not claimed merely because a build or configuration probe passed.
