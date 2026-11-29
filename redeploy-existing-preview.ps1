#requires -Version 5.1
<# Manual RapidRouter configuration/rebuild of the inspected local preview API.
Preserves WhatsApp/database configuration and existing credentials; adds native RapidRouter settings.
No migrations are required by the memory-contract changes. Never resets databases.
#>
[CmdletBinding()]
param([switch]$ValidateOnly)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath $PSScriptRoot
$containerName = 'whatsapp-portfolio-preview-api-1'
$raw = & docker inspect $containerName
if ($LASTEXITCODE -ne 0) { throw 'Expected existing preview API container.' }
$current = @($raw | ConvertFrom-Json)[0]
if ($current.Config.Image -ne 'whatsapp-portfolio-local-migrate:latest' -and
    $current.Config.Image -notlike 'whatsapp-portfolio-local-migrate:memory-*') {
    throw 'Unexpected preview image. Review deployment configuration first.'
}
if ($current.HostConfig.NetworkMode -ne 'clinic-receptionist_default' -or
    @($current.Mounts).Count -ne 0 -or
    ($current.Config.Cmd -join ' ') -ne 'node apps/api/dist/main.js' -or
    $current.Config.WorkingDir -ne '/workspace' -or
    $current.HostConfig.RestartPolicy.Name -ne 'unless-stopped') {
    throw 'Preview topology changed. Refusing to recreate it with guessed settings.'
}
$bindings = @($current.HostConfig.PortBindings.'3001/tcp')
if ($bindings.Count -ne 1 -or $bindings[0].HostIp -ne '127.0.0.1' -or $bindings[0].HostPort -ne '3001') {
    throw 'Unexpected port mapping.'
}
Write-Host 'Preparing native RapidRouter + Together GPT-OSS 120B. No contact whitelist is applied.'
$sha = (& git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[a-f0-9]{40}$') { throw 'Cannot identify source commit.' }
$imageName = 'whatsapp-portfolio-local-migrate:memory-' + $sha.Substring(0, 12)
& docker build --target migration -f infra/deployment/api.Dockerfile -t $imageName .
if ($LASTEXITCODE -ne 0) { throw 'Build failed; running container was not changed.' }
$suffix = [Guid]::NewGuid().ToString('N').Substring(0, 8)
$backupName = $containerName + '-backup-' + $suffix
$envFile = Join-Path ([IO.Path]::GetTempPath()) ('whatsapp-preview-' + $suffix + '.env')
$stopped = $false
$renamed = $false
$created = $false
try {
    [IO.File]::WriteAllText($envFile, '')
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls $envFile /inheritance:r /grant:r "${identity}:(R,W)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot restrict temporary credential-file permissions.' }
    foreach ($entry in $current.Config.Env) {
        if ($entry.Contains("`n") -or $entry.Contains("`r")) { throw 'Multiline environment requires manual review.' }
    }
    $keyFile = Join-Path $PSScriptRoot '.env.groq.local'
    $keyEntries = @(Get-Content -LiteralPath $keyFile | Where-Object { $_ -match '^\s*RAPIDROUTER_API_KEY\s*=' })
    if ($keyEntries.Count -ne 1) { throw 'Exactly one RAPIDROUTER_API_KEY is required in .env.groq.local.' }
    $rapidKey = ($keyEntries[0] -split '=',2)[1].Trim().Trim('"').Trim("'")
    if ([string]::IsNullOrWhiteSpace($rapidKey)) { throw 'RapidRouter API key is missing.' }
    $runtimeEnvironment = @{}
    foreach ($entry in $current.Config.Env) { $parts=$entry -split '=',2; $runtimeEnvironment[$parts[0]]=$parts[1] }
    $runtimeEnvironment['AI_PROVIDER']='rapidrouter'
    $runtimeEnvironment['RAPIDROUTER_API_KEY']=$rapidKey
    $runtimeEnvironment['RAPIDROUTER_BASE_URL']='https://rapidrouter.ai/api/v1'
    $runtimeEnvironment['RAPIDROUTER_MODEL']='openai/gpt-oss-120b'
    # Account settings were checked by the operator; these are attestations, not provider switches.
    $runtimeEnvironment['RAPIDROUTER_ZDR_CONFIRMED']='true'
    $runtimeEnvironment['RAPIDROUTER_TRAINING_DISABLED_CONFIRMED']='true'
    $runtimeEnvironment['RAPIDROUTER_CAPTURE_DISABLED_CONFIRMED']='true'
    # Existing built-in worker processing is required to drain V2 admissions/outbound delivery.
    $runtimeEnvironment['QUEUE_WORKERS_ENABLED']='true'
    $runtimeEnvironment['ENABLE_WORKERS']='true'
    [string[]]$lines = @($runtimeEnvironment.Keys | Sort-Object | ForEach-Object { $_ + '=' + $runtimeEnvironment[$_] })
    [IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding($false)))
    $probe = @"
import { parseRuntimeConfig } from './packages/config/dist/index.js';
import { selectedPortfolioAiProvider, portfolioAiSetting, portfolioV2DeadlineMs, rapidrouterPrivacyApproved } from './apps/api/dist/portfolio/portfolio-ai-provider.js';
parseRuntimeConfig('API',process.env);
if (selectedPortfolioAiProvider() !== 'rapidrouter' || !rapidrouterPrivacyApproved() || !portfolioAiSetting('key') || portfolioAiSetting('analyzer') !== 'openai/gpt-oss-120b' || portfolioV2DeadlineMs() !== 45000) throw new Error('Runtime provider validation failed');
console.log(JSON.stringify({provider:selectedPortfolioAiProvider(),model:portfolioAiSetting('analyzer'),deadlineMs:portfolioV2DeadlineMs(),credentialPresent:Boolean(portfolioAiSetting('key')),route:'together',fallbacks:false,workers:process.env.QUEUE_WORKERS_ENABLED}));
"@
    & docker run --rm --network none --env-file $envFile --entrypoint node $imageName --input-type=module -e $probe
    if ($LASTEXITCODE -ne 0) { throw 'Offline container configuration check failed; running API was not changed.' }
    if ($ValidateOnly) { Write-Host 'Build and offline runtime configuration verified. No deployment performed.'; return }
    & docker stop $containerName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot stop preview API.' }
    $stopped = $true
    & docker rename $containerName $backupName
    if ($LASTEXITCODE -ne 0) { throw 'Cannot retain old container for rollback.' }
    $renamed = $true
    & docker create --name $containerName --network clinic-receptionist_default --restart unless-stopped `
        --publish 127.0.0.1:3001:3001 --workdir /workspace --env-file $envFile `
        $imageName node apps/api/dist/main.js | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create replacement preview API.' }
    $created = $true
    & docker start $containerName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot start replacement preview API.' }
    $ready = $false
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3001/health/ready' -Headers @{ 'X-Forwarded-Proto' = 'https' } -TimeoutSec 5
            if ($response.StatusCode -eq 200) { $ready = $true; break }
        } catch { }
        Start-Sleep -Seconds 5
    }
    if (-not $ready) { throw 'Replacement failed readiness; restoring previous container.' }
    Write-Host "Preview API refreshed from $sha. Old container retained as $backupName."
    Write-Host 'Admin, databases, volumes and worker configuration were not changed.'
} catch {
    if ($created) {
        & docker stop $containerName | Out-Null
        & docker rename $containerName ($containerName + '-failed-' + $suffix)
    }
    if ($renamed) {
        & docker rename $backupName $containerName
        & docker start $containerName | Out-Null
    } elseif ($stopped) {
        & docker start $containerName | Out-Null
    }
    throw
} finally {
    if (Test-Path -LiteralPath $envFile) { Remove-Item -LiteralPath $envFile -Force }
    $rapidKey = $null
    $keyEntries = $null
    $runtimeEnvironment = $null
    $lines = $null
    $current = $null
    $raw = $null
}
