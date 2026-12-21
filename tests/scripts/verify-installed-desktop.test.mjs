import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { copyEchoSdk } from "../../scripts/package-common.mjs";
import {
  checkReceipt, cleanupTestRoot, createMemoryMonitor, isolatedEnvironment, memoryPolicy,
  readWindowsMemory, runTrials, verifyInstallers, verifyShutdown,
} from "../../scripts/verify-installed-desktop.mjs";

function receipt(mode, port, extra = {}) {
  const endpoint = `http://127.0.0.1:${port}`;
  return "launcher output\n" + JSON.stringify({
    ok: true, draftCheck: mode, ownerReady: true, managedBackend: true, backendReady: true,
    uiSessionVerified: true,
    ipcVersionRoundTrip: "2.3.4", ipcBackendBaseURL: endpoint, backendBaseURL: endpoint,
    rendererOrigin: "http://127.0.0.1:33344",
    rootMounted: true, hasEchoIPC: true, hasWindowEcho: true, isEchoShell: true, isElectron: false,
    sensitiveData: "do-not-log", ...extra,
  }) + "\n";
}

// The legacy Echo SDK replies inside the same try block as the handler. A
// lost connection during a successful reply used to trigger a second reply.
const legacySdk = `export async function invoke(msg, handler) {
      try {
        const res = await handler();
        await this.call("ipc.reply", {
          invokeId: msg.invokeId,
          ok: true,
          resultJson: JSON.stringify(res === undefined ? null : res),
        });
      } catch (err) {
        await this.call("ipc.reply", {
          invokeId: msg.invokeId,
          ok: false,
          error: err?.message || String(err),
        });
      }
}
`;

function sdkFixture(t, source = legacySdk) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-sdk-copy-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, maxRetries: 2 }));
  const original = path.join(root, "source");
  const copied = path.join(root, "installed");
  const entry = path.join(copied, "index.mjs");
  fs.mkdirSync(path.join(original, "lib"), { recursive: true });
  fs.writeFileSync(path.join(original, "index.mjs"), source);
  const dependency = Buffer.from([0, 1, 255]);
  fs.writeFileSync(path.join(original, "lib/fixture.bin"), dependency);
  const info = copyEchoSdk(original, copied);
  const bytes = fs.readFileSync(entry);
  assert.deepEqual(fs.readFileSync(path.join(original, "index.mjs")), Buffer.from(source));
  assert.deepEqual(fs.readFileSync(path.join(copied, "lib/fixture.bin")), dependency);
  assert.equal(info.sdkSourceSha256, createHash("sha256").update(source).digest("hex"));
  assert.equal(info.sdkSha256, createHash("sha256").update(bytes).digest("hex"));
  return { entry, bytes, info };
}

test("copyEchoSdk patches only the installed SDK and never retries on a closed pipe", async (t) => {
  const { entry, info } = sdkFixture(t);
  assert.deepEqual(info.sdkPatches, ["ipc-reply-on-close"]);
  assert.notEqual(info.sdkSourceSha256, info.sdkSha256);
  const { invoke } = await import(pathToFileURL(entry).href);
  const calls = [];
  const runtime = {
    closed: false,
    socket: { writable: true },
    async call(channel, data) {
      calls.push([channel, data]);
      this.closed = true;
      throw new Error("echo_shell pipe closed");
    },
  };
  await invoke.call(runtime, { invokeId: 17 }, async () => "done");
  assert.deepEqual(calls, [["ipc.reply", { invokeId: 17, ok: true, resultJson: '"done"' }]]);
});

test("copyEchoSdk tolerates a disconnect while forwarding a handler error", async (t) => {
  const { entry } = sdkFixture(t);
  const { invoke } = await import(pathToFileURL(entry).href);
  const replies = [];
  const runtime = {
    closed: false,
    socket: { writable: true },
    async call(channel, data) {
      replies.push([channel, data]);
      await Promise.resolve();
      this.closed = true;
      this.socket = null;
      throw new Error("echo_shell pipe closed");
    },
  };
  await invoke.call(runtime, { invokeId: 42 }, async () => { throw new Error("handler failed"); });
  assert.deepEqual(replies, [["ipc.reply", { invokeId: 42, ok: false, error: "handler failed" }]]);
});

test("copyEchoSdk keeps ordinary handler failures and successful replies visible", async (t) => {
  const { entry } = sdkFixture(t);
  const { invoke } = await import(pathToFileURL(entry).href);
  const replies = [];
  const runtime = {
    closed: false,
    socket: { writable: true },
    async call(channel, data) { replies.push([channel, data]); },
  };
  await invoke.call(runtime, { invokeId: 9 }, async () => { throw new Error("invalid input"); });
  await invoke.call(runtime, { invokeId: 10 }, async () => 123);
  assert.deepEqual(replies, [
    ["ipc.reply", { invokeId: 9, ok: false, error: "invalid input" }],
    ["ipc.reply", { invokeId: 10, ok: true, resultJson: "123" }],
  ]);
});

test("copyEchoSdk leaves an unrelated SDK byte-identical, including line endings", (t) => {
  const source = legacySdk.replaceAll("ipc.reply", "other.reply").replaceAll("\n", "\r\n");
  const { bytes, info } = sdkFixture(t, source);
  assert.deepEqual(info.sdkPatches, []);
  assert.equal(info.sdkSourceSha256, info.sdkSha256);
  assert.deepEqual(bytes, Buffer.from(source));
});

test("copyEchoSdk preserves CRLF and propagates a reply failure on a live connection", async (t) => {
  const { entry, bytes, info } = sdkFixture(t, legacySdk.replaceAll("\n", "\r\n"));
  assert.deepEqual(info.sdkPatches, ["ipc-reply-on-close"]);
  assert.doesNotMatch(bytes.toString("utf8"), /(?<!\r)\n/);
  const { invoke } = await import(pathToFileURL(entry).href);
  const runtime = {
    closed: false,
    socket: { writable: true },
    async call() { throw new Error("reply failed"); },
  };
  await assert.rejects(
    invoke.call(runtime, { invokeId: 19 }, async () => { throw new Error("handler failed"); }),
    /reply failed/,
  );
});

test("copyEchoSdk rejects ambiguous legacy implementation matches", (t) => {
  const source = legacySdk + legacySdk.replace("function invoke", "function invokeAgain");
  assert.throws(() => sdkFixture(t, source), /Ambiguous SDK/);
});

function testRoot(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "echo-check-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, maxRetries: 2 }));
  return root;
}

const hash = (value) => createHash("sha256").update(value).digest("hex");

function mockInstalled(install, version, build, override) {
  fs.mkdirSync(path.join(install, "runtime"), { recursive: true });
  fs.writeFileSync(path.join(install, "runtime/node.exe"), "stub");
  fs.writeFileSync(path.join(install, "start-echo-os.mjs"), "stub");
  fs.mkdirSync(path.join(install, "app-dist"));
  fs.writeFileSync(path.join(install, "app-dist/index.html"), build + "-renderer");
  fs.mkdirSync(path.join(install, "backend"));
  fs.writeFileSync(path.join(install, "backend/echo-backend.exe"), build + "-backend");
  fs.mkdirSync(path.join(install, "echo-sdk"));
  fs.writeFileSync(path.join(install, "echo-sdk/index.mjs"), build + "-sdk");
  const sdkSha256 = hash(build + "-sdk");
  fs.writeFileSync(path.join(install, "manifest.json"), JSON.stringify({
    sdkSha256, sdkSourceSha256: sdkSha256, sdkPatches: [],
    app: "os", version, platform: "win32", arch: "x64", ...override,
  }));
}

function fixture(t) {
  const root = testRoot(t);
  const install = path.join(root, "mock install");
  mockInstalled(install, "2.3.4", "current");
  return [root, install];
}

async function freeRendererOrigin() {
  const endpoint = net.createServer();
  await new Promise((resolve, reject) => {
    endpoint.once("error", reject);
    endpoint.listen(0, "127.0.0.1", resolve);
  });
  const rendererOrigin = `http://127.0.0.1:${endpoint.address().port}`;
  await new Promise((resolve) => endpoint.close(resolve));
  return rendererOrigin;
}

test("a changed SDK entry fails the installed package check before startup", async (t) => {
  const [root, install] = fixture(t);
  fs.appendFileSync(path.join(install, "echo-sdk/index.mjs"), "changed");
  await assert.rejects(runTrials(root, install, "os", "2.3.4", assert.fail), /Installed SDK/);
});

test("three launches share only the intended profile and never forward credentials", async (t) => {
  const [root, install] = fixture(t);
  const calls = [];
  const stopped = [];
  const rendererOrigin = await freeRendererOrigin();
  const launch = (file, args, cwd, env, mode) => {
    assert.equal(file, path.join(install, "runtime/node.exe"));
    assert.deepEqual(args, [path.join(install, "start-echo-os.mjs"), "--smoke"]);
    assert.equal(cwd, install);
    assert.equal(env.ECHO_PACKAGE_SMOKE_MODE, mode);
    assert.match(env.ECHO_PACKAGE_SMOKE_DRAFT, /^t[A-Za-z0-9]{21}$/);
    for (const key of ["ECHO_BACKEND_URL", "ECHO_SDK_PATH", "NODE_OPTIONS", "OPENAI_API_KEY"]) {
      assert.equal(key in env, false);
    }
    for (const key of ["TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ECHO_DATA_DIR"]) {
      assert.equal(env[key].startsWith(root + path.sep), true);
    }
    calls.push(env);
    return receipt(mode, env.ECHO_PACKAGE_SMOKE_PORT, { rendererOrigin });
  };
  const shutdown = (_, env, port) => {
    assert.equal(Number(env.ECHO_PACKAGE_SMOKE_PORT), port);
    stopped.push(port);
  };
  const summary = await runTrials(root, install, "os", "2.3.4", launch,
    process.platform === "win32" ? undefined : shutdown);
  assert.equal(summary.backendSha256, hash("current-backend"));
  assert.equal(summary.comparison, undefined);
  assert.deepEqual(summary.draftChecks, ["create", "read", "isolated"]);
  assert.deepEqual(calls.map((env) => env.ECHO_PACKAGE_SMOKE_MODE), ["create", "read", "isolated"]);
  assert.equal(calls[0].ECHO_DATA_DIR, calls[1].ECHO_DATA_DIR);
  assert.notEqual(calls[0].ECHO_DATA_DIR, calls[2].ECHO_DATA_DIR);
  assert.equal(new Set(calls.map((env) => env.ECHO_PACKAGE_SMOKE_DRAFT)).size, 1);
  assert.equal(new Set(summary.ports).size, 3);
  assert.equal(summary.rendererPortsReleased, true);
  assert.equal(new Set(summary.rendererPorts).size, 1);
  if (process.platform !== "win32") assert.deepEqual(stopped, summary.ports);
  assert.ok(!JSON.stringify(summary).includes(calls[0].ECHO_PACKAGE_SMOKE_DRAFT));
  assert.ok(!JSON.stringify(summary).includes("do-not-log"));
});

function installerFixture(t, previousVersion = "2.2.12") {
  const root = testRoot(t);
  const installer = path.join(root, "new setup.exe");
  const previousInstaller = path.join(root, "old setup.exe");
  fs.writeFileSync(installer, "new");
  fs.writeFileSync(previousInstaller, "old");
  return { root, app: "os", installer, previousInstaller, version: "2.3.4", previousVersion };
}

const enough = { freeRamMiB: 2048, freeCommitMiB: 3072 };
const noWait = memoryPolicy({ "memory-wait-ms": "0" });

test("memory checks are opt-in with bounded integer limits and no silent fallback", () => {
  assert.equal(memoryPolicy({}), undefined);
  assert.equal(createMemoryMonitor(undefined, assert.fail), undefined);
  assert.equal(memoryPolicy({ "memory-check": true }).waitMs, 60_000);
  assert.deepEqual(noWait, { minFreeRamMiB: 2048, minFreeCommitMiB: 3072, waitMs: 0 });
  for (const key of ["min-free-ram-mib", "min-free-commit-mib", "memory-wait-ms"]) {
    for (const invalid of ["", "-1", "1.5", "1e3", "Infinity", "2147483648"]) {
      assert.throws(() => memoryPolicy({ [key]: invalid }), /integer/);
    }
  }
  assert.throws(() => memoryPolicy({ "min-free-ram-mib": "0" }), /integer/);
  assert.throws(() => memoryPolicy({ "memory-wait-ms": "300001" }), /integer/);
});

test("low commit and low RAM independently block the first installer before execution", async (t) => {
  for (const sample of [{ ...enough, freeCommitMiB: 3071 }, { ...enough, freeRamMiB: 2047 }]) {
    const memory = createMemoryMonitor(noWait, () => sample);
    await assert.rejects(verifyInstallers({ ...installerFixture(t), memory }, assert.fail, assert.fail),
      /before-install: insufficient-memory/);
    assert.deepEqual(memory.report.samples.map(({ build, status }) => [build, status]), [["previous", "low"]]);
  }
});

test("memory gates wait only for the budget and record both pressure and recovery", async () => {
  let ms = 0;
  const clock = { now: () => ms, wait: async (amount) => { ms += amount; } };
  const low = { ...enough, freeCommitMiB: 10 };
  const policy = memoryPolicy({ "memory-wait-ms": "2500" });
  const memory = createMemoryMonitor(policy, () => ms < 2000 ? low : enough, clock);
  await memory.checkpoint("before-launch", { step: 1 });
  assert.deepEqual(memory.report.samples.map(({ status }) => status), ["low", "ok"]);
  assert.equal(ms, 2000);
  const exhausted = createMemoryMonitor(policy, () => low, clock);
  await assert.rejects(exhausted.checkpoint("before-launch", { step: 2 }), /insufficient-memory/);
  assert.equal(ms, 4500);
  assert.equal(exhausted.report.samples.at(-1).elapsedMs, 2500);
});

test("unavailable, malformed or unsafe memory counters fail closed without exposing diagnostic text", async () => {
  for (const read of [
    () => { throw new Error("private diagnostics"); }, () => ({}),
    () => ({ ...enough, freeRamMiB: -1 }), () => ({ ...enough, freeCommitMiB: Infinity }),
  ]) {
    const memory = createMemoryMonitor(noWait, read);
    await assert.rejects(memory.checkpoint("before-launch", { step: 1 }), /memory-probe-failed/);
    assert.equal(memory.report.samples[0].status, "unavailable");
    assert.ok(!JSON.stringify(memory.report).includes("private"));
  }
});

test("exit pressure cannot pass a valid receipt and the next app is never started", async (t) => {
  const [root, install] = fixture(t);
  const rendererOrigin = await freeRendererOrigin();
  let stopped = 0;
  const memory = createMemoryMonitor(noWait, () => stopped ? { ...enough, freeCommitMiB: 0 } : enough);
  await assert.rejects(runTrials(root, install, "os", "2.3.4",
    (_, args, cwd, env, mode) => receipt(mode, env.ECHO_PACKAGE_SMOKE_PORT, { rendererOrigin }),
    () => { stopped++; }, undefined, memory), /after-exit: insufficient-memory/);
  assert.equal(stopped, 1);
  assert.deepEqual(memory.report.samples.map(({ phase }) => phase), ["before-launch", "after-exit"]);
});

test("launch evidence is captured before shutdown and a broken probe never masks either failure", async (t) => {
  const [root, install] = fixture(t);
  let count = 0;
  const memory = createMemoryMonitor(noWait, () => {
    if (!count++) return enough;
    throw new Error("private probe");
  });
  await assert.rejects(runTrials(root, install, "os", "2.3.4",
    () => { throw new Error("private launch"); },
    () => {
      assert.equal(memory.report.samples.at(-1).phase, "launch-failed");
      throw new Error("private shutdown");
    }, undefined, memory), /private launch, create shutdown failed \(private shutdown\)/);
  assert.deepEqual(memory.report.samples.map(({ phase }) => phase),
    ["before-launch", "launch-failed", "shutdown-failed"]);
  assert.equal(memory.report.failure, "launch-failed");
  assert.ok(!JSON.stringify(memory.report).includes("private"));
});

test("native memory pages round down independently and zero commit blocks launches", async () => {
  const read = (raw) => readWindowsMemory(".", { SystemRoot: "system" }, (_file, _args, _cwd, _env, _stage, timeout) => {
    assert.equal(timeout, 10_000);
    return raw;
  });
  assert.deepEqual(read("4096 8192 1023 8192 7680\r\n"), {
    freeRamMiB: 3, freeCommitMiB: 2,
  });
  const memory = createMemoryMonitor(noWait, () => read("4096 1048576 1048576 2097152 2097152"));
  await assert.rejects(memory.checkpoint("before-launch", {}), /insufficient-memory/);
  assert.equal(memory.report.samples[0].freeCommitMiB, 0);
});

test("the native probe rejects incomplete, inconsistent and overflowing page samples", async () => {
  for (const raw of [
    "", "private message", "4096 1 1 2", "4096 1 1 2 1 9", "4096 1 1 2 1\nprivate",
    "0 1 1 2 1", "4097 1 1 2 1", "4096 0 0 2 1", "4096 1 2 2 1",
    "4096 1 1 2 0", "4096 1 1 2 3", "4096 9007199254740991 1 2 1",
    "4096 1 1 9007199254740991 1",
  ]) {
    const memory = createMemoryMonitor(noWait, () =>
      readWindowsMemory(".", { SystemRoot: "system" }, () => raw));
    await assert.rejects(memory.checkpoint("before-install", {}), /memory-probe-failed/);
    assert.deepEqual(memory.report.samples.map((sample) => sample.status), ["unavailable"]);
    assert.ok(!JSON.stringify(memory.report).includes("private"));
  }
});

test("isolated Windows profiles can sample real memory without a warmed performance provider", {
  skip: process.platform !== "win32" || process.arch !== "x64",
}, (t) => {
  const root = testRoot(t);
  for (const name of ["first", "second"]) {
    const env = isolatedEnvironment(root, path.join(root, name));
    fs.mkdirSync(env.USERPROFILE);
    const sample = readWindowsMemory(root, env);
    assert.ok(Number.isSafeInteger(sample.freeRamMiB) && sample.freeRamMiB >= 0);
    assert.ok(sample.freeRamMiB <= Math.floor(os.totalmem() / 1048576));
    assert.ok(Number.isSafeInteger(sample.freeCommitMiB) && sample.freeCommitMiB >= 0);
  }
});

test("memory CLI uses real Windows counters and rejects impossible headroom before launching a stub", {
  skip: process.platform !== "win32" || process.arch !== "x64",
}, (t) => {
  const { installer, root } = installerFixture(t);
  const file = fileURLToPath(new URL("../../scripts/verify-installed-desktop.mjs", import.meta.url));
  const out = path.join(root, "must-not-exist.json");
  const env = isolatedEnvironment(root, path.join(root, "cli-profile"));
  fs.mkdirSync(env.USERPROFILE);
  const result = spawnSync(process.execPath, [file, "--installer", installer, "--app", "os",
    "--min-free-commit-mib", "2147483647", "--memory-wait-ms", "0", "--out", out],
  { env, cwd: root, encoding: "utf8", windowsHide: true, timeout: 45_000 });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  const report = JSON.parse(result.stderr);
  assert.equal(report.ok, false);
  assert.equal(report.memory.failure, "insufficient-memory");
  assert.equal(report.memory.samples.length, 1);
  assert.equal(report.memory.samples[0].phase, "before-install");
  assert.ok(report.memory.samples[0].freeCommitMiB >= 0);
  assert.ok(report.memory.samples[0].freeRamMiB >= 0);
  assert.ok(!result.stderr.includes(path.basename(root)));
  assert.equal(fs.existsSync(out), false);
});

test("installer comparison rejects incomplete pairs, newer versions and duplicate bytes before execution", async (t) => {
  const opts = installerFixture(t);
  const verify = (changed) => verifyInstallers({ ...opts, ...changed }, assert.fail, assert.fail);
  await assert.rejects(verify({ previousVersion: undefined }), /together/);
  await assert.rejects(verify({ previousInstaller: undefined }), /together/);
  await assert.rejects(verify({ previousVersion: "2.2" }), /X.Y.Z/);
  await assert.rejects(verify({ previousVersion: "2.10.0" }), /newer/);
  await assert.rejects(verify({ previousInstaller: opts.installer }), /hashes must differ/);
  fs.copyFileSync(opts.installer, opts.previousInstaller);
  await assert.rejects(verify({}), /hashes must differ/);
  assert.equal(fs.existsSync(path.join(opts.root, "setup")), false);
});

for (const [previousVersion, comparison] of [["2.2.12", "upgrade-rollback"], ["2.3.4", "build-only"]]) {
  test(`${comparison} exercises two isolated installations in order and proves each backend and SDK`, async (t) => {
    const options = installerFixture(t, previousVersion);
    const { root, previousInstaller, installer, version } = options;
    const installs = new Map();
    const starts = [];
    const stopped = [];
    const rendererOrigin = await freeRendererOrigin();
    const execute = (file, args, cwd, env, mode) => {
      if (file === installer || file === previousInstaller) {
        const previous = file === previousInstaller;
        const build = previous ? "previous" : "current";
        assert.equal(cwd, root);
        assert.equal(env.TEMP, root);
        assert.ok(args.includes("/ECHOISOLATED=1"));
        assert.ok(args.includes("/NOCLOSEAPPLICATIONS"));
        const install = args.find((arg) => arg.startsWith("/DIR=")).slice(5);
        assert.equal(path.dirname(install), root);
        assert.match(path.basename(install), /^Echo-Install-[a-f0-9-]{36}$/);
        assert.equal(fs.existsSync(install), false);
        const ver = previous ? previousVersion : version;
        installs.set(install, { build, ver });
        mockInstalled(install, ver, build, previous ? {
          sdkSourceSha256: hash("original SDK"), sdkPatches: ["ipc-reply-on-close"],
        } : {});
        return;
      }
      const { build, ver } = installs.get(cwd);
      assert.equal(file, path.join(cwd, "runtime/node.exe"));
      assert.deepEqual(args, [path.join(cwd, "start-echo-os.mjs"), "--smoke"]);
      assert.equal(mode, env.ECHO_PACKAGE_SMOKE_MODE);
      assert.equal(stopped.length, starts.length);
      assert.equal(fs.existsSync(env.ECHO_DATA_DIR), mode === "read");
      if (mode === "create") fs.mkdirSync(env.ECHO_DATA_DIR);
      starts.push({ build, env });
      return receipt(mode, env.ECHO_PACKAGE_SMOKE_PORT, { rendererOrigin, ipcVersionRoundTrip: ver });
    };
    if (comparison === "build-only") options.memory = createMemoryMonitor(noWait, () => enough);
    const summary = await verifyInstallers(options, execute, (_, env, port) => {
      assert.equal(env, starts.at(-1).env);
      stopped.push(port);
    });
    assert.equal(installs.size, 2);
    if (options.memory) {
      assert.deepEqual(summary.memory.samples.map(({ phase }) => phase), [
        "before-install", "before-install", ...starts.flatMap(() => ["before-launch", "after-exit"]),
      ]);
      assert.deepEqual(summary.memory.samples.filter(({ phase }) => phase === "after-exit").map(({ step }) => step),
        [1, 2, 3, 4, 5]);
    } else assert.equal(summary.memory, undefined);
    assert.equal(summary.comparison, comparison);
    assert.equal(summary.version, version);
    assert.equal(summary.previousVersion, previousVersion);
    assert.equal(summary.installerSha256, hash("new"));
    assert.equal(summary.previousInstallerSha256, hash("old"));
    assert.equal(summary.backendSha256, hash("current-backend"));
    assert.equal(summary.previousBackendSha256, hash("previous-backend"));
    assert.equal(summary.sdkSha256, hash("current-sdk"));
    assert.equal(summary.previousSdkSha256, hash("previous-sdk"));
    assert.equal(summary.previousSdkSourceSha256, hash("original SDK"));
    assert.deepEqual(summary.previousSdkPatches, ["ipc-reply-on-close"]);
    const sequence = ["previous", "current", "previous", "current", "current"];
    assert.deepEqual(starts.map(({ build }) => build), sequence);
    assert.deepEqual(summary.draftChecks, ["create", "read", "read", "read", "isolated"]);
    assert.deepEqual(stopped, summary.ports);
    assert.equal(new Set(stopped).size, 5);
    assert.equal(new Set(starts.map(({ env }) => env.TEMP)).size, 5);
    assert.equal(new Set(starts.map(({ env }) => env.ECHO_PACKAGE_SMOKE_DRAFT)).size, 1);
    assert.ok(!JSON.stringify(summary).includes(starts[0].env.ECHO_PACKAGE_SMOKE_DRAFT));
    assert.ok(!JSON.stringify(summary).includes(root));
    assert.deepEqual(summary.launches, sequence.map((build, i) => ({
      step: i + 1, build, version: build === "previous" ? previousVersion : version,
      profile: i === 4 ? "second" : "first", mode: summary.draftChecks[i],
      backendPort: stopped[i], rendererPort: Number(new URL(rendererOrigin).port),
      backendSha256: hash(build + "-backend"), sdkSha256: hash(build + "-sdk"),
    })));
  });
}

test("previous app, version and SDK are independently checked before launch", async (t) => {
  for (const override of [{ app: "ai" }, { version: "2.3.4" }, { sdkSha256: hash("other") }]) {
    const opts = installerFixture(t);
    const execute = (file, args) => {
      assert.ok(args.includes("/ECHOISOLATED=1"));
      const previous = file === opts.previousInstaller;
      mockInstalled(args.at(-1).slice(5), previous ? opts.previousVersion : opts.version,
        previous ? "previous" : "current", previous ? override : {});
    };
    await assert.rejects(verifyInstallers(opts, execute, assert.fail), /previous: Installed/);
  }
});

test("a changed renderer origin on the last read fails after that build exits", async (t) => {
  const [root, install] = fixture(t);
  const previous = { install: path.join(root, "previous"), version: "2.2.0" };
  mockInstalled(previous.install, previous.version, "previous");
  const first = await freeRendererOrigin();
  let changed;
  do { changed = await freeRendererOrigin(); } while (changed === first);
  let stopped = 0;
  const launch = (_, args, cwd, env, mode) => receipt(mode, env.ECHO_PACKAGE_SMOKE_PORT, {
    ipcVersionRoundTrip: cwd === previous.install ? previous.version : "2.3.4",
    rendererOrigin: stopped === 3 ? changed : first,
  });
  await assert.rejects(runTrials(root, install, "os", "2.3.4", launch, () => { stopped++; }, previous),
    /Step 4 .*changed its renderer origin/);
  assert.equal(stopped, 4);
});

test("cleanup refuses foreign paths and removes isolated read-only setup folders", async (t) => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "echo-test-parent-")));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const env = isolatedEnvironment(root, path.join(root, "setup"));
  const menu = path.join(env.APPDATA, "Microsoft/Windows/Start Menu/Programs");
  fs.mkdirSync(menu, { recursive: true });
  fs.writeFileSync(path.join(menu, "desktop.ini"), "test");
  if (process.platform === "win32") fs.chmodSync(menu, 0o555);
  await assert.rejects(cleanupTestRoot(parent, env.USERPROFILE, env), /Unsafe/);
  await assert.rejects(cleanupTestRoot(path.dirname(parent), root, env), /Unsafe/);
  assert.equal(fs.existsSync(menu), true);
  await cleanupTestRoot(parent, root, env);
  assert.equal(fs.existsSync(root), false);
});

test("invalid app version fails before startup and a bad receipt still checks exit", async (t) => {
  const [root, install] = fixture(t);
  await assert.rejects(runTrials(root, install, "os", "9.8.7", assert.fail), /mismatch/);
  let checked = false;
  await assert.rejects(runTrials(root, install, "os", "2.3.4",
    () => "no report", () => { checked = true; }), /single renderer receipt/);
  assert.equal(checked, true);
});

test("the report preserves the startup failure alongside shutdown problems", async (t) => {
  const [root, install] = fixture(t);
  await assert.rejects(runTrials(root, install, "os", "2.3.4",
    () => { throw new Error("UI sign-in timed out"); },
    () => { throw new Error("PyInstaller _MEI residue"); }),
  /UI sign-in timed out, create shutdown failed \(PyInstaller _MEI residue\)/);
});

test("cleanup protects files held by a system input method outside the Echo profile", async (t) => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "echo-test-parent-")));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const env = isolatedEnvironment(root, path.join(root, "first"));
  const external = path.join(env.USERPROFILE, "AppData/LocalLow/External");
  fs.mkdirSync(external, { recursive: true });
  fs.writeFileSync(path.join(external, "input.log"), "fixture");
  fs.mkdirSync(env.ECHO_DATA_DIR, { recursive: true });
  assert.equal(await cleanupTestRoot(parent, root, env), true);
  assert.equal(fs.existsSync(env.ECHO_DATA_DIR), false);
  assert.equal(fs.existsSync(path.join(external, "input.log")), true);
});

test("wrong bridge, owner, draft mode, version or duplicate report cannot pass", () => {
  for (const invalid of [
    { ownerReady: false }, { draftCheck: "isolated" }, { ipcVersionRoundTrip: "unknown" },
    { uiSessionVerified: false },
    { ipcBackendBaseURL: "http://127.0.0.1:9999" }, { managedBackend: false }, { rootMounted: false },
    { rendererOrigin: "http://127.0.0.1:1234" }, { rendererOrigin: "https://example.com" },
  ]) {
    assert.throws(() => checkReceipt(receipt("read", 1234, invalid), "read", "2.3.4", 1234), /invalid/);
  }
  assert.throws(() => checkReceipt(receipt("read", 1234).repeat(2), "read", "2.3.4", 1234), /single/);
});

test("an occupied loopback port or remaining PyInstaller directory prevents success", async (t) => {
  const [root] = fixture(t);
  const env = { TEMP: root };
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  try {
    await assert.rejects(verifyShutdown(root, env, port, 0), /still occupied/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  fs.mkdirSync(path.join(root, "_MEI12345"));
  await assert.rejects(verifyShutdown(root, env, port, 0), /_MEI residue/);
});
