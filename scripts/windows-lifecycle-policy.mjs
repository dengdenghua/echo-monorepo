// QA only. An ordinary installer could silently ignore /ECHOISOLATED.
// Admit only bytes already qualified by the separate fresh-install trials.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sha256File } from "./package-common.mjs";
import { rendererDirName } from "./windows-renderer-root.mjs";

export const compilerPin = "0a8757031b33777e4c9cbffee40f11a5062b36d25cbe144c1db73b6102b80ad7";
const releaseVersion = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;

export function lifecycleComparison(previousVersion, version) {
  if (![previousVersion, version].every(value => typeof value === "string" && releaseVersion.test(value))) {
    throw new Error("Expected numeric release versions X.Y.Z without leading zeros");
  }
  const target = version.split(".").map(BigInt);
  const delta = previousVersion.split(".").map((part, i) => BigInt(part) - target[i]);
  if (delta.find(value => value !== 0n) > 0n) throw new Error("Previous version is newer than current version");
  return previousVersion === version ? "build-only" : "upgrade-rollback";
}

function qualification(report, app, version, hash) {
  const sha256 = hash?.toLowerCase();
  const isPrior = report.previousInstallerSha256 === sha256;
  const backend = isPrior ? report.previousBackendSha256 : report.backendSha256;
  const sdk = isPrior ? report.previousSdkSha256 : report.sdkSha256;
  const renderer = isPrior ? report.previousRendererSha256 : report.rendererSha256;
  for (const digest of [report.previousRendererSha256, report.rendererSha256]) {
    if (digest !== undefined) rendererDirName(digest);
  }
  const expectedVersion = isPrior ? report.previousVersion : report.version;
  const evidence = ["ok", "ownerReady", "uiSessionVerified", "portsReleased", "rendererPortsReleased",
    "processesExited", "meiClean"];
  if (report.app !== app || expectedVersion !== version || !sha256 ||
      (!isPrior && sha256 !== report.installerSha256) ||
      [sha256, backend, sdk].some(s => typeof s !== "string" || !/^[0-9a-f]{64}$/.test(s)) ||
      report.installerSha256 === report.previousInstallerSha256 || !evidence.every((key) => report[key] === true) ||
      report.lifecycle || report.memory?.failure || !Array.isArray(report.launches) || report.launches.length !== 5) {
    throw new Error("Missing compatible fresh-install qualification");
  }
  for (const [i, mode] of ["create", "read", "read", "read", "isolated"].entries()) {
    const prior = i === 0 || i === 2;
    const launch = report.launches[i];
    if (launch?.step !== i + 1 || launch.mode !== mode || launch.build !== (prior ? "previous" : "current") ||
        launch.profile !== (i === 4 ? "second" : "first") || launch.version !== (prior ? report.previousVersion : report.version) ||
        launch.backendSha256 !== (prior ? report.previousBackendSha256 : report.backendSha256) ||
        launch.rendererSha256 !== (prior ? report.previousRendererSha256 : report.rendererSha256) ||
        launch.sdkSha256 !== (prior ? report.previousSdkSha256 : report.sdkSha256)) {
      throw new Error("Inconsistent fresh-install trial evidence");
    }
  }
  return { sha256, backend, sdk, ...(renderer && { renderer }) };
}

export function qualifyPair({ app, version, previousVersion, previousSha256, installerSha256, previousReport, report }) {
  const comparison = lifecycleComparison(previousVersion, version);
  // A cross-version migration must have been exercised in this direction in
  // one five-launch fresh-install trial. Independent trials cannot prove it.
  if (comparison === "upgrade-rollback" &&
      (report?.comparison !== comparison || report.previousVersion !== previousVersion || report.version !== version ||
       report.previousInstallerSha256 !== previousSha256?.toLowerCase() ||
       report.installerSha256 !== installerSha256?.toLowerCase() || !isDeepStrictEqual(previousReport, report))) {
    throw new Error("Expected one matching upgrade-rollback fresh-install report for both installers");
  }
  const previous = qualification(previousReport, app, previousVersion, previousSha256);
  const current = qualification(report, app, version, installerSha256);
  if (previous.sha256 === current.sha256 || previous.backend === current.backend) {
    throw new Error("Expected distinct qualified installers and backends");
  }
  return { previous, current };
}

const plain = (file) => {
  const stat = fs.lstatSync(file, { bigint: true });
  if (stat.isSymbolicLink() || !(stat.isDirectory() || (stat.isFile() && stat.nlink === 1n)) ||
      fs.realpathSync.native(file) !== file) throw new Error("Linked or redirected lifecycle path");
  return stat;
};

export function pinDirectory(dir) {
  const stat = plain(dir);
  if (!stat.isDirectory()) throw new Error("Expected a lifecycle directory");
  return () => {
    const now = plain(dir);
    if (!now.isDirectory() || now.dev !== stat.dev || now.ino !== stat.ino) {
      throw new Error("Lifecycle directory identity changed");
    }
  };
}

export function verifyFile(file, sha256) {
  if (!plain(file).isFile() || sha256File(file) !== sha256) {
    throw new Error("File identity or content changed");
  }
}

export function verifyInput(file, sha256) {
  if (!plain(file).isFile() || !/\.exe$/i.test(file) || sha256File(file) !== sha256) {
    throw new Error("Executable does not match its trusted SHA-256");
  }
}

export function inventory(dir, onDirectory) {
  pinDirectory(dir);
  const files = new Map();
  function visit(folder, prefix) {
    onDirectory?.(folder);
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name);
      const relative = prefix + name;
      const stat = plain(file);
      if (stat.isDirectory()) visit(file, relative + "/");
      else files.set(relative, sha256File(file));
    }
  }
  visit(dir, "");
  return files;
}

export function payloadDigest(files) {
  return createHash("sha256").update(JSON.stringify([...files].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0))).digest("hex");
}

export function matchInventory(actual, expected, phase) {
  if (actual.size !== expected.size || [...expected].some(([key, sha]) => actual.get(key) !== sha)) {
    throw new Error(phase + ": unexpected payload file, missing file, or changed bytes");
  }
}

export function checkPayload(files, build, { backend, sdk, renderer }) {
  if (build.rendererSha256 !== renderer) throw new Error("Renderer differs from fresh-install qualification");
  const ui = renderer === undefined ? "app-dist" : rendererDirName(renderer);
  for (const key of [ui + "/index.html", "codex/bin/codex.exe", "config.desktop.yaml",
    "lean-browser/Chrome-bin/chrome.exe", "echo-runtime/echo_shell.exe", "manifest.json"]) {
    if (!files.has(key)) throw new Error("Incomplete Windows payload");
  }
  if (build.backendSha256 !== backend || files.get("backend/echo-backend.exe") !== backend ||
      files.get("echo-sdk/index.mjs") !== build.sdkSha256 || build.sdkSha256 !== sdk ||
      [...files.keys()].some((key) => /^unins\d+\./i.test(key))) {
    throw new Error("Unexpected backend, SDK or existing uninstall record");
  }
}

// Validate the recovered B payload against the official packaging manifest.
// No relative path from the manifest is ever used as a filesystem operand.
export function verifySums(files, sums) {
  const listed = new Map();
  for (const line of sums.trimEnd().split(/\r?\n/)) {
    const [, digest, name] = /^([0-9a-f]{64})  (.+)$/.exec(line) || [];
    if (!name || listed.has(name)) throw new Error("Malformed or duplicate release checksum");
    listed.set(name, digest);
  }
  matchInventory(listed, files, "Recovered release");
}

export function verifyOverlay(actual, oldFiles, newFiles) {
  const records = new Map([...actual].filter(([key]) => /^unins\d+\./i.test(key)));
  if (!records.has("unins000.exe") || !records.has("unins000.dat") || records.size !== 2) {
    throw new Error("Expected one new Inno uninstaller and its data file");
  }
  matchInventory(actual, new Map([...oldFiles, ...newFiles, ...records]), "Same-path upgrade");
  return records;
}

export function verifyRemoval(actual, oldFiles, newFiles) {
  const remaining = new Map([...oldFiles].filter(([key]) => !newFiles.has(key)));
  matchInventory(actual, remaining, "Inno uninstall");
  return remaining;
}

// The QA compiler consumes only the canonical [Files] section. All settings
// that could register the product, close other apps or run hooks stay out.
export function qaScript({ target, source, release, app, version, key }) {
  const win = path.win32;
  const parent = win.dirname(target);
  const slug = app === "ai" ? "EchoAI" : "EchoOS";
  if (!["ai", "os"].includes(app) || typeof version !== "string" || !releaseVersion.test(version) ||
      !/^[0-9a-f]{48}$/.test(key) || !/^[A-Za-z]:\\[A-Za-z0-9 ._-]+(?:\\[A-Za-z0-9 ._-]+)*$/.test(parent) ||
      win.normalize(parent) !== parent || /[. ](\\|$)/.test(parent) ||
      !/^echo-qa-[a-zA-Z0-9]{6}$/.test(win.basename(parent)) || win.dirname(source) !== parent ||
      target === source || ![target, source].every((dir) => win.join(parent, win.basename(dir)) === dir &&
        /^Echo-Install-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(win.basename(dir)))) {
    throw new Error("Expected fixed, distinct, private QA paths");
  }
  const files = release.replaceAll("\r\n", "\n").split("[Files]\n")[1]?.split("\n\n")[0];
  const policy = `Check-${slug}.ps1`;
  if (files !== `Source: "${policy}"; Flags: dontcopy\n` +
      `Source: "${source}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs`) {
    throw new Error("Unexpected release file policy");
  }
  return String.raw`[Setup]
AppId=EchoPrivateQA-${key}
AppName=Echo private lifecycle QA
AppVersion=${version}
DefaultDirName=${target}
PrivilegesRequired=lowest
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DirExistsWarning=no
CreateUninstallRegKey=no
Uninstallable=yes
CloseApplications=no
RestartApplications=no
Compression=zip/1
SolidCompression=no
OutputBaseFilename=Lifecycle

[Files]
${files}

[Code]
function OwnsTarget(Selected: String): Boolean;
begin
  Result := (GetEnv('ECHO_QA_KEY') = '${key}') and
    (CompareText(GetShortName(GetEnv('TEMP')), GetShortName('${parent}')) = 0) and
    (CompareText(GetShortName(Selected), GetShortName('${target}')) = 0) and
    FileExists('${target}\keep-${key}.txt');
end;

function InitializeSetup(): Boolean;
begin
  Result := WizardSilent and OwnsTarget(ExpandConstant('{param:DIR|}'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var ExitCode: Integer;
begin
  Result := 'Invalid private QA installation target';
  if not OwnsTarget(WizardDirValue) then Exit;
  ExtractTemporaryFile('${policy}');
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' +
    ExpandConstant('{tmp}${"\\"}${policy}') + '" -InstallDir "${target}"', ExpandConstant('{tmp}'),
    SW_HIDE, ewWaitUntilTerminated, ExitCode) and (ExitCode = 0) then Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  Result := UninstallSilent and OwnsTarget(ExpandConstant('{app}'));
end;
`;
}
