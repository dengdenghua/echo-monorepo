#!/usr/bin/env node
// An opt-in test harness. No directory, uninstall record or product registry
// key supplied by an installer, a caller or an existing installation is used.
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { desktopApp, sha256File } from "./package-common.mjs";
import { readWindowsManifest, verifyWindowsRenderer } from "./windows-renderer-root.mjs";
import {
  cleanupTestRoot, createMemoryMonitor, inspectBuild, isolatedEnvironment, memoryPolicy,
  readWindowsMemory, run, runBuildTrials,
} from "./verify-installed-desktop.mjs";
import {
  checkPayload, compilerPin, inventory, lifecycleComparison, matchInventory, payloadDigest, pinDirectory,
  qaScript, qualifyPair, verifyFile, verifyInput, verifyOverlay, verifyRemoval, verifySums,
} from "./windows-lifecycle-policy.mjs";
import {
  captureInstallation, planUpgrade, qualifyReference, quarantinePrevious,
} from "./windows-upgrade-inventory.mjs";

const silent = ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"];
const installArgs = [...silent, "/SP-", "/NOCLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS"];
const builder = fileURLToPath(new URL("./build-windows-installer.mjs", import.meta.url));
const timeout = 600_000;
const newDir = (root) => path.join(root, "Echo-Install-" + randomUUID());

function localExe(file) {
  if (!file || !/^[a-z]:\\/i.test(file) || /[:*?"<>|]/.test(file.slice(2)) || !/\.exe$/i.test(file)) {
    throw new Error("Supply absolute local Windows executable paths");
  }
  return path.resolve(file);
}

function readReport(file) {
  if (!file || !/^[a-z]:\\/i.test(file) || !/\.json$/i.test(file) || /[:*?"<>|]/.test(file.slice(2)) ||
      !fs.lstatSync(file).isFile() || fs.statSync(file).size > 1024 * 1024) {
    throw new Error("Expected a local trusted fresh-install comparison report");
  }
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function options() {
  const names = ["app", "installer", "installer-sha256", "previous-installer", "previous-version",
    "previous-sha256", "report", "previous-report", "reference", "out", "min-free-ram-mib", "min-free-commit-mib", "memory-wait-ms"];
  const { values } = parseArgs({ options: Object.fromEntries(names.map((k) => [k, { type: "string" }])) });
  const { app, out } = values;
  const { version } = desktopApp(app);
  const previousVersion = values["previous-version"];
  const pair = qualifyPair({ app, version, previousVersion,
    report: readReport(values.report), previousReport: readReport(values["previous-report"]),
    previousSha256: values["previous-sha256"], installerSha256: values["installer-sha256"] });
  if (!out || !/\.json$/i.test(out) || fs.existsSync(out) || !fs.statSync(path.dirname(out)).isDirectory()) {
    throw new Error("Choose a new --out JSON file in an existing directory");
  }
  return {
    app, version, previousVersion, out, compiler: localExe(process.env.ECHO_ISCC),
    reference: values.reference === undefined ? undefined :
      qualifyReference(readReport(values.reference), { app, version, previousVersion, ...pair }),
    current: { ...pair.current, exe: localExe(values.installer) },
    previous: { ...pair.previous, exe: localExe(values["previous-installer"]) },
    policy: memoryPolicy({ ...values, "memory-check": true }),
  };
}

function compileOverlay(ctx, files) {
  const { root, env, target, source, key, app, version, compiler, execute } = ctx;
  const meta = path.join(root, "metadata");
  fs.mkdirSync(meta);
  const invoke = [builder, "--app", app, "--portable", source, "--out", meta];
  execute(process.execPath, invoke, root, env, "Recover release manifest", timeout);
  const sums = fs.readFileSync(path.join(meta, "SHA256SUMS.txt"), "utf8");
  verifySums(files, sums);
  const release = fs.readFileSync(path.join(meta, `Echo${app.toUpperCase()}-Setup.iss`), "utf8");
  const iss = path.join(meta, "Lifecycle.iss");
  fs.writeFileSync(iss, "\ufeff" + qaScript({ target, source, release, app, version, key }), { flag: "wx" });
  verifyInput(compiler, compilerPin);
  execute(compiler, ["/Q", "/O" + meta, iss], root, env, "Compile private QA overlay", timeout);
  const exe = path.join(meta, "Lifecycle.exe");
  return { exe, sha256: sha256File(exe) };
}

function restore(ctx, build, dest) {
  const { root, env, app, version, execute } = ctx;
  const input = ctx[build];
  ctx.guard();
  if (fs.lstatSync(dest, { throwIfNoEntry: false })) throw new Error("Expected a fresh private destination");
  verifyInput(input.exe, input.sha256);
  execute(input.exe, ["/ECHOISOLATED=1", ...installArgs, "/DIR=" + dest],
    root, env, "Restore " + build, timeout);
  const guard = pinDirectory(dest);
  const captured = captureInstallation(dest);
  const inspected = inspectBuild(dest, app, build === "previous" ? ctx.previousVersion : version, build);
  checkPayload(captured.files, inspected, input);
  return { guard, ...captured, inspected };
}

// The application must release its files before anything can replace them.
// The setup and uninstall helpers occasionally finish removing their own
// temporary copies slightly after the launcher returns. Never terminate them.
async function waitForExit(root, env) {
  const script = [
    "$ErrorActionPreference='Stop'",
    "$p = Get-CimInstance Win32_Process -Property ExecutablePath",
    "@($p | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:QA_ROOT,[StringComparison]::OrdinalIgnoreCase) }).Count",
  ].join("; ");
  const deadline = Date.now() + 20_000;
  while (true) {
    const count = run(path.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", script], root,
      { ...env, QA_ROOT: root + path.sep }, "Check private processes", 15_000).trim();
    if (count === "0") return;
    if (!/^\d+$/.test(count) || Date.now() >= deadline) throw new Error("Private lifecycle process still active");
    await delay(500);
  }
}

function addSentinel(ctx, initial) {
  const name = "keep-" + ctx.key + ".txt";
  const file = path.join(ctx.target, name);
  fs.writeFileSync(file, randomBytes(40), { flag: "wx" });
  return new Map([...initial, [name, sha256File(file)]]);
}

async function overlay(ctx, prior, recovered, qa, state) {
  const { target, root, env, key, execute } = ctx;
  await ctx.memory.checkpoint("before-overlay", { cycle: state.cycle });
  ctx.guard();
  prior.guard();
  verifyInput(qa.exe, qa.sha256);
  if (ctx.reference) {
    state.isolation = quarantinePrevious({
      root, target, prior, current: recovered.files, reference: ctx.reference, expected: state.before,
    });
  } else {
    matchInventory(inventory(target), state.before, "Previous build before upgrade");
  }
  state.active = state.isolation?.active ?? state.before;
  execute(qa.exe, [...installArgs, "/DIR=" + target], root, { ...env, ECHO_QA_KEY: key },
    "Install private overlay", timeout);
  prior.guard();
  state.isolation?.verifyArchive();
  state.records = verifyOverlay(inventory(target), state.active, recovered.files);
}

async function uninstall(ctx, prior, recovered, state) {
  const { target, root, env, key, execute } = ctx;
  await ctx.memory.checkpoint("before-uninstall", { cycle: state.cycle });
  ctx.guard();
  prior.guard();
  state.isolation?.verifyArchive();
  const records = verifyOverlay(inventory(target), state.active, recovered.files);
  matchInventory(records, state.records, "Inno uninstaller identity");
  // Never search for an uninstaller, consult Windows registration or use a
  // path supplied by the application. The only admissible pair was produced
  // by our own overlay at this exact path in this cycle.
  const uninstaller = path.join(target, "unins000.exe");
  verifyInput(uninstaller, state.records.get("unins000.exe"));
  execute(uninstaller, silent, root, { ...env, ECHO_QA_KEY: key }, "Uninstall private overlay", timeout);
  await ctx.wait(root, env);
  ctx.guard();
  prior.guard();
  state.isolation?.verifyArchive();
  const rest = verifyRemoval(inventory(target), state.active, recovered.files);
  // The only allowed remainder in a reference run is the test sentinel.
  // Retire it without using deletion to manufacture an empty target.
  if (state.isolation && rest.size !== 1) throw new Error("Unexpected remainder after clean overlay removal");
  const retired = path.join(root, "retired-" + state.cycle);
  if (fs.lstatSync(retired, { throwIfNoEntry: false })) throw new Error("Unexpected retirement path");
  fs.renameSync(target, retired);
  matchInventory(inventory(retired), rest, "Preserved prior files");
  return {
    cycle: state.cycle, uninstallerSha256: state.records.get("unins000.exe"),
    uninstallLogSha256: state.records.get("unins000.dat"), currentFilesRemoved: recovered.files.size,
    preservedPreviousFiles: state.isolation?.plan.exclusive.length ?? (rest.size - 1),
    previousFilesInTargetAfterRemoval: rest.size - 1, sentinelPreserved: true, priorRemainderSha256: payloadDigest(rest),
    ...(state.isolation && {
      quarantinedFiles: state.isolation.plan.exclusive.length,
      quarantinedSha256: state.isolation.plan.exclusiveSha256, quarantineVerified: true,
      previousFilesInTargetAtLaunch: 0,
    }),
  };
}

// All directories are allocated here, including under test. No API accepts an
// installed target or a path to an existing uninstaller.
export async function lifecycle(options, compile = compileOverlay) {
  const ctx = {
    previousVersion: options.version, ...options, key: randomBytes(24).toString("hex"),
    target: newDir(options.root), source: newDir(options.root),
  };
  const { root, app, memory, execute, shutdown, target, source } = ctx;
  lifecycleComparison(ctx.previousVersion, ctx.version);
  await memory.checkpoint("before-install", { build: "previous" });
  let prior = restore(ctx, "previous", target);
  const original = prior.files;
  await memory.checkpoint("before-install", { build: "current" });
  const recovered = restore(ctx, "current", source);
  const plan = ctx.reference && planUpgrade(original, recovered.files, ctx.reference);
  await memory.checkpoint("before-compile", {});
  const qa = compile(ctx, recovered.files);
  ctx.guard();
  recovered.guard();
  matchInventory(inventory(source), recovered.files, "Recovered payload after compilation");
  // B is now contained in the QA installer. Free the redundant staging copy
  // before Inno starts writing the same files into the upgrade destination.
  fs.rmSync(source, { recursive: true, maxRetries: 3, retryDelay: 250 });
  const current = { ...recovered.inspected, install: target, node: prior.inspected.node, entry: prior.inspected.entry };
  let state = { cycle: 1, before: addSentinel(ctx, original) };
  const cycles = [];
  let rollbackPayloadSha256;
  async function prepare({ step }) {
    if (step === 2 || step === 4) await overlay(ctx, prior, recovered, qa, state);
    if (step === 3) {
      cycles.push(await uninstall(ctx, prior, recovered, state));
      await memory.checkpoint("before-reinstall", { build: "previous" });
      prior = restore(ctx, "previous", target);
      matchInventory(prior.files, original, "Rollback payload");
      state.isolation?.verifyArchive();
      rollbackPayloadSha256 = payloadDigest(prior.files);
      state = { cycle: 2, before: addSentinel(ctx, prior.files) };
    }
    ctx.guard();
    prior.guard();
  }
  // The launch gate may have waited several minutes for memory. Recheck
  // ownership and the *actual* target after that wait, before any launch.
  function launch(...args) {
    ctx.guard();
    prior.guard();
    if (state.isolation) {
      state.isolation.verifyArchive();
      const records = verifyOverlay(inventory(target), state.active, recovered.files);
      matchInventory(records, state.records, "Inno records before launch");
    } else if (ctx.reference) {
      matchInventory(prior.beforeUpgrade(), state.before, "Previous build before launch");
    }
    // The old UI may still coexist with the overlay. Recheck the exact
    // recovered manifest and only its active renderer after the launch gate.
    const active = state.records ? recovered : prior;
    const verify = name => verifyFile(path.join(target, name), active.files.get(name));
    verify("manifest.json");
    if (active.inspected.rendererSha256 === undefined) {
      verify("app-dist/index.html");
    } else {
      verify("runtime/windows-renderer-root.mjs");
      verifyWindowsRenderer(target, readWindowsManifest(target));
    }
    return execute(...args);
  }
  const result = await runBuildTrials({
    root, app, current, prior: prior.inspected, launch, shutdown, memory, prepare,
  });
  cycles.push(await uninstall(ctx, prior, recovered, state));
  return {
    ...result, lifecycle: "same-path-overlay-uninstall-reinstall", samePath: true,
    installerSha256: ctx.current.sha256, previousInstallerSha256: ctx.previous.sha256,
    qaInstallerSha256: qa.sha256, compilerSha256: compilerPin,
    previousPayloadSha256: payloadDigest(original), currentPayloadSha256: payloadDigest(recovered.files),
    previousFiles: original.size, currentFiles: recovered.files.size, rollbackVia: "uninstall-reinstall", cycles,
    upgradePolicy: plan ? "reference-quarantine" : "observation-only",
    rollbackPayloadSha256, ...(plan && { upgradePlan: plan }),
  };
}

async function main() {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Requires Windows x64");
  const opts = options();
  const parent = fs.realpathSync.native(os.tmpdir());
  const space = fs.statfsSync(parent);
  if (!/^[a-z]:\\/i.test(parent) || space.bavail * space.bsize < 6 * 2 ** 30) {
    throw new Error("Choose a local TEMP volume with 6 GiB free");
  }
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const guard = pinDirectory(root);
  const env = isolatedEnvironment(root, path.join(root, "setup"));
  const memory = createMemoryMonitor(opts.policy, () => readWindowsMemory(root, env));
  let result;
  try {
    fs.mkdirSync(env.USERPROFILE);
    result = await lifecycle({ ...opts, root, env, memory, guard, execute: run, wait: waitForExit });
  } catch (error) {
    memory.failure("lifecycle-failed", {}, error);
    throw error;
  } finally {
    guard();
    await waitForExit(root, env);
    const retained = await cleanupTestRoot(parent, root, env);
    if (retained && result) result.externalProfileFilesRetained = true;
  }
  fs.writeFileSync(opts.out, JSON.stringify(result) + "\n", { flag: "wx" });
  console.log(JSON.stringify(result));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exitCode = 1;
  });
}
