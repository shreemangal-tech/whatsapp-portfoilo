#requires -Version 5.1
# Manual settings upload only. Does not deploy or restart anything.
[CmdletBinding()]
param([string]$Server)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Server)) { $Server = Read-Host 'VPS SSH address (root@your-server-IP)' }
if ($Server.StartsWith('-') -or $Server -notmatch '^[A-Za-z0-9_.@:\-]+$') { throw 'Invalid SSH address.' }
$secret = $null
$payload = $null
try {
    $entries = @(Get-Content -LiteralPath (Join-Path $PSScriptRoot '.env.groq.local') | Where-Object { $_ -match '^\s*RAPIDROUTER_API_KEY\s*=' })
    if ($entries.Count -ne 1) { throw 'Exactly one RAPIDROUTER_API_KEY is required.' }
    $secret = ($entries[0] -split '=',2)[1].Trim().Trim('"').Trim("'")
    if ($secret -notmatch '^[A-Za-z0-9_\-.]+$') { throw 'Unexpected API key format; no key was uploaded.' }
    $payload = @"
AI_PROVIDER=rapidrouter
RAPIDROUTER_API_KEY=$secret
RAPIDROUTER_BASE_URL=https://rapidrouter.ai/api/v1
RAPIDROUTER_MODEL=openai/gpt-oss-120b
RAPIDROUTER_ZDR_CONFIRMED=true
RAPIDROUTER_TRAINING_DISABLED_CONFIRMED=true
RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED=true
"@
    # Secret travels through encrypted SSH stdin, never as a command argument.
    $remote = 'set -eu; umask 077; test -d /etc/whatsapp-portfolio; f=/etc/whatsapp-portfolio/.env.rapidrouter.local; if test -f "$f"; then cp -p "$f" "$f.backup-$(date +%Y%m%d%H%M%S)"; fi; cat > "$f"; chmod 600 "$f"'
    $payload | & ssh $Server $remote
    if ($LASTEXITCODE -ne 0) { throw 'SSH settings upload failed. No redeploy was attempted.' }
    Write-Host 'RapidRouter-only settings uploaded. Existing server environment, databases and containers were not changed.'
} finally {
    $secret = $null
    $payload = $null
    $entries = $null
}
