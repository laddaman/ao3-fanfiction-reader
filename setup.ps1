# One-step home setup for Windows. Run from an Administrator PowerShell in this folder:
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
# Safe to run again; it keeps existing secrets and data.
# "Continue": Windows PowerShell 5.1 turns harmless warnings from docker/tailscale into
# fatal errors under "Stop". Each step checks $LASTEXITCODE instead.
$ErrorActionPreference = "Continue"
Set-Location -Path $PSScriptRoot

function Say($msg)  { Write-Host "`n$msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "`nError: $msg" -ForegroundColor Red; exit 1 }
function Have($cmd) { return [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Fail "Run PowerShell as Administrator (right-click PowerShell > Run as administrator)." }

if (-not (Have "docker")) { Fail "Docker Desktop is not installed: https://www.docker.com/products/docker-desktop/" }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker Desktop is installed but not running. Open it, wait until it says 'Engine running', then retry." }
if (-not (Have "tailscale")) {
    $ts = "C:\Program Files\Tailscale\tailscale.exe"
    if (Test-Path $ts) { Set-Alias tailscale $ts -Scope Script } else { Fail "Tailscale is not installed: https://tailscale.com/download/windows" }
}

# 1. Secrets
$envPath = Join-Path $PSScriptRoot "server\.env"
if (-not (Test-Path $envPath)) {
    Copy-Item (Join-Path $PSScriptRoot "server\.env.example") $envPath
    Say "Created server\.env"
}
function New-Secret {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return -join ($bytes | ForEach-Object { $_.ToString("x2") })
}
$lines = [IO.File]::ReadAllText($envPath) -split "`r?`n"
foreach ($key in @("API_TOKEN", "EMAIL_WEBHOOK_SECRET")) {
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^$key=\s*$") { $lines[$i] = "$key=$(New-Secret)"; Write-Host "  generated $key" }
    }
}
# UTF-8 without BOM, Unix line endings: Docker reads this file.
[IO.File]::WriteAllText($envPath, ($lines -join "`n"), (New-Object Text.UTF8Encoding($false)))
function Get-EnvValue($key) {
    foreach ($l in $lines) { if ($l -match "^$key=(.*)$") { return $Matches[1] } }
}

# 2. Server
Say "Building and starting the server (first run takes a few minutes)..."
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Fail "docker compose failed. See the messages above." }
$up = $false
for ($i = 0; $i -lt 30; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop http://127.0.0.1:8000/health | Out-Null; $up = $true; break }
    catch { Start-Sleep -Seconds 2 }
}
if (-not $up) { Fail "Server did not start. See: docker compose logs fanfic" }
Write-Host "  server is up"

# 3. Tailscale
Say "Connecting Tailscale..."
tailscale status *> $null
if ($LASTEXITCODE -ne 0) { Fail "Tailscale is not logged in. Open Tailscale from the system tray and log in." }
# Private: the full API, reachable only by your own Tailscale devices (your phone).
tailscale serve --bg --https=8443 http://127.0.0.1:8000
if ($LASTEXITCODE -ne 0) { Fail "tailscale serve failed. Check that HTTPS Certificates is on in the Tailscale admin console (DNS page)." }
# Public: port 443 goes to the gatekeeper, which only passes /webhooks/email.
tailscale funnel --bg http://127.0.0.1:8080
if ($LASTEXITCODE -ne 0) {
    Write-Host "  Funnel was not enabled. Approve it with the link above, then run this script again."
    Write-Host "  (Everything else works without it; you just won't get AO3 email updates.)"
}

$hostName = "<this-pc>.<your-tailnet>.ts.net"
try { $hostName = ((tailscale status --json | Out-String | ConvertFrom-Json).Self.DNSName).TrimEnd(".") } catch {}

Say "Done! Current Tailscale sharing:"
tailscale serve status

Write-Host @"

--------------------------------------------------------------
In the app's Settings, enter:
  Server address:  https://${hostName}:8443
  API token:       $(Get-EnvValue "API_TOKEN")

For the AO3 email worker, set WEBHOOK_URL to:
  https://${hostName}/webhooks/email?secret=$(Get-EnvValue "EMAIL_WEBHOOK_SECRET")

Keep these private. They are also saved in server\.env.
--------------------------------------------------------------
"@
