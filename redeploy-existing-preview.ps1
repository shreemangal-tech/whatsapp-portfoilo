#requires -Version 5.1
<# Manual code-only refresh of the inspected local preview API.
Preserves its existing environment; does NOT configure RapidRouter or approve production.
No migrations are required by the memory-contract changes. Never resets databases.
#>
[CmdletBinding()]
param()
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
Write-Warning 'Code-only refresh: existing provider configuration is preserved. This does not enable RapidRouter or establish production readiness.'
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
    [IO.File]::WriteAllLines($envFile, [string[]]$current.Config.Env, (New-Object Text.UTF8Encoding($false)))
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
    $current = $null
    $raw = $null
}

