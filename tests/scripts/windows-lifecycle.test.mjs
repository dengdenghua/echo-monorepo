import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { desktopApp } from "../../scripts/package-common.mjs";
import { captureInstallation, planUpgrade, qualifyReference, quarantinePrevious } from "../../scripts/windows-upgrade-inventory.mjs";
import { inspectBuild, isolatedEnvironment } from "../../scripts/verify-installed-desktop.mjs";
import { rendererDirName } from "../../scripts/windows-renderer-root.mjs";
import { lifecycle } from "../../scripts/verify-windows-lifecycle.mjs";
import {
  checkPayload, compilerPin, inventory, payloadDigest, pinDirectory, qaScript, qualifyPair, verifyInput, verifySums,
} from "../../scripts/windows-lifecycle-policy.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
const version = desktopApp("ai").version;
const build = (name) => ({
  sha256: hash("installer-" + name), backend: hash("backend-" + name), sdk: hash("sdk"),
});
const previous = build("previous");
const current = build("current");
const modern = name => ({ ...build(name), renderer: hash(JSON.stringify([
  ["index.html", hash(name)], ["main.js", hash(name + "-ui")],
])) });
const key = "0123456789abcdef".repeat(3);

function report(builds = { previous, current }, releases = { version, previousVersion: version }) {
  return {
    ok: true, app: "ai", ...releases, ownerReady: true, uiSessionVerified: true,
    comparison: releases.version === releases.previousVersion ? "build-only" : "upgrade-rollback",
    portsReleased: true, rendererPortsReleased: true, processesExited: true, meiClean: true,
    previousInstallerSha256: previous.sha256, installerSha256: current.sha256,
    previousBackendSha256: previous.backend, backendSha256: current.backend,
    previousSdkSha256: previous.sdk, sdkSha256: current.sdk,
    previousRendererSha256: builds.previous.renderer, rendererSha256: builds.current.renderer,
    launches: ["create", "read", "read", "read", "isolated"].map((mode, i) => {
      const old = i === 0 || i === 2;
      return { step: i + 1, mode, version: old ? releases.previousVersion : releases.version,
        profile: i === 4 ? "second" : "first",
        build: old ? "previous" : "current", backendSha256: (old ? previous : current).backend,
        rendererSha256: (old ? builds.previous : builds.current).renderer,
        sdkSha256: current.sdk };
    }),
  };
}

function workspace(t) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const guard = pinDirectory(root);
  t.after(() => {
    guard();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}

function write(dir, name, bytes) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

function payload(dir, name, rendererSha256, appVersion = version) {
  const ui = rendererSha256 ? rendererDirName(rendererSha256) : "app-dist";
  if (rendererSha256) {
    write(dir, "runtime/windows-renderer-root.mjs", "throw new Error('do not import the installed verifier')");
    write(dir, ui + "/main.js", name + "-ui");
  }
  for (const file of ["runtime/node.exe", "start-echo-ai.mjs", ui + "/index.html",
    "echo-runtime/echo_shell.exe", "lean-browser/Chrome-bin/chrome.exe",
    "codex/bin/codex.exe", "config.desktop.yaml", "assets/" + name + ".js"]) write(dir, file, name);
  write(dir, "backend/echo-backend.exe", "backend-" + name);
  write(dir, "echo-sdk/index.mjs", "sdk");
  write(dir, "manifest.json", JSON.stringify({
    app: "ai", name: "echo-ai-desktop", version: appVersion, platform: "win32", arch: "x64", zeroElectron: true,
    sdkSha256: current.sdk, sdkSourceSha256: current.sdk, sdkPatches: [],
    rendererSha256,
  }));
}

test("require independently qualified previous and current bytes and all five trial receipts", () => {
  const opts = { app: "ai", version, previousVersion: version,
    previousSha256: previous.sha256, installerSha256: current.sha256,
    previousReport: report(), report: report() };
  assert.deepEqual(qualifyPair(opts), { previous, current });
  for (const change of [{ app: "os" }, { previousVersion: "9.9.9" }, { installerSha256: hash("unknown") },
    { previousSha256: current.sha256 }, { report: { ...report(), portsReleased: false } },
    { report: { ...report(), memory: { failure: "low" } } }, { previousReport: { ...report(), launches: [] } }]) {
    assert.throws(() => qualifyPair({ ...opts, ...change }));
  }
  opts.report.launches[1].backendSha256 = previous.backend;
  assert.throws(() => qualifyPair(opts), /Inconsistent/);
});

const upgrade = { previousVersion: "0.1.9", version: "0.2.0" };
function upgradeInputs(releases = upgrade) {
  const fresh = report({ previous, current: modern("current") }, releases);
  return { app: "ai", ...releases, previousSha256: previous.sha256, installerSha256: current.sha256,
    report: fresh, previousReport: structuredClone(fresh) };
}

test("release versions are three strict decimal components compared numerically", () => {
  const inputs = (previousVersion, version) => upgradeInputs({ previousVersion, version });
  assert.doesNotThrow(() => qualifyPair(inputs("1.9.99", "1.10.0")));
  assert.doesNotThrow(() => qualifyPair(inputs("9.99.99", "10.0.0")));
  for (const [old, next] of [["1.10.0", "1.9.99"], ["2.0.0", "1.99.0"],
    ["1.0.9007199254740993", "1.0.9007199254740992"]]) {
    assert.throws(() => qualifyPair(inputs(old, next)), /newer/);
  }
  for (const bad of [undefined, null, 1, ["1.2.3"], "01.2.3", "1.02.3", "1.2.03",
    "-1.0.0", "1.2", "1.2.3.4", "1.0.0+build", "1.0.0-preview", "1.0.0 "]) {
    assert.throws(() => qualifyPair(inputs(bad, "2.0.0")), /numeric release versions/);
    assert.throws(() => qualifyPair(inputs("0.0.1", bad)), /numeric release versions/);
  }
});

test("cross-version evidence must come from one fresh trial of the ordered pair", () => {
  const opts = upgradeInputs();
  assert.deepEqual(qualifyPair(opts), { previous, current: modern("current") });
  assert.throws(() => qualifyPair({ ...opts, previousSha256: current.sha256, installerSha256: previous.sha256 }));
  assert.throws(() => qualifyPair({ ...opts, previousReport: { ...opts.report, installerSha256: hash("else") } }));
  assert.throws(() => qualifyPair({ ...opts, previousReport: { ...opts.report, ports: [12345] } }));
  const reject = fresh => assert.throws(() => qualifyPair({ ...opts, previousReport: fresh, report: fresh }));
  const fresh = opts.report;
  for (const patch of [{ previousVersion: "0.1.8" }, { version: "0.3.0" }, { comparison: "build-only" },
    { comparison: undefined }, { lifecycle: "same-path-overlay-uninstall-reinstall" },
    { launches: fresh.launches.slice(1) }, { launches: fresh.launches.toReversed() },
    { installerSha256: previous.sha256, previousInstallerSha256: current.sha256 }]) reject({ ...fresh, ...patch });
  for (const patch of [{ version: upgrade.version }, { backendSha256: current.backend }, { build: "current" }]) {
    const edited = structuredClone(fresh);
    Object.assign(edited.launches[2], patch);
    reject(edited);
  }
  const relabelled = structuredClone(fresh);
  relabelled.previousBackendSha256 = current.backend;
  for (const launch of relabelled.launches) launch.backendSha256 = current.backend;
  reject(relabelled);
});

test("payload hashes reject omissions, unknown paths and duplicates", () => {
  const set = new Map([["a/b", hash("data")]]);
  const line = hash("data") + "  a/b\n";
  verifySums(set, line);
  for (const wrong of [line + line, line.replace("a/b", "../a/b"), line.replace("a/b", "c"), "", line.slice(1)]) {
    assert.throws(() => verifySums(set, wrong));
  }
});

test("Windows metadata binds the exact renderer tree and feed, with no legacy fallback", t => {
  const root = workspace(t);
  const source = path.join(root, "source");
  const meta = path.join(root, "meta");
  const renderer = modern("current").renderer;
  const ui = rendererDirName(renderer);
  payload(source, "current", renderer);
  const builder = fileURLToPath(new URL("../../scripts/build-windows-installer.mjs", import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath,
    [builder, "--app", "ai", "--portable", source, "--out", meta, ...args],
    { cwd: root, windowsHide: true, timeout: 10_000, stdio: "pipe", encoding: "utf8" }));
  const { feed } = run();
  assert.equal(feed.rendererSha256, renderer);
  const files = inventory(source);
  const sums = fs.readFileSync(path.join(meta, "SHA256SUMS.txt"), "utf8");
  verifySums(files, sums);
  assert.ok(files.has(ui + "/main.js"));
  assert.equal(run("--verify-only").verifiedFiles, files.size);
  write(meta, "latest-win.json", JSON.stringify({ ...feed, rendererSha256: hash("conflict") }));
  assert.throws(() => run("--verify-only"), /inconsistent/);
  const duplicate = sums.replace(/^.+$/m, sums.trim().split("\n").at(-1));
  write(meta, "SHA256SUMS.txt", duplicate);
  write(meta, "latest-win.json", JSON.stringify({ ...feed, sha256: hash(duplicate) }));
  assert.throws(() => run("--verify-only"), /duplicate/);
  write(source, ui + "/main.js", "edited");
  assert.throws(run, /renderer SHA-256 mismatch/);
  write(source, "app-dist/index.html", "untrusted fallback");
  assert.throws(run, /renderer layout/);
});

test("fresh qualification rejects mixed layouts, missing or malformed digests and old receipts for a new UI", t => {
  const source = workspace(t);
  const renderer = modern("current").renderer;
  payload(source, "current", renderer);
  const inspect = () => inspectBuild(source, "ai", version, "current");
  const installed = inspect();
  const files = inventory(source);
  checkPayload(files, installed, modern("current"));
  assert.throws(() => checkPayload(files, installed, current), /qualification/);
  const data = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
  for (const value of [undefined, "", null, [renderer], renderer.toUpperCase(), hash("different")]) {
    write(source, "manifest.json", JSON.stringify({ ...data, rendererSha256: value }));
    assert.throws(inspect, /renderer/);
  }
  write(source, "manifest.json", JSON.stringify(data));
  fs.mkdirSync(path.join(source, rendererDirName(hash("extra"))));
  assert.throws(inspect, /renderer layout/);
});

test("link, directory substitution and changed executable are refused", (t) => {
  const root = workspace(t);
  const file = write(root, "target/installer.exe", "test");
  const folder = path.dirname(file);
  const guard = pinDirectory(folder);
  verifyInput(file, hash("test"));
  assert.throws(() => verifyInput(file, hash("different")));
  fs.linkSync(file, path.join(root, "link"));
  assert.throws(() => inventory(folder), /redirected/);
  fs.renameSync(folder, path.join(root, "old"));
  fs.mkdirSync(folder);
  assert.throws(guard, /identity/);
  fs.symlinkSync(path.join(root, "old"), path.join(folder, "jump"), "junction");
  assert.throws(() => inventory(folder), /redirected/);
});

test("QA script only takes the release file rules and pins the install and uninstall destination", () => {
  const dir = () => "C:\\QA Temp\\echo-qa-abc123\\Echo-Install-" + randomUUID();
  const source = dir();
  const target = dir();
  const release = "[Files]\nSource: \"Check-EchoAI.ps1\"; Flags: dontcopy\n" +
    `Source: "${source}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs\n\n[Icons]\n[Registry]\n`;
  const opts = { source, target, key, version, app: "ai", release };
  const script = qaScript(opts);
  for (const text of ["CreateUninstallRegKey=no", "Uninstallable=yes", "UsePreviousAppDir=no",
    "CloseApplications=no", "RestartApplications=no", "DefaultDirName=" + target,
    "WizardSilent and OwnsTarget", "UninstallSilent and OwnsTarget", "OwnsTarget(WizardDirValue)",
    "ExpandConstant('{tmp}\\Check-EchoAI.ps1')", "ECHO_QA_KEY"]) assert.ok(script.includes(text), text);
  assert.doesNotMatch(script, /\[(?:Run|Icons|Registry|UninstallDelete|UninstallRun)\]|uninsdeletekey|\$\{/);
  for (const change of [{ source: target }, { target: "C:\\Programs\\EchoAI" },
    { target: target.replace("QA Temp", "QA'Temp") }, { key: "" },
    { release: release.replace("ignoreversion", "uninsneveruninstall") }]) {
    assert.throws(() => qaScript({ ...opts, ...change }));
  }
});

// Compilation only. The test never launches an installer or an uninstaller.
test("pinned ISCC compiles a synthetic QA overlay using the real release policy", {
  skip: process.platform !== "win32" || !process.env.ECHO_ISCC,
}, (t) => {
  const root = workspace(t);
  const source = path.join(root, "Echo-Install-" + randomUUID());
  const target = path.join(root, "Echo-Install-" + randomUUID());
  const meta = path.join(root, "metadata");
  const env = isolatedEnvironment(root, path.join(root, "setup"));
  fs.mkdirSync(env.USERPROFILE);
  const opts = { cwd: root, env, windowsHide: true, timeout: 30_000 };
  payload(source, "current");
  const script = fileURLToPath(new URL("../../scripts/build-windows-installer.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "--app", "ai", "--portable", source, "--out", meta], opts);
  const release = fs.readFileSync(path.join(meta, "EchoAI-Setup.iss"), "utf8");
  const iss = write(meta, "Lifecycle.iss", "\ufeff" + qaScript({ target, source, app: "ai", version, key, release }));
  verifyInput(process.env.ECHO_ISCC, compilerPin);
  execFileSync(process.env.ECHO_ISCC, ["/Q", "/O" + meta, iss], opts);
  assert.ok(fs.statSync(path.join(meta, "Lifecycle.exe")).size > 0);
  assert.ok(!fs.existsSync(target));
});

function idlePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function simulation(t, fault, reference, builds = { previous, current },
  releases = { version, previousVersion: version }) {
  const root = workspace(t);
  const ports = [await idlePort(), await idlePort()];
  const a = write(root, "a.exe", "installer-previous");
  const b = write(root, "b.exe", "installer-current");
  const events = [];
  const profiles = new Set();
  let active, overlay, currentFiles, draft, secret;
  const compile = (ctx, files) => {
    assert.equal(ctx.target, active);
    secret = ctx.key;
    currentFiles = files;
    overlay = write(root, "overlay.exe", "overlay");
    return { exe: overlay, sha256: hash("overlay") };
  };
  function execute(file, args, cwd, env, operation) {
    assert.ok(!env.ECHO_BACKEND_URL);
    if (file === a || file === b || file === overlay) {
      assert.equal(cwd, root);
      assert.ok(args.includes("/NOCLOSEAPPLICATIONS"));
      const target = args.find((arg) => arg.startsWith("/DIR=")).slice(5);
      assert.equal(path.dirname(target), root);
      if (file !== overlay) {
        assert.ok(!fs.existsSync(target));
        assert.ok(args.includes("/ECHOISOLATED=1"));
        if (!active) active = target;
        if (file === a) assert.equal(target, active);
        else assert.notEqual(target, active);
        events.push(file === a ? "restore A" : "recover B");
        const name = file === a ? "previous" : "current";
        const rollback = file === a && events.includes("uninstall");
        const wrongVersion = rollback ? fault === "rollback-version" : fault === "previous-version";
        payload(target, name, builds[name].renderer,
          file === a && !wrongVersion ? releases.previousVersion : releases.version);
        if (rollback && fault === "rollback-content") write(target, "assets/previous.js", "changed");
      } else {
        assert.equal(target, active);
        if (reference) assert.ok(!fs.existsSync(path.join(active, "assets/previous.js")));
        assert.equal(env.ECHO_QA_KEY, secret);
        assert.ok(!fs.existsSync(path.join(target, "unins000.exe")));
        assert.ok(fs.existsSync(path.join(target, "keep-" + secret + ".txt")));
        events.push("overlay");
        payload(active, "current", builds.current.renderer, releases.version);
        write(active, "unins000.exe", "uninstaller");
        write(active, "unins000.dat", "log");
        if (fault === "stale") write(active, "backend/echo-backend.exe", "backend-previous");
        if (fault === "reintroduced") write(active, "assets/previous.js", "previous");
        if (fault === "archive") {
          const archive = fs.readdirSync(root).find(name => name.startsWith("previous-only-"));
          write(root, archive + "/0", "tampered");
        }
      }
      return "";
    }
    if (file === path.join(active, "unins000.exe")) {
      assert.equal(env.ECHO_QA_KEY, secret);
      assert.deepEqual(args, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]);
      events.push("uninstall");
      for (const name of [...currentFiles.keys(), "unins000.exe", "unins000.dat"]) {
        if (fault !== "partial" || name !== "manifest.json") fs.unlinkSync(path.join(active, name));
      }
      if (fault === "sentinel") write(active, "keep-" + secret + ".txt", "damaged");
      if (fault === "previous") fs.unlinkSync(path.join(active, "assets/previous.js"));
      return "";
    }
    assert.equal(file, path.join(active, "runtime/node.exe"));
    assert.deepEqual(args, [path.join(active, "start-echo-ai.mjs"), "--smoke"]);
    assert.equal(cwd, active);
    assert.equal(env.ECHO_QA_KEY, undefined);
    const mode = env.ECHO_PACKAGE_SMOKE_MODE;
    assert.equal(operation, mode);
    draft ??= env.ECHO_PACKAGE_SMOKE_DRAFT;
    assert.equal(env.ECHO_PACKAGE_SMOKE_DRAFT, draft);
    profiles.add(env.ECHO_DATA_DIR);
    assert.equal(profiles.size, mode === "isolated" ? 2 : 1);
    const name = fs.readFileSync(path.join(active, "start-echo-ai.mjs"), "utf8");
    if (reference && name === "current") assert.ok(!fs.existsSync(path.join(active, "assets/previous.js")));
    if (reference && name === "previous") {
      assert.equal(fs.readFileSync(path.join(active, "assets/previous.js"), "utf8"), "previous");
      if (fault === "unknown") write(active, "assets/current.js", "user");
      if (fault === "modified") write(active, "assets/previous.js", "user");
      if (fault === "directory") fs.mkdirSync(path.join(active, "extra"));
    }
    events.push(name + " " + mode);
    if (name === "current" && fault === "uninstaller") write(active, "unins000.dat", "redirect");
    const backendBaseURL = "http://127.0.0.1:" + env.ECHO_PACKAGE_SMOKE_PORT;
    const installed = JSON.parse(fs.readFileSync(path.join(active, "manifest.json"), "utf8"));
    return JSON.stringify({
      ok: true, managedBackend: true, backendReady: true, ownerReady: true, uiSessionVerified: true,
      draftCheck: mode, ipcVersionRoundTrip: installed.version, backendBaseURL, ipcBackendBaseURL: backendBaseURL,
      hasEchoIPC: true, hasWindowEcho: true, rootMounted: true, isEchoShell: true, isElectron: false,
      rendererOrigin: "http://127.0.0.1:" + ports[profiles.size - 1],
    });
  }
  const pending = lifecycle({
    root, app: "ai", ...releases, reference, env: isolatedEnvironment(root, path.join(root, "setup")),
    previous: { ...builds.previous, exe: a }, current: { ...builds.current, exe: b }, guard: pinDirectory(root),
    execute, memory: {
      checkpoint(phase, { step }) {
        if (phase !== "before-launch" || step !== 2) return;
        if (fault === "changed-ui") write(active, rendererDirName(builds.current.renderer) + "/main.js", "other");
        if (fault === "changed-manifest") write(active, "manifest.json", "{}");
      }, failure() {}, sample() {},
    }, shutdown() {}, wait() {},
  }, compile);
  return { pending, events };
}

test("real verifier sequence uses a single target and records two separately verified removals", async (t) => {
  const { pending, events } = await simulation(t);
  const result = await pending;
  assert.deepEqual(events, ["restore A", "recover B", "previous create", "overlay", "current read",
    "uninstall", "restore A", "previous read", "overlay", "current read", "current isolated", "uninstall"]);
  assert.equal(result.comparison, "build-only");
  assert.equal(result.cycles.length, 2);
  assert.ok(result.cycles.every((cycle) => cycle.currentFilesRemoved === result.currentFiles &&
    cycle.sentinelPreserved && cycle.preservedPreviousFiles === 1));
});

test("two versions survive both overlay cycles and a verified rollback with and without a reference", async t => {
  const pair = qualifyPair(upgradeInputs());
  const identity = { app: "ai", ...upgrade, ...pair };
  const run = async reference => (await simulation(t, undefined, reference, pair, upgrade)).pending;
  const baseline = await run();
  const ref = qualifyReference(baseline, identity);
  const isolated = await run(ref);
  for (const result of [baseline, isolated]) {
    assert.equal(result.comparison, "upgrade-rollback");
    assert.deepEqual(result.launches.map(row => row.version), ["0.1.9", "0.2.0", "0.1.9", "0.2.0", "0.2.0"]);
    assert.equal(result.rollbackPayloadSha256, baseline.previousPayloadSha256);
    assert.equal(result.cycles.length, 2);
  }
  assert.equal(isolated.upgradePolicy, "reference-quarantine");
  for (const patch of [{ version: upgrade.previousVersion }, { previousVersion: upgrade.version },
    { comparison: "build-only" }, { currentPayloadSha256: baseline.previousPayloadSha256 },
    { rollbackPayloadSha256: undefined }, { rollbackPayloadSha256: baseline.currentPayloadSha256 },
    { launches: baseline.launches.map(row => ({ ...row, version: upgrade.version })) }]) {
    assert.throws(() => qualifyReference({ ...baseline, ...patch }, identity));
  }
  for (const fault of ["previous-version", "rollback-version", "rollback-content"]) {
    const { pending, events } = await simulation(t, fault, undefined, pair, upgrade);
    await assert.rejects(pending, fault === "rollback-content" ? /Rollback payload/ : /previous: Installed/);
    assert.equal(events.includes("previous read"), false);
  }
});

test("legacy and content-addressed builds bind each of five launches to the correct renderer", async t => {
  for (const builds of [{ previous, current: modern("current") },
    { previous: modern("previous"), current: modern("current") }, { previous: modern("previous"), current }]) {
    const opts = { app: "ai", version, previousVersion: version,
      previousSha256: previous.sha256, installerSha256: current.sha256,
      previousReport: report(builds), report: report(builds) };
    const pair = qualifyPair(opts);
    assert.deepEqual(pair, builds);
    opts.report.launches[3].rendererSha256 = hash("mismatch");
    assert.throws(() => qualifyPair(opts), /Inconsistent/);
    const baseline = await (await simulation(t, undefined, undefined, pair)).pending;
    assert.equal(baseline.rendererSha256, pair.current.renderer);
    assert.equal(baseline.previousRendererSha256, pair.previous.renderer);
    for (const launch of baseline.launches) assert.equal(launch.rendererSha256, pair[launch.build].renderer);
    const identity = { app: "ai", version, ...pair };
    const ref = qualifyReference(baseline, identity);
    for (const field of ["rendererSha256", "previousRendererSha256"]) {
      assert.throws(() => qualifyReference({ ...baseline, [field]: hash("wrong") }, identity), /incompatible/i);
    }
    const launches = baseline.launches.map(launch => ({ ...launch, rendererSha256: hash("wrong") }));
    assert.throws(() => qualifyReference({ ...baseline, launches }, identity), /launch history/);
    const isolated = await (await simulation(t, undefined, ref, pair)).pending;
    assert.equal(isolated.rollbackPayloadSha256, baseline.previousPayloadSha256);
    assert.ok(isolated.cycles.every(cycle => cycle.previousFilesInTargetAfterRemoval === 0));
  }
});

test("a previous app-dist cannot mask renderer or manifest changes while the launch gate waits", async t => {
  for (const fault of ["changed-ui", "changed-manifest"]) {
    const { pending, events } = await simulation(t, fault, undefined, { previous, current: modern("current") });
    await assert.rejects(pending, /renderer SHA-256 mismatch|identity or content changed/);
    assert.deepEqual(events, ["restore A", "recover B", "previous create", "overlay"]);
  }
});

for (const fault of ["stale", "uninstaller", "partial", "sentinel", "previous"]) {
  test("stop before rollback on " + fault + " mismatch", async (t) => {
    const { pending, events } = await simulation(t, fault);
    await assert.rejects(pending, /changed bytes/);
    assert.equal(events.filter((step) => step === "restore A").length, 1);
    assert.equal(events.includes("uninstall"), !["stale", "uninstaller"].includes(fault));
  });
}

function makeReference(old, next, exclusiveCount) {
  return {
    previous: payloadDigest(old), current: payloadDigest(next),
    previousCount: old.size, currentCount: next.size, exclusiveCount,
  };
}

test("reference binds both payloads, their launch evidence and the removal counts", async t => {
  const baseline = await (await simulation(t)).pending;
  const identity = { app: "ai", version, previous, current };
  assert.equal(baseline.upgradePolicy, "observation-only");
  const ref = qualifyReference(baseline, identity);
  assert.equal(ref.exclusiveCount, 1);
  const improved = await (await simulation(t, undefined, ref)).pending;
  assert.equal(improved.upgradePolicy, "reference-quarantine");
  assert.equal(improved.rollbackPayloadSha256, baseline.previousPayloadSha256);
  assert.deepEqual(improved.upgradePlan.exclusive, [{ name: "assets/previous.js", sha256: hash("previous") }]);
  assert.equal(improved.upgradePlan.newFiles, 1);
  assert.equal(improved.cycles.length, 2);
  for (const cycle of improved.cycles) {
    assert.equal(cycle.quarantinedFiles, 1);
    assert.equal(cycle.quarantinedSha256, improved.upgradePlan.exclusiveSha256);
    assert.equal(cycle.previousFilesInTargetAtLaunch, 0);
    assert.equal(cycle.previousFilesInTargetAfterRemoval, 0);
    assert.equal(cycle.quarantineVerified, true);
  }
  for (const patch of [
    { previousInstallerSha256: current.sha256 }, { compilerSha256: hash("fake") },
    { currentPayloadSha256: "" }, { cycles: [] }, { processesExited: false },
    { cycles: [baseline.cycles[0], { ...baseline.cycles[1], preservedPreviousFiles: 2 }] },
    { launches: [...baseline.launches.slice(1), baseline.launches[0]] },
  ]) assert.throws(() => qualifyReference({ ...baseline, ...patch }, identity));
  for (const patch of [{ current: hash("fake") }, { previous: hash("fake") }, { exclusiveCount: 2 }]) {
    const { pending, events } = await simulation(t, undefined, { ...ref, ...patch });
    await assert.rejects(pending, /full-payload/);
    assert.deepEqual(events, ["restore A", "recover B"]);
  }
});

test("invalid, ambiguous and conflicting Windows paths fail before mutation", () => {
  for (const name of ["../foo", "a\\b", "a//b", "AUX.txt", "a/b. ", "x:y", "A/B", "a/b/subdir", "a"]) {
    const old = new Map([["a/b", hash("a")]]);
    const next = new Map([[name, hash("b")]]);
    assert.throws(() => planUpgrade(old, next, makeReference(old, next, 1)), /Windows payload/);
  }
});

function upgradeFixture(t) {
  const root = workspace(t);
  const target = path.join(root, "Echo-Install-" + randomUUID());
  write(target, "x/a", "first");
  write(target, "x/b", "second");
  const prior = captureInstallation(target);
  const current = new Map([["current", hash("new")]]);
  const reference = makeReference(prior.files, current, 2);
  const marker = "keep-" + key + ".txt";
  write(target, marker, "marker");
  const expected = new Map([...prior.files, [marker, hash("marker")]]);
  return { root, target, prior, current, reference, expected };
}

test("a preflight interruption restores only the files already moved", t => {
  const { root, target, prior, current, reference, expected } = upgradeFixture(t);
  const originalRename = fs.renameSync;
  let moves = 0;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (++moves === 2) throw new Error("simulated lock");
    return originalRename(from, to);
  });
  assert.throws(() => quarantinePrevious({ root, target, prior, current, reference, expected }), /simulated lock/);
  assert.equal(moves, 3);
  assert.deepEqual(inventory(target), expected);
});

test("a failed restoration never overwrites an occupied source slot", t => {
  const trial = upgradeFixture(t);
  const originalRename = fs.renameSync;
  let stored;
  t.mock.method(fs, "renameSync", (from, to) => {
    if (stored) {
      write(trial.target, "x/a", "do not replace");
      throw new Error("simulated failure before the next move");
    }
    stored = to;
    return originalRename(from, to);
  });
  assert.throws(() => quarantinePrevious(trial), /safe restoration was blocked/);
  assert.equal(fs.readFileSync(path.join(trial.target, "x/a"), "utf8"), "do not replace");
  assert.equal(fs.readFileSync(stored, "utf8"), "first");
  assert.equal(fs.readFileSync(path.join(trial.target, "x/b"), "utf8"), "second");
});

test("preflight refuses a replacement directory even with identical contents", t => {
  const trial = upgradeFixture(t);
  const dir = path.join(trial.target, "x");
  const old = path.join(trial.root, "original");
  fs.renameSync(dir, old);
  fs.cpSync(old, dir, { recursive: true });
  assert.deepEqual(inventory(trial.target), trial.expected);
  assert.throws(() => quarantinePrevious(trial), /identity changed/);
  assert.deepEqual(inventory(old), inventory(dir));
});

test("preflight refuses hard-linked files and directory links without touching external contents", t => {
  const trial = upgradeFixture(t);
  const file = path.join(trial.target, "x/a");
  const link = path.join(trial.root, "hard-link");
  fs.linkSync(file, link);
  assert.throws(() => quarantinePrevious(trial), /redirected/);
  assert.equal(fs.readFileSync(link, "utf8"), "first");
  fs.unlinkSync(link);
  const originalDir = path.join(trial.root, "original");
  fs.renameSync(path.dirname(file), originalDir);
  fs.symlinkSync(originalDir, path.dirname(file), "junction");
  assert.throws(() => quarantinePrevious(trial), /redirected/);
  assert.equal(fs.readFileSync(path.join(originalDir, "a"), "utf8"), "first");
});

test("isolated upgrade refuses in-place changes and verifies quarantine before launching B", async t => {
  const baseline = await (await simulation(t)).pending;
  const ref = qualifyReference(baseline, { app: "ai", version, previous, current });
  for (const fault of ["unknown", "modified", "directory", "archive", "reintroduced"]) {
    const { pending, events } = await simulation(t, fault, ref);
    await assert.rejects(pending, /changed bytes|Unknown directory/);
    assert.equal(events.includes("overlay"), ["archive", "reintroduced"].includes(fault));
    assert.ok(!events.includes("current read"));
    assert.ok(!events.includes("uninstall"));
  }
});
