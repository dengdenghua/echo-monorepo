# Boot and manage real ECHO OS appliance inside Hyper-V WSL2 Debian-13 Linux VM
# Keep ASCII-only for Windows PowerShell 5.1 safety.
param(
  [switch]$SkipBuild,
  [switch]$StatusOnly,
  [string]$WslDistro = 'Debian-13'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = 'E:\AGENT\echo-monorepo'
$DesktopRoot = Join-Path $RepoRoot 'apps\echo-os-desktop'
$DistIndex = Join-Path $DesktopRoot 'dist\index.html'

if (-not $StatusOnly) {
  if (-not $SkipBuild -or -not (Test-Path -LiteralPath $DistIndex)) {
    Write-Host '[echo-vm] Building echo-os-desktop production bundle...'
    $env:GOMAXPROCS = '2'
    $env:NODE_OPTIONS = '--max-old-space-size=3584'
    Push-Location $DesktopRoot
    try {
      & pnpm.cmd build
      if ($LASTEXITCODE -ne 0) {
        throw "Frontend build failed with exit code $LASTEXITCODE"
      }
    } finally {
      Pop-Location
    }
  } else {
    Write-Host "[echo-vm] Using existing build at $DistIndex"
  }

  Write-Host "[echo-vm] Bootstrapping and starting echo-os-vm.service inside $WslDistro..."
  & wsl.exe -d $WslDistro -u root -- bash /mnt/e/AGENT/echo-monorepo/scripts/linux-vm-bootstrap.sh
  if ($LASTEXITCODE -ne 0) {
    throw "Linux VM bootstrap failed with exit code $LASTEXITCODE"
  }
} else {
  Write-Host "[echo-vm] Inspecting echo-os-vm.service status inside $WslDistro..."
  & wsl.exe -d $WslDistro -u root -- systemctl status echo-os-vm.service --no-pager -l
}

Write-Host '[echo-vm] Probing VM HTTP endpoint from Windows host (http://localhost:18100/)...'
$resp = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:18100/' -TimeoutSec 10
Write-Host ("[echo-vm] Windows host HTTP GET http://localhost:18100/ -> {0} ({1} bytes)" -f $resp.StatusCode, $resp.Content.Length)
Write-Host '[echo-vm] Desktop URL ready: http://localhost:18100/#/desktop'
