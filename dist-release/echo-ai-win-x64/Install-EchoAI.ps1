param(
  [string]$SourceDir = "E:\AGENT\echo-monorepo\dist-portable\echo-ai-win-x64",
  [string]$InstallDir = "$env:LOCALAPPDATA\Programs\EchoAI",
  [switch]$NoShortcut
)
$ErrorActionPreference = "Stop"
$checksumFile = Join-Path $PSScriptRoot "SHA256SUMS.txt"
if (-not (Test-Path $checksumFile)) { throw "Missing SHA256SUMS.txt" }

Write-Host "[1/4] Verifying SHA-256 bundle integrity..."
foreach ($line in (Get-Content $checksumFile)) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $parts = $line -split "  ", 2
  $expected = $parts[0].Trim().ToLowerInvariant()
  $rel = $parts[1].Trim()
  $target = Join-Path $SourceDir ($rel -replace "/", "\")
  if (-not (Test-Path $target)) { throw "Missing file: $rel" }
  $actual = (Get-FileHash -Path $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) { throw "Checksum mismatch for $rel" }
}

Write-Host "[2/4] Installing Echo AI to $InstallDir ..."
New-Item -ItemType Directory -Force $InstallDir | Out-Null
Copy-Item -Path (Join-Path $SourceDir "*") -Destination $InstallDir -Recurse -Force

Write-Host "[3/4] Registering HKCU echo:// protocol & shortcuts..."
New-Item -Path "HKCU:\Software\Classes\echo\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Classes\echo" -Name "(Default)" -Value "URL:Echo Protocol"
Set-ItemProperty -Path "HKCU:\Software\Classes\echo" -Name "URL Protocol" -Value ""
Set-ItemProperty -Path "HKCU:\Software\Classes\echo\shell\open\command" -Name "(Default)" -Value "cmd.exe /c node `"$InstallDir\start-echo-ai.mjs`" `"%1`""
if (-not $NoShortcut) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Echo AI.lnk")
  $lnk.TargetPath = "cmd.exe"
  $lnk.Arguments = "/c node `"$InstallDir\start-echo-ai.mjs`""
  $lnk.WorkingDirectory = $InstallDir
  $lnk.Save()
}

Write-Host "[4/4] Running post-install zero-config doctor..."
& node (Join-Path $InstallDir "start-echo-ai.mjs") --doctor
if ($LASTEXITCODE -ne 0) { throw "Post-install doctor failed" }
Write-Host "Installed Echo AI cleanly."
