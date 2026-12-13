#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { desktopApp, requireFiles, sha256File } from "./package-common.mjs";
import { readWindowsManifest, rendererDirName, verifyFreshWindowsRenderer } from "./windows-renderer-root.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const getFlag = (name, def = "") => {
    const idx = argv.indexOf(name);
    return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : def;
  };
  const appKind = getFlag("--app", "ai");
  if (!["ai", "os"].includes(appKind)) throw new Error("Expected --app ai or --app os");
  return {
    appKind,
    portableDir: path.resolve(
      getFlag(
        "--portable",
        path.join(MONOREPO_ROOT, "dist-portable", `echo-${appKind}-win-x64`),
      ),
    ),
    outDir: path.resolve(
      getFlag(
        "--out",
        path.join(MONOREPO_ROOT, "dist-release", `echo-${appKind}-win-x64`),
      ),
    ),
    verifyOnly: argv.includes("--verify-only"),
  };
}

function collectFiles(rootDir, baseDir, directories) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      directories.push(rel);
      files.push(...collectFiles(full, baseDir, directories));
    } else if (entry.isFile()) {
      files.push([rel, sha256File(full)]);
    } else {
      throw new Error("Unexpected link or special file in Windows payload");
    }
  }
  return files;
}

function releaseInventory(portableDir, { appKind, appVer, rendererSha256 }) {
  const directories = [];
  const files = collectFiles(portableDir, portableDir, directories);
  const renderer = rendererSha256 ? rendererDirName(rendererSha256) : "";
  // Reuse the release hashes. Include empty directories, which also affect
  // the launcher's digest. Keep filenames out of PowerShell source syntax.
  const prefix = renderer + "/";
  const entries = [...files, ...directories.map(name => [name, ""])]
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, hash]) => [name.slice(prefix.length), hash])
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const encoded = Buffer.from(JSON.stringify({ entries })).toString("base64");
  return { files, policy: buildInstallPolicy({ appKind, appVer, renderer, encoded }) };
}

// Both installation front ends run the same read-only target check. Never
// execute a binary from the existing installation to discover its identity.
function buildInstallPolicy({ appKind, appVer, renderer, encoded }) {
  return String.raw`param([Parameter(Mandatory=$true)][string]$InstallDir)
$ErrorActionPreference = "Stop"

function Assert-OrdinaryPath([string]$Path) {
  if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint) {
    throw "Refusing a linked installation path"
  }
}

if ($InstallDir -notmatch '^[A-Za-z]:[\\/]' -or $InstallDir.Substring(2) -match '[:*?"<>|]' -or
    $InstallDir -match '[. ]([\\/]|$)') {
  throw "Choose an absolute local installation directory"
}
$target = [IO.Path]::GetFullPath($InstallDir)
if ($target -eq [IO.Path]::GetPathRoot($target)) { throw "Refusing a drive root" }
for ($dir = [IO.DirectoryInfo]::new($target); $null -ne $dir; $dir = $dir.Parent) {
  try {
    Assert-OrdinaryPath $dir.FullName
    if (-not $dir.Exists) { throw "Installation path is not a directory" }
  } catch [IO.DirectoryNotFoundException], [IO.FileNotFoundException] {
    # First installation may create missing directories below a real parent.
  }
}
if (-not [IO.Directory]::Exists($target)) { exit 0 }
$items = [IO.Directory]::GetFileSystemEntries($target)
if ($items.Count -eq 0) { exit 0 }

$manifest = [IO.Path]::Combine($target, 'manifest.json')
if (-not [IO.File]::Exists($manifest)) { throw "Unrecognized non-empty directory" }
Assert-OrdinaryPath $manifest
if ([IO.FileInfo]::new($manifest).Length -gt 65536) { throw "Invalid installation manifest" }
$installed = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($manifest))
# Legacy desktop manifests identify the application by name only.
if ($installed -isnot [pscustomobject] -or $installed.name -cne 'echo-${appKind}-desktop' -or
    ($null -ne $installed.PSObject.Properties['app'] -and $installed.app -cne '${appKind}') -or
    $installed.platform -cne 'win32' -or $installed.arch -cne 'x64' -or
    $installed.zeroElectron -isnot [bool] -or -not $installed.zeroElectron -or
    [IO.File]::Exists([IO.Path]::Combine($target, 'start-echo-${appKind === "ai" ? "os" : "ai"}.mjs'))) {
  throw "Wrong desktop application or architecture"
}
if ($installed.version -isnot [string] -or $installed.version -notmatch '^\d+\.\d+\.\d+\z') {
  throw "Invalid installed version"
}
if ($null -ne $installed.PSObject.Properties['rendererSha256'] -and
    ($installed.rendererSha256 -isnot [string] -or $installed.rendererSha256 -cnotmatch '^[a-f0-9]{64}\z')) {
  throw "Invalid installed renderer digest"
}
if ([Version]$installed.version -gt [Version]'${appVer}') {
  throw "Refusing to downgrade a newer installation"
}

# A reinstall may fill missing slots. Existing items in the incoming UI
# must already be an exact subset, including types, case and file content.
$renderer = '${renderer}'
$expected = $null
if ($renderer -and $items -icontains [IO.Path]::Combine($target, $renderer)) {
  $ui = [IO.Path]::Combine($target, $renderer)
  $expected = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
  $expected.Add($ui, '')
  $plan = ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')))
  foreach ($row in $plan.entries) {
    $expected.Add([IO.Path]::Combine($ui, $row[0].Replace('/', '\')), $row[1])
  }
  $sha256 = [Security.Cryptography.SHA256]::Create()
}

# Inspect link attributes before descending. An existing junction in a
# package subdirectory would otherwise redirect writes outside the target.
$pending = [Collections.Generic.Stack[string]]::new()
$pending.Push($target)
while ($pending.Count) {
  foreach ($item in [IO.Directory]::EnumerateFileSystemEntries($pending.Pop())) {
    Assert-OrdinaryPath $item
    $directory = [IO.Directory]::Exists($item)
    if ($null -ne $expected -and ($item.Equals($ui, [StringComparison]::OrdinalIgnoreCase) -or
        $item.StartsWith($ui + '\', [StringComparison]::OrdinalIgnoreCase))) {
      if (-not $expected.ContainsKey($item) -or $directory -ne ($expected[$item] -eq '')) {
        throw "Unexpected file or directory in the incoming renderer"
      }
      if (-not $directory) {
        $file = [IO.FileInfo]::new($item)
        if ($file.LinkType) { throw "Linked file in the incoming renderer" }
        $stream = $file.OpenRead()
        try { $hash = [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose() }
        if ($hash -ne $expected[$item]) { throw "Modified file in the incoming renderer" }
      }
    }
    if ($directory) { $pending.Push($item) }
  }
}
if ($null -ne $expected) { $sha256.Dispose() }
exit 0
`;
}

function buildInnoSetupScript({ appDisplay, appSlug, appVer, portableDir, entryScript }) {
  const fastPreview = process.env.ECHO_FAST_INSTALLER === "1" && process.env.ECHO_SIGN_RELEASE !== "1";
  const guid = appSlug === "EchoAI" ? "{{8B7D4C32-4C9A-4E12-A211-9D381E201A01}" : "{{8B7D4C32-4C9A-4E12-A211-9D381E201B02}";
  return `; Auto-generated per-user Inno Setup script (zero UAC elevation required)
[Setup]
AppId=${guid}
AppName=${appDisplay}
AppVersion=${appVer}
VersionInfoVersion=${appVer}.0
DefaultDirName={localappdata}\\Programs\\${appSlug}
DefaultGroupName=${appDisplay}
PrivilegesRequired=lowest
Uninstallable=not IsIsolated
CreateUninstallRegKey=not IsIsolated
OutputBaseFilename=${appSlug}-Setup-${appVer}-win-x64
Compression=${fastPreview ? "zip/1" : "lzma2"}
SolidCompression=${fastPreview ? "no" : "yes"}
UninstallDisplayIcon={app}\\echo-runtime\\echo_shell.exe

[Files]
Source: "Check-${appSlug}.ps1"; Flags: dontcopy
Source: "${portableDir}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\\${appDisplay}"; Filename: "{app}\\runtime\\node.exe"; Parameters: """{app}\\${entryScript}"""; IconFilename: "{app}\\echo-runtime\\echo_shell.exe"; Check: not IsIsolated
Name: "{autodesktop}\\${appDisplay}"; Filename: "{app}\\runtime\\node.exe"; Parameters: """{app}\\${entryScript}"""; IconFilename: "{app}\\echo-runtime\\echo_shell.exe"; Check: not IsIsolated
Name: "{group}\\Uninstall ${appDisplay}"; Filename: "{uninstallexe}"; Check: not IsIsolated

[Code]
function IsIsolated(): Boolean;
begin
  Result := ExpandConstant('{param:ECHOISOLATED|0}') = '1';
end;

function IsolatedDir(): String;
var
  I: Integer;
  Requested, ParentDir, TempRoot, Leaf: String;
begin
  Result := '';
  Requested := '';
  for I := 1 to ParamCount do
    if CompareText(Copy(ParamStr(I), 1, 5), '/DIR=') = 0 then begin
      if Requested <> '' then Exit;
      Requested := RemoveQuotes(Copy(ParamStr(I), 6, Length(ParamStr(I))));
    end;
  if (Copy(Requested, 2, 2) <> ':\\') or (GetEnv('TEMP') = '') then Exit;
  ParentDir := ExtractFileDir(ExpandFileName(Requested));
  TempRoot := RemoveBackslashUnlessRoot(ExpandFileName(GetEnv('TEMP')));
  if not DirExists(ParentDir) or not DirExists(TempRoot) then Exit;
  if CompareText(GetShortName(ParentDir), GetShortName(TempRoot)) <> 0 then Exit;
  Leaf := ExtractFileName(Requested);
  if (Pos('Echo-Install-', Leaf) <> 1) or (Length(Leaf) <= 13) then Exit;
  for I := 14 to Length(Leaf) do
    if Pos(Leaf[I], '0123456789abcdefABCDEF-') = 0 then Exit;
  if DirExists(Requested) or FileExists(Requested) then Exit;
  Result := AddBackslash(GetShortName(ParentDir)) + Leaf;
end;

function InitializeSetup(): Boolean;
begin
  Result := ExpandConstant('{param:ECHOISOLATED|0}') = '0';
  if IsIsolated then Result := WizardSilent and (IsolatedDir <> '');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Expected, Selected: String;
  ExitCode: Integer;
begin
  Result := '';
  if not IsIsolated then begin
    ExtractTemporaryFile('Check-${appSlug}.ps1');
    if not Exec(ExpandConstant('{sys}\\WindowsPowerShell\\v1.0\\powershell.exe'),
        '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' +
        ExpandConstant('{tmp}\\Check-${appSlug}.ps1') + '" -InstallDir "' +
        RemoveBackslashUnlessRoot(WizardDirValue) + '"', ExpandConstant('{tmp}'),
        SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
      Result := 'Cannot verify the installation directory. Select an empty local directory or a matching ${appDisplay} x64 installation at version ${appVer} or earlier without links or conflicting renderer files.';
    Exit;
  end;
  Expected := IsolatedDir;
  Selected := AddBackslash(GetShortName(ExtractFileDir(WizardDirValue))) + ExtractFileName(WizardDirValue);
  if (Expected = '') or (CompareText(Expected, Selected) <> 0) then
    Result := 'Expected a new /DIR below TEMP named Echo-Install-<GUID>.';
end;
`;
}

function buildPowerShellInstaller({ appDisplay, appSlug, portableDir, entryScript }) {
  return `param(
  [string]$SourceDir = '${portableDir.replaceAll("'", "''")}',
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

& (Join-Path $PSScriptRoot "Check-${appSlug}.ps1") -InstallDir $InstallDir
if ($LASTEXITCODE -ne 0) { throw "Installation target verification failed" }
Write-Host "[2/4] Installing ${appDisplay} to $InstallDir ..."
New-Item -ItemType Directory -Force $InstallDir | Out-Null
Copy-Item -Path (Join-Path $SourceDir "*") -Destination $InstallDir -Recurse -Force

Write-Host "[3/4] Creating shortcut..."
$node = Join-Path $InstallDir "runtime\\node.exe"
if (-not $NoShortcut) {
  $wsh = New-Object -ComObject WScript.Shell
  $lnk = $wsh.CreateShortcut("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\${appDisplay}.lnk")
  $lnk.TargetPath = $node
  $lnk.Arguments = "\`"$InstallDir\\${entryScript}\`""
  $lnk.WorkingDirectory = $InstallDir
  $lnk.Save()
}

Write-Host "[4/4] Running post-install zero-config doctor..."
& $node (Join-Path $InstallDir "${entryScript}") --doctor
if ($LASTEXITCODE -ne 0) { throw "Post-install doctor failed" }
Write-Host "Installed ${appDisplay} cleanly."
`;
}

function verifyReleaseDir(portableDir, outDir, appSlug, metadata) {
  const sumsPath = path.join(outDir, "SHA256SUMS.txt");
  const issPath = path.join(outDir, `${appSlug}-Setup.iss`);
  const ps1Path = path.join(outDir, `Install-${appSlug}.ps1`);
  const policyPath = path.join(outDir, `Check-${appSlug}.ps1`);
  const cmdPath = path.join(outDir, `Install-${appSlug}.cmd`);
  const feedPath = path.join(outDir, "latest-win.json");

  for (const required of [sumsPath, issPath, ps1Path, policyPath, cmdPath, feedPath]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Missing release artifact: ${required}`);
    }
  }
  const lines = fs.readFileSync(sumsPath, "utf8").trim().split(/\r?\n/).filter(Boolean);
  const { files, policy } = releaseInventory(portableDir, metadata);
  if (fs.readFileSync(policyPath, "utf8") !== policy) throw new Error("Installation policy does not match the payload");
  const remaining = new Map(files);
  let verified = 0;
  for (const line of lines) {
    const [, expected, rel] = /^([a-f0-9]{64})  (.+)$/.exec(line) || [];
    const actual = remaining.get(rel);
    if (!actual) throw new Error("Invalid, unknown or duplicate checksum line");
    remaining.delete(rel);
    if (actual !== expected) throw new Error(`SHA-256 mismatch for ${rel}`);
    verified += 1;
  }
  const feed = JSON.parse(fs.readFileSync(feedPath, "utf8"));
  const digest = crypto.createHash("sha256").update(fs.readFileSync(sumsPath)).digest("hex");
  if (feed.sha256 !== digest || feed.rendererSha256 !== metadata.rendererSha256 ||
      !verified || verified !== feed.fileCount || remaining.size) {
    throw new Error("Release checksum manifest is incomplete or inconsistent");
  }
  return { ok: true, verifiedFiles: verified, feed, outDir };
}

function main() {
  const { appKind, portableDir, outDir, verifyOnly } = parseArgs(process.argv.slice(2));
  const isAi = appKind === "ai";
  const appSlug = isAi ? "EchoAI" : "EchoOS";
  const appDisplay = isAi ? "Echo AI" : "ECHO OS";
  const entryScript = isAi ? "start-echo-ai.mjs" : "start-echo-os.mjs";

  const manifestPath = path.join(portableDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Portable bundle not found at ${portableDir}`);
  }
  const manifest = readWindowsManifest(portableDir);
  const appVer = desktopApp(appKind).version;
  if (manifest.version !== appVer || manifest.name !== `echo-${appKind}-desktop` ||
      (manifest.app !== undefined && manifest.app !== appKind) || manifest.zeroElectron !== true ||
      manifest.arch !== "x64" || manifest.platform !== "win32") {
    throw new Error(`Expected ${appKind} ${appVer} for Windows x64`);
  }
  const renderer = verifyFreshWindowsRenderer(portableDir, manifest);
  requireFiles([entryScript, "runtime/node.exe", "echo-runtime/echo_shell.exe", "echo-sdk/index.mjs",
    "lean-browser/Chrome-bin/chrome.exe"].map(file => path.join(portableDir, file)));
  requireFiles([path.join(renderer, "index.html")]);
  const metadata = { appKind, appVer, rendererSha256: manifest.rendererSha256 };
  if (verifyOnly) {
    const res = verifyReleaseDir(portableDir, outDir, appSlug, metadata);
    if (res.feed.version !== appVer || res.feed.app !== appKind) throw new Error("Release version or app mismatch");
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const { files, policy } = releaseInventory(portableDir, metadata);
  const checksumLines = files.map(([name, hash]) => `${hash}  ${name}`);
  const sumsContent = checksumLines.join("\n") + "\n";
  fs.writeFileSync(path.join(outDir, "SHA256SUMS.txt"), sumsContent, "utf8");

  fs.writeFileSync(
    path.join(outDir, `Check-${appSlug}.ps1`),
    policy,
    "utf8",
  );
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
    rendererSha256: manifest.rendererSha256,
    fileCount: files.length,
    installerScript: `Install-${appSlug}.ps1`,
    innoScript: `${appSlug}-Setup.iss`,
  };
  fs.writeFileSync(path.join(outDir, "latest-win.json"), JSON.stringify(feed, null, 2) + "\n", "utf8");
  const verified = verifyReleaseDir(portableDir, outDir, appSlug, metadata);
  console.log(JSON.stringify(verified, null, 2));
}

main();
