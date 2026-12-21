#!/usr/bin/env node
// Only use a trusted Echo installer built with /ECHOISOLATED support.
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { desktopApp, requireFiles, sha256File } from "./package-common.mjs";
import { readWindowsManifest, verifyFreshWindowsRenderer } from "./windows-renderer-root.mjs";

const loopback = "127.0.0.1";
const modes = ["create", "read", "isolated"];
const childEvidence = Symbol("sanitized child status");

function probePort(port = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ port, host: loopback, exclusive: true }, () => {
      const selected = server.address().port;
      server.close((error) => error ? reject(error) : resolve(selected));
    });
  });
}

// Use a small allowlist. Never inherit an external gateway, a developer URL,
// account credentials, Node preload hooks, or a configured cloud profile.
export function isolatedEnvironment(temp, profile) {
  const system = process.env.SystemRoot || "C:\\Windows";
  const bin = path.join(system, "System32");
  return {
    SystemRoot: system, WINDIR: system, SystemDrive: path.parse(system).root.slice(0, 2),
    ComSpec: path.join(bin, "cmd.exe"),
    PATH: [bin, system, path.join(bin, "Wbem"), path.join(bin, "WindowsPowerShell/v1.0")].join(";"),
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    TEMP: temp, TMP: temp, TMPDIR: temp,
    USERPROFILE: profile, HOME: profile,
    HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2),
    APPDATA: path.join(profile, "AppData/Roaming"),
    LOCALAPPDATA: path.join(profile, "AppData/Local"),
    CODEX_HOME: path.join(profile, ".codex"),
    ECHO_DATA_DIR: path.join(profile, "echo"),
    NO_PROXY: "127.0.0.1,localhost,::1",
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
    HF_HUB_OFFLINE: "1", DO_NOT_TRACK: "1",
  };
}

export function run(file, args, cwd, env, stage, timeout = 240_000) {
  const child = spawnSync(file, args, {
    cwd, env, timeout, windowsHide: true, encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 4 * 1024 * 1024,
  });
  if (child.error || child.status !== 0) {
    // Only release known diagnostic labels. Native output can include user data.
    const diagnostic = child.stderr?.match(
      /UI sign-in timed out \(clicked=(?:true|false)\)|(?:Create draft|Create task|Read draft|Read tasks|UI owner check|TV handoff check) failed: HTTP \d{3}|Desktop not ready: HTTP \d{3}|Task not persisted exactly once|Expected a clean profile|Expected an empty task list in another profile|Draft contents changed|Timed out waiting for (?:did-finish-load|renderer window.echo smoke report)|echo_shell runtime is not connected|Echo backend exited before readiness|Desktop disappeared after sign-in|Failed to fetch/,
    )?.[0];
    const code = child.error?.code ?? child.signal ?? "exit " + child.status;
    const failure = new Error(`${stage} failed (${code})${diagnostic ? " " + diagnostic : ""}`);
    // Keep only codes and known labels. In particular, never echo the whole
    // line containing a Windows allocation error (it may include a user path).
    failure[childEvidence] = {
      exitCode: child.status, diagnostic,
      allocationError: child.error?.code === "ENOMEM" ||
        [0xc0000017, 0xc000012d, 1455].includes(child.status >>> 0) ||
        /ERROR_COMMITMENT_LIMIT|paging file is too small|STATUS_NO_MEMORY|STATUS_COMMITMENT_LIMIT|页面文件太小|WinError 1455\b|out of memory/i.test(child.stderr || ""),
    };
    throw failure;
  }
  return child.stdout;
}

export function memoryPolicy(values) {
  const keys = ["min-free-ram-mib", "min-free-commit-mib", "memory-wait-ms"];
  if (!values["memory-check"] && keys.every((key) => values[key] === undefined)) return;
  function integer(key, fallback, min, max) {
    const raw = values[key];
    if (raw === undefined) return fallback;
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
      throw new Error(`Expected --${key} to be an integer between ${min} and ${max}`);
    }
    return Number(raw);
  }
  return {
    minFreeRamMiB: integer("min-free-ram-mib", 2048, 1, 2 ** 31 - 1),
    minFreeCommitMiB: integer("min-free-commit-mib", 3072, 1, 2 ** 31 - 1),
    waitMs: integer("memory-wait-ms", 60_000, 0, 300_000),
  };
}

// Win32_PerfRawData_PerfOS_Memory must start the WMI performance provider
// before answering. Cold startup can exceed the provider timeout even when
// memory is plentiful. Sample the same system-wide values in a single native
// call, as scripts/echo_soak/capacity.py does. Do not substitute process limits
// or a RAM-only reading for system commit headroom.
const windowsMemoryCommand = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class EchoMemory {
  [StructLayout(LayoutKind.Sequential)]
  private struct Counters {
    public uint Size;
    public UIntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable;
    public UIntPtr SystemCache, KernelTotal, KernelPaged, KernelNonpaged, PageSize;
    public uint Handles, Processes, Threads;
  }

  [DllImport("kernel32.dll", ExactSpelling = true)]
  private static extern bool K32GetPerformanceInfo(out Counters counters, uint size);

  public static string Read() {
    Counters c;
    uint size = (uint)Marshal.SizeOf(typeof(Counters));
    if (!K32GetPerformanceInfo(out c, size) || c.Size != size)
      throw new InvalidOperationException();
    return String.Format(System.Globalization.CultureInfo.InvariantCulture,
      "{0} {1} {2} {3} {4}", c.PageSize.ToUInt64(), c.PhysicalTotal.ToUInt64(),
      c.PhysicalAvailable.ToUInt64(), c.CommitLimit.ToUInt64(), c.CommitTotal.ToUInt64());
  }
}
'@
[EchoMemory]::Read()
`;

export function readWindowsMemory(root, env, execute = run) {
  const ps = path.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const raw = execute(ps, ["-NoProfile", "-NonInteractive", "-Command", windowsMemoryCommand],
    root, env, "memory probe", 10_000).trim();
  const [page, total, ram, limit, used] = raw.split(" ").map(Number);
  if (!/^\d+(?: \d+){4}$/.test(raw) ||
      ![page, total, ram, limit, used, total * page, limit * page].every(Number.isSafeInteger) ||
      page < 4096 || page > 65536 || (page & (page - 1)) !== 0 ||
      total === 0 || ram > total || used === 0 || used > limit) {
    throw new Error("Invalid memory counters");
  }
  return {
    freeRamMiB: Math.floor(ram * page / 1048576),
    freeCommitMiB: Math.floor((limit - used) * page / 1048576),
  };
}

export function createMemoryMonitor(policy, read, { now = () => performance.now(), wait = delay } = {}) {
  if (!policy) return;
  const report = { ...policy, samples: [] };
  function sample(phase, context) {
    const event = { phase, ...context };
    report.samples.push(event);
    try {
      const { freeRamMiB, freeCommitMiB } = read();
      if (![freeRamMiB, freeCommitMiB].every((n) => Number.isSafeInteger(n) && n >= 0)) {
        throw new Error("Invalid memory measurement");
      }
      Object.assign(event, { freeRamMiB, freeCommitMiB });
      event.status = freeRamMiB < policy.minFreeRamMiB || freeCommitMiB < policy.minFreeCommitMiB
        ? "low" : "ok";
    } catch {
      event.status = "unavailable";
    }
    return event;
  }
  async function checkpoint(phase, context) {
    const start = now();
    while (true) {
      const event = sample(phase, context);
      event.elapsedMs = Math.ceil(now() - start);
      if (event.status === "ok") return;
      const remaining = policy.waitMs - event.elapsedMs;
      if (event.status === "unavailable" || remaining <= 0) {
        report.failure = event.status === "low" ? "insufficient-memory" : "memory-probe-failed";
        throw new Error(`${phase}: ${report.failure}`);
      }
      await wait(Math.min(remaining, 2000));
    }
  }
  function failure(phase, context, error) {
    report.failure ??= phase;
    Object.assign(sample(phase, context), error?.[childEvidence]);
  }
  return { report, checkpoint, failure, sample };
}

function hasRunningProcess(root, env) {
  // Query executable paths only, never command lines or other applications'
  // account data. Report only the number belonging to this unique test root.
  const ps = path.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$p = Get-CimInstance -ClassName Win32_Process -Property ExecutablePath " +
      "-Filter \"Name='node.exe' OR Name='echo-backend.exe' OR Name='echo_shell.exe' OR Name='chrome.exe' OR Name='codex.exe'\"",
    "@($p | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:VERIFY_ROOT,[StringComparison]::OrdinalIgnoreCase) }).Count",
  ].join("; ");
  const count = run(ps, ["-NoProfile", "-NonInteractive", "-Command", command],
    root, { ...env, VERIFY_ROOT: root + path.sep }, "process check", 15_000).trim();
  if (!/^\d+$/.test(count)) throw new Error("Invalid process check response");
  return count !== "0";
}

export async function verifyShutdown(root, env, port, graceMs = 15_000) {
  const deadline = Date.now() + graceMs;
  while (true) {
    let occupied = false;
    try {
      await probePort(port);
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      occupied = true;
    }
    const unpacked = fs.readdirSync(env.TEMP).some((item) => /^_MEI/i.test(item));
    if (!occupied && !unpacked && !hasRunningProcess(root, env)) return;
    if (Date.now() >= deadline) {
      throw new Error(occupied ? "Backend port still occupied" :
        unpacked ? "PyInstaller _MEI residue" : "Installed process still running");
    }
    await delay(400);
  }
}

export function checkReceipt(stdout, mode, version, port) {
  const base = `http://${loopback}:${port}`;
  const messages = stdout.split(/\r?\n/).flatMap((line) => {
    try {
      const data = JSON.parse(line);
      return data && Object.hasOwn(data, "draftCheck") ? [data] : [];
    } catch {
      return [];
    }
  });
  if (messages.length !== 1) throw new Error(`${mode}: expected a single renderer receipt`);
  const report = messages[0];
  const expected = {
    ok: true, managedBackend: true, backendReady: true,
    ownerReady: true, uiSessionVerified: true, draftCheck: mode, ipcVersionRoundTrip: version,
    backendBaseURL: base, ipcBackendBaseURL: base,
    hasEchoIPC: true, hasWindowEcho: true, rootMounted: true,
    isEchoShell: true, isElectron: false,
  };
  for (const [field, value] of Object.entries(expected)) {
    if (report[field] !== value) throw new Error(`${mode}: invalid ${field}`);
  }
  const rendererPort = Number(/^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})$/.exec(report.rendererOrigin)?.[1]);
  if (!rendererPort || rendererPort === port || rendererPort < 1024 || rendererPort > 65535) {
    throw new Error(`${mode}: invalid renderer origin`);
  }
  return rendererPort;
}

export async function cleanupTestRoot(parent, root, env) {
  if (path.dirname(root) !== parent || !/^echo-qa-[a-zA-Z0-9]{6}$/.test(path.basename(root)) ||
      fs.lstatSync(root).isSymbolicLink() || fs.realpathSync(root) !== root ||
      (process.platform === "win32" && hasRunningProcess(root, env))) {
    throw new Error(`Unsafe to clean active or redirected test root ${root}`);
  }
  // Windows creates read-only Start Menu folders while resolving the isolated
  // user's known folders. Never modify an external target through a junction.
  if (process.platform === "win32") {
    let current = root;
    for (const name of ["setup", "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs"]) {
      current = path.join(current, name);
      const info = fs.lstatSync(current, { throwIfNoEntry: false });
      if (!info) break;
      if (!info.isDirectory() || info.isSymbolicLink() || fs.realpathSync(current) !== current) {
        throw new Error("Unexpected test profile path");
      }
      if (name === "Start Menu" || name === "Programs") fs.chmodSync(current, 0o700);
    }
  }
  // The system input method may open its own files under LocalLow. Its
  // process is outside the installer and may outlive the test runs.
  // Leave that subtree alone without masking a failure to remove Echo files.
  async function clearOwned(directory, depth = 0) {
    let retained = false;
    for (const name of await fs.promises.readdir(directory)) {
      const child = path.join(directory, name);
      const boundary = depth === 0 ? ["first", "second", "setup"].includes(name)
        : depth === 1 ? name.toLowerCase() === "appdata"
        : depth === 2 && name.toLowerCase() === "locallow";
      const info = await fs.promises.lstat(child);
      if (boundary && info.isDirectory() && !info.isSymbolicLink()) {
        if (depth === 2 || await clearOwned(child, depth + 1)) retained = true;
      } else {
        await fs.promises.rm(child, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
      }
    }
    if (!retained) await fs.promises.rmdir(directory);
    return retained;
  }
  return clearOwned(root);
}

export function inspectBuild(install, app, version, build) {
  const node = path.join(install, "runtime/node.exe");
  const entry = path.join(install, `start-echo-${app}.mjs`);
  const manifest = path.join(install, "manifest.json");
  const backend = path.join(install, "backend/echo-backend.exe");
  const sdk = path.join(install, "echo-sdk/index.mjs");
  requireFiles([node, entry, manifest, backend, sdk]);
  const data = readWindowsManifest(install);
  if (data.app !== app || data.version !== version || data.platform !== "win32" || data.arch !== "x64") {
    throw new Error(`${build}: Installed app, version or platform mismatch`);
  }
  const sdkSha256 = sha256File(sdk);
  if (sdkSha256 !== data.sdkSha256 || !/^[0-9a-f]{64}$/.test(data.sdkSourceSha256) ||
      !Array.isArray(data.sdkPatches)) {
    throw new Error(`${build}: Installed SDK does not match the package manifest`);
  }
  if (fs.readdirSync(install).some((name) => /^unins\d+\.exe$/i.test(name))) {
    throw new Error("Installer generated an uninstaller in isolated mode");
  }
  requireFiles([path.join(verifyFreshWindowsRenderer(install, data), "index.html")]);
  return {
    build, install, node, entry, version, backendSha256: sha256File(backend),
    ...(data.rendererSha256 && { rendererSha256: data.rendererSha256 }),
    sdkSha256, sdkSourceSha256: data.sdkSourceSha256, sdkPatches: data.sdkPatches,
  };
}

export async function runTrials(root, install, app, version, launch = run, shutdown = verifyShutdown, previous, memory) {
  const current = inspectBuild(install, app, version, "current");
  const prior = previous && inspectBuild(previous.install, app, previous.version, "previous");
  return runBuildTrials({ root, app, current, prior, launch, shutdown, memory });
}

// The isolated lifecycle verifier swaps the build at a fixed path between
// launches. Both verifiers require exactly the same renderer and exit checks.
export async function runBuildTrials({
  root, app, current, prior, launch = run, shutdown = verifyShutdown, memory, prepare,
}) {
  const { version } = current;
  const plan = prior
    ? [[prior, "create"], [current, "read"], [prior, "read"], [current, "read"], [current, "isolated"]]
    : modes.map((mode) => [current, mode]);
  const draft = "t" + randomBytes(11).toString("hex").slice(0, 21);
  const ports = [];
  const rendererPorts = [];
  const launches = [];
  for (const [build, mode] of plan) {
    const step = launches.length + 1;
    const stage = prior ? `Step ${step} (${build.build} ${build.version} ${mode}): ` : "";
    const context = { step, build: build.build, mode };
    if (prepare) await prepare(context);
    await memory?.checkpoint("before-launch", context);
    let port;
    do { port = await probePort(); } while (ports.includes(port) || rendererPorts.includes(port));
    ports.push(port);
    const profileName = mode === "isolated" ? "second" : "first";
    const profile = path.join(root, profileName);
    const temp = path.join(root, prior ? `${step}-${mode}` : mode);
    const env = isolatedEnvironment(temp, profile);
    fs.mkdirSync(temp);
    if (mode !== "read") fs.mkdirSync(profile);
    for (const dir of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(dir, { recursive: true });
    Object.assign(env, {
      ECHO_PACKAGE_SMOKE_PORT: String(port),
      ECHO_PACKAGE_SMOKE_DRAFT: draft,
      ECHO_PACKAGE_SMOKE_MODE: mode,
    });
    let startupError;
    try {
      const stdout = launch(build.node, [build.entry, "--smoke"], build.install, env, mode);
      rendererPorts.push(checkReceipt(stdout, mode, build.version, port));
    } catch (error) {
      startupError = error;
      memory?.failure("launch-failed", context, error);
    }
    try {
      await shutdown(root, env, port);
    } catch (error) {
      memory?.failure("shutdown-failed", context, error);
      throw new Error(stage + [startupError?.message, mode + " shutdown failed (" + error.message + ")"]
        .filter(Boolean).join(", "));
    }
    if (startupError) {
      memory?.sample("after-exit", context);
      throw new Error(stage + startupError.message, { cause: startupError });
    }
    const rendererPort = rendererPorts.at(-1);
    try {
      await probePort(rendererPort);
      if (mode === "read" && rendererPort !== rendererPorts[0]) {
        throw new Error(stage + "Desktop profile changed its renderer origin on restart");
      }
    } catch (error) {
      memory?.failure("renderer-check-failed", context, error);
      throw error;
    }
    await memory?.checkpoint("after-exit", context);
    launches.push({ step, build: build.build, version: build.version, mode, profile: profileName,
      ...(build.rendererSha256 && { rendererSha256: build.rendererSha256 }),
      backendPort: port, rendererPort, backendSha256: build.backendSha256, sdkSha256: build.sdkSha256 });
  }
  return { ok: true, app, version, ownerReady: true, uiSessionVerified: true,
    draftChecks: launches.map(({ mode }) => mode), launches, ports,
    backendSha256: current.backendSha256, sdkSha256: current.sdkSha256,
    ...(current.rendererSha256 && { rendererSha256: current.rendererSha256 }),
    sdkSourceSha256: current.sdkSourceSha256, sdkPatches: current.sdkPatches,
    ...(prior && {
      comparison: prior.version === version ? "build-only" : "upgrade-rollback",
      previousVersion: prior.version, previousBackendSha256: prior.backendSha256,
      ...(prior.rendererSha256 && { previousRendererSha256: prior.rendererSha256 }),
      previousSdkSha256: prior.sdkSha256, previousSdkSourceSha256: prior.sdkSourceSha256,
      previousSdkPatches: prior.sdkPatches,
    }),
    ...(memory && { memory: memory.report }),
    rendererPorts, rendererPortsReleased: true,
    portsReleased: true, processesExited: true, meiClean: true };
}

function checkInstaller(file) {
  if (!file || path.extname(file).toLowerCase() !== ".exe") {
    throw new Error("Expected --installer <exe> --app ai|os [--previous-installer <exe> --previous-version X.Y.Z] [--out <new.json>]");
  }
  const exe = path.resolve(file);
  if (process.platform === "win32" && !/^[a-z]:\\/i.test(exe)) throw new Error("Use local Windows paths");
  requireFiles([exe]);
  return { exe, sha256: sha256File(exe) };
}

export async function verifyInstallers(
  { root, app, version, installer, previousInstaller, previousVersion, memory }, execute = run, shutdown = verifyShutdown,
) {
  const compare = previousInstaller !== undefined || previousVersion !== undefined;
  if (compare) {
    if (!previousInstaller || !previousVersion) {
      throw new Error("Supply --previous-installer and --previous-version together");
    }
    if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(previousVersion)) {
      throw new Error("Expected --previous-version X.Y.Z");
    }
    const parts = version.split(".").map(BigInt);
    const delta = previousVersion.split(".").map((part, i) => BigInt(part) - parts[i]);
    if (delta.find((value) => value !== 0n) > 0n) throw new Error("Previous version is newer than current version");
  }
  const current = checkInstaller(installer);
  const previous = compare && checkInstaller(previousInstaller);
  if (previous && previous.sha256 === current.sha256) throw new Error("Installer hashes must differ");

  const env = isolatedEnvironment(root, path.join(root, "setup"));
  fs.mkdirSync(env.USERPROFILE);
  async function installBuild(input, build) {
    const install = path.join(root, `Echo-Install-${randomUUID()}`);
    await memory?.checkpoint("before-install", { build });
    if (fs.existsSync(install)) throw new Error("Isolated directory already exists");
    try {
      execute(input.exe, ["/ECHOISOLATED=1", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
        "/SP-", "/NOCLOSEAPPLICATIONS", `/DIR=${install}`], root, env,
      build === "previous" ? "Previous installer" : "Installer", 600_000);
    } catch (error) {
      memory?.failure("install-failed", { build }, error);
      throw error;
    }
    if (fs.lstatSync(install).isSymbolicLink() || fs.realpathSync(install) !== install) {
      throw new Error("Unexpected isolated installation path");
    }
    return install;
  }
  const prior = previous && { install: await installBuild(previous, "previous"), version: previousVersion };
  const install = await installBuild(current, "current");
  const result = await runTrials(root, install, app, version, execute, shutdown, prior, memory);
  result.installerSha256 = current.sha256;
  if (previous) result.previousInstallerSha256 = previous.sha256;
  return result;
}

async function main() {
  const { values } = parseArgs({ options: {
    installer: { type: "string" }, app: { type: "string" }, out: { type: "string" },
    "previous-installer": { type: "string" }, "previous-version": { type: "string" },
    "memory-check": { type: "boolean" }, "memory-wait-ms": { type: "string" },
    "min-free-ram-mib": { type: "string" }, "min-free-commit-mib": { type: "string" },
  } });
  const { installer, app, out } = values;
  const policy = memoryPolicy(values);
  const { version } = desktopApp(app);
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Requires Windows x64");
  if (out && (fs.existsSync(out) || !fs.statSync(path.dirname(path.resolve(out))).isDirectory())) {
    throw new Error("Choose a new report file in an existing directory");
  }
  const parent = fs.realpathSync(os.tmpdir());
  if (!/^[a-z]:\\/i.test(parent)) throw new Error("Use local Windows paths");
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const env = isolatedEnvironment(root, path.join(root, "setup"));
  const memory = createMemoryMonitor(policy, () => readWindowsMemory(root, env));
  let result;
  try {
    result = await verifyInstallers({ root, app, version, installer, memory,
      previousInstaller: values["previous-installer"], previousVersion: values["previous-version"] });
  } catch (error) {
    if (!memory) throw error;
    if (!memory.report.failure) memory.failure("verification-failed", {}, error);
  } finally {
    const retained = await cleanupTestRoot(parent, root, env).catch((error) => {
      if (!memory) throw error;
      memory.failure("cleanup-failed", {}, error);
    });
    if (retained) {
      if (!memory) console.warn("Preserved external LocalLow profile files in " + root);
      else memory.report.externalProfileFilesRetained = true;
      if (result) result.externalProfileFilesRetained = true;
    }
  }
  if (memory?.report.failure) {
    console.error(JSON.stringify({ ok: false, app, version, memory: memory.report }));
    process.exitCode = 1;
    return;
  }
  const json = JSON.stringify(result);
  if (out) fs.writeFileSync(out, json + "\n", { flag: "wx" });
  console.log(json);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
