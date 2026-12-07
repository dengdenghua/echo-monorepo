#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const getFlag = (name, def = "") => {
    const idx = argv.indexOf(name);
    return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : def;
  };
  return {
    appKind: getFlag("--app", "ai") === "os" ? "os" : "ai",
    portableDir: path.resolve(
      getFlag(
        "--portable",
        path.join(MONOREPO_ROOT, "dist-portable", getFlag("--app", "ai") === "os" ? "echo-os-win-x64" : "echo-ai-win-x64"),
      ),
    ),
    outDir: path.resolve(
      getFlag(
        "--out",
        path.join(MONOREPO_ROOT, "dist-release", getFlag("--app", "ai") === "os" ? "echo-os-win-x64" : "echo-ai-win-x64"),
      ),
    ),
    verifyOnly: argv.includes("--verify-only"),
  };
}

function collectFiles(rootDir, baseDir = rootDir) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push({ abs: full, rel: path.relative(baseDir, full).replace(/\\/g, "/") });
    }
  }
  return files;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function buildInnoSetupScript({ appDisplay, appSlug, appVer, portableDir, entryScript }) {
  const guid = appSlug === "EchoAI" ? "{{8B7D4C32-4C9A-4E12-A211-9D381E201A01}" : "{{8B7D4C32-4C9A-4E12-A211-9D381E201B02}";
  return `; Auto-generated per-user Inno Setup script (zero UAC elevation required)
[Setup]
AppId=${guid}
AppName=${appDisplay}
AppVersion=${appVer}
DefaultDirName={localappdata}\\Programs\\${appSlug}
DefaultGroupName=${appDisplay}
PrivilegesRequired=lowest
OutputBaseFilename=${appSlug}-Setup-${appVer}-win-x64
Compression=lzma2
SolidCompression=yes
UninstallDisplayIcon={app}\\echo-runtime\\echo_shell.exe

[Files]
Source: "${portableDir}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\\${appDisplay}"; Filename: "cmd.exe"; Parameters: "/c node ""{app}\\${entryScript}"""
Name: "{autodesktop}\\${appDisplay}"; Filename: "cmd.exe"; Parameters: "/c node ""{app}\\${entryScript}"""
Name: "{group}\\Uninstall ${appDisplay}"; Filename: "{uninstallexe}"

[Registry]
Root: HKCU; Subkey: "Software\\Classes\\echo"; ValueType: string; ValueName: ""; ValueData: "URL:Echo Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\\Classes\\echo"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\\Classes\\echo\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: "cmd.exe /c node ""{app}\\${entryScript}"" ""%1"""
`;
}

function buildPowerShellInstaller({ appDisplay, appSlug, portableDir, entryScript }) {
  return `param(
  [string]$SourceDir = "${portableDir}",
  [string]$InstallDir = "$env:LOCALAPPDATA\\Programs\\${appSlug}",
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
  $target = Join-Path $SourceDir ($rel -replace "/", "\\")
  if (-not (Test-Path $target)) { throw "Missing file: $rel" }
  $actual = (Get-FileHash -Path $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $expected) { throw "Checksum mismatch for $rel" }
}

Write-Host "[2/4] Installing ${appDisplay} to $InstallDir ..."
New-Item -ItemType Directory -Force $InstallDir | Out-Null
Copy-Item -Path (Join-Path $SourceDir "*") -Destination $InstallDir -Recurse -Force

Write-Host "[3/4] Registering HKCU echo:// protocol & shortcuts..."
New-Item -Path "HKCU:\\Software\\Classes\\echo\\shell\\open\\command" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\\Software\\Classes\\echo" -Name "(Default)" -Value "URL:Echo Protocol"
Set-ItemProperty -Path "HKCU:\\Software\\Classes\\echo" -Name "URL Protocol" -Value ""
Set-ItemProperty -Path "HKCU:\\Software\\Classes\\echo\\shell\\open\\command" -Name "(Default)" -Value "cmd.exe /c node \`"$InstallDir\\${entryScript}\`" \`"%1\`""
if (-not $NoShortcut) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\${appDisplay}.lnk")
  $lnk.TargetPath = "cmd.exe"
  $lnk.Arguments = "/c node \`"$InstallDir\\${entryScript}\`""
  $lnk.WorkingDirectory = $InstallDir
  $lnk.Save()
}

Write-Host "[4/4] Running post-install zero-config doctor..."
& node (Join-Path $InstallDir "${entryScript}") --doctor
if ($LASTEXITCODE -ne 0) { throw "Post-install doctor failed" }
Write-Host "Installed ${appDisplay} cleanly."
`;
}

function verifyReleaseDir(portableDir, outDir, appSlug) {
  const sumsPath = path.join(outDir, "SHA256SUMS.txt");
  const issPath = path.join(outDir, `${appSlug}-Setup.iss`);
  const ps1Path = path.join(outDir, `Install-${appSlug}.ps1`);
  const cmdPath = path.join(outDir, `Install-${appSlug}.cmd`);
  const feedPath = path.join(outDir, "latest-win.json");

  for (const required of [sumsPath, issPath, ps1Path, cmdPath, feedPath]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Missing release artifact: ${required}`);
    }
  }
  const lines = fs.readFileSync(sumsPath, "utf8").trim().split(/\r?\n/).filter(Boolean);
  let verified = 0;
  for (const line of lines) {
    const [expected, rel] = line.split("  ");
    const abs = path.join(portableDir, rel);
    if (!fs.existsSync(abs)) throw new Error(`Missing portable file: ${rel}`);
    const actual = sha256File(abs);
    if (actual !== expected) throw new Error(`SHA-256 mismatch for ${rel}`);
    verified += 1;
  }
  const feed = JSON.parse(fs.readFileSync(feedPath, "utf8"));
  return { ok: true, verifiedFiles: verified, feed, outDir };
}

function main() {
  const { appKind, portableDir, outDir, verifyOnly } = parseArgs(process.argv.slice(2));
  const isAi = appKind === "ai";
  const appSlug = isAi ? "EchoAI" : "EchoOS";
  const appDisplay = isAi ? "Echo AI" : "ECHO OS";
  const entryScript = isAi ? "start-echo-ai.mjs" : "start-echo-os.mjs";

  if (verifyOnly) {
    const res = verifyReleaseDir(portableDir, outDir, appSlug);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  const manifestPath = path.join(portableDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Portable bundle not found at ${portableDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const appVer = manifest.version || "0.3.0";

  fs.mkdirSync(outDir, { recursive: true });
  const files = collectFiles(portableDir);
  const checksumLines = files.map((f) => `${sha256File(f.abs)}  ${f.rel}`);
  const sumsContent = checksumLines.join("\n") + "\n";
  fs.writeFileSync(path.join(outDir, "SHA256SUMS.txt"), sumsContent, "utf8");

  fs.writeFileSync(
    path.join(outDir, `${appSlug}-Setup.iss`),
    buildInnoSetupScript({ appDisplay, appSlug, appVer, portableDir, entryScript }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(outDir, `Install-${appSlug}.ps1`),
    buildPowerShellInstaller({ appDisplay, appSlug, portableDir, entryScript }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(outDir, `Install-${appSlug}.cmd`),
    `@echo off\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-${appSlug}.ps1" %*\n`,
    "utf8",
  );

  const bundleDigest = crypto.createHash("sha256").update(sumsContent).digest("hex");
  const feed = {
    version: appVer,
    app: appKind,
    platform: "win32",
    arch: "x64",
    zeroElectron: true,
    releaseDate: new Date().toISOString(),
    sha256: bundleDigest,
    fileCount: files.length,
    installerScript: `Install-${appSlug}.ps1`,
    innoScript: `${appSlug}-Setup.iss`,
  };
  fs.writeFileSync(path.join(outDir, "latest-win.json"), JSON.stringify(feed, null, 2) + "\n", "utf8");
  const verified = verifyReleaseDir(portableDir, outDir, appSlug);
  console.log(JSON.stringify(verified, null, 2));
}

main();
