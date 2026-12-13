import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkDoctor, checkImage, checkOutput, diagnose, linuxEnvironment, parseOptions, runLinuxTrials, verifyAppImage,
} from "../../scripts/verify-linux-appimage.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const app = "ai";
const version = "0.2.0";
const image = "/release/Echo AI.AppImage";
const sha256 = hash("image");
const out = "/results/ai.json";
const args = ["--app", app, "--version", version, "--image", image, "--sha256", sha256, "--out", out];
const doctor = { ok: true, app, version, platform: "linux", arch: "x64", local: true };
const source = { DISPLAY: ":0", XDG_RUNTIME_DIR: "/mnt/wslg/runtime-dir", HOME: "/host",
  NODE_OPTIONS: "--require private", LD_PRELOAD: "private", ECHO_BACKEND_URL: "private",
  ECHO_PACKAGE_SMOKE_MODE: "private", ECHO_DATA_DIR: "private", OPENAI_API_KEY: "private",
  ELECTRON_DISABLE_SANDBOX: "1", CHROME_FLAGS: "--no-sandbox", DBUS_SESSION_BUS_ADDRESS: "private" };

function workspace(t) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "echo-image-"));
  const identity = fs.lstatSync(root, { bigint: true });
  t.after(() => {
    const stat = fs.lstatSync(root, { bigint: true });
    assert.ok(stat.isDirectory() && stat.ino === identity.ino && stat.dev === identity.dev &&
      path.dirname(root) === parent && fs.realpathSync.native(root) === root);
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  });
  return root;
}

function receipt(env) {
  const url = "http://127.0.0.1:" + env.ECHO_PACKAGE_SMOKE_PORT;
  return {
    ok: true, managedBackend: true, backendReady: true, ownerReady: true, uiSessionVerified: true,
    draftCheck: env.ECHO_PACKAGE_SMOKE_MODE, ipcVersionRoundTrip: version, backendBaseURL: url,
    ipcBackendBaseURL: url, hasEchoIPC: true, hasWindowEcho: true, rootMounted: true,
    isEchoShell: true, isElectron: false, rendererOrigin: "http://127.0.0.1:47777",
  };
}

function harness(t) {
  const calls = [];
  const released = [];
  let next = 32220;
  const options = {
    app, version, image, root: workspace(t), source, unchanged() {},
    launch(file, argv, cwd, env) {
      assert.ok(fs.statSync(cwd).isDirectory());
      for (const previous of calls) assert.equal(fs.existsSync(previous.cwd), false);
      fs.writeFileSync(path.join(cwd, "payload"), "temporary extraction");
      calls.push({ file, argv, cwd, env });
      return "private payload\n" + JSON.stringify(env.ECHO_PACKAGE_SMOKE_MODE ? receipt(env) : doctor);
    },
    probe(port) {
      if (!port) return ++next;
      released.push(port);
      return port;
    },
  };
  return { calls, released, options };
}

test("require explicit version, hash, app, absolute image path and new JSON path", () => {
  assert.deepEqual(parseOptions(args), { app, image, sha256, version, out });
  assert.equal(parseOptions(args.map(s => s === sha256 ? sha256.toUpperCase() : s)).sha256, sha256);
  for (const [key, value] of [[app, "web"], [image, "foo"], [image, "/parent/../foo"], [out, "x.json"],
    [out, "/tmp/not-json"], [version, "v1.2.3"], [sha256, sha256.slice(2)], [sha256, "g".repeat(64)]]) {
    assert.throws(() => parseOptions(args.map(arg => arg === key ? value : arg)), /Expected/);
  }
  for (const bad of [args.slice(2), [...args, "--image", image], [...args, "--no-sandbox"],
    [...args, "private"], [...args.slice(0, -2), "--app", "os"]]) {
    assert.throws(() => parseOptions(bad), error => !error.message.includes("private") && /Expected/.test(error.message));
  }
});

test("unsupported hosts and elevated Linux users fail before loading any image", async t => {
  if (process.platform === "linux" && process.arch === "x64" && process.getuid() && process.geteuid()) {
    t.skip("host meets the launch requirements");
    return;
  }
  await assert.rejects(verifyAppImage(parseOptions(args)), /non-root Linux x64/);
});

test("reject an existing report and a redirected parent without touching either", t => {
  const root = workspace(t);
  const directory = path.join(root, "reports");
  fs.mkdirSync(directory);
  const existing = path.join(directory, "report.json");
  checkOutput(existing);
  fs.writeFileSync(existing, "original");
  assert.throws(() => checkOutput(existing), /new report/);
  const link = path.join(root, "redirect");
  fs.symlinkSync(directory, link, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => checkOutput(path.join(link, "new.json")), /physical directory/);
  assert.deepEqual(fs.readdirSync(directory), ["report.json"]);
  assert.equal(fs.readFileSync(existing, "utf8"), "original");
});

test("pin executable bytes, x64 type-2 marker, single link and file identity", t => {
  const root = workspace(t);
  const file = path.join(root, "fixture.AppImage");
  const bytes = Buffer.alloc(128);
  Buffer.from("7f454c4602010000414902", "hex").copy(bytes);
  bytes.writeUInt16LE(62, 18);
  fs.writeFileSync(file, bytes, { mode: 0o700 });
  assert.throws(() => checkImage(root, sha256), /regular/);
  assert.throws(() => checkImage(file, sha256), /SHA-256/);
  const unchanged = checkImage(file, hash(bytes));
  unchanged();
  fs.linkSync(file, path.join(root, "alias"));
  assert.throws(unchanged, /regular/);
  assert.throws(() => checkImage(file, hash(bytes)), /regular/);
  const other = path.join(root, "other.AppImage");
  fs.writeFileSync(other, bytes, { mode: 0o700 });
  const pin = checkImage(other, hash(bytes));
  fs.appendFileSync(other, "changed");
  assert.throws(pin, /changed/);
  for (const at of [0, 4, 10, 18]) {
    const wrong = Buffer.from(bytes);
    wrong[at] = 0;
    fs.writeFileSync(other, wrong);
    assert.throws(() => checkImage(other, hash(wrong)), /type 2/);
  }
});

test("allow only local display settings and keep the Chromium sandbox enabled", () => {
  const env = linuxEnvironment("/tmp/run", "/tmp/home", source);
  assert.equal(env.DISPLAY, ":0");
  assert.equal(env.XDG_RUNTIME_DIR, source.XDG_RUNTIME_DIR);
  assert.equal(env.LIBGL_ALWAYS_SOFTWARE, "1");
  assert.equal(env.ECHO_DATA_DIR, path.join("/tmp/home", "echo"));
  assert.doesNotMatch(JSON.stringify(env), /private|--no-sandbox|DISABLE_SANDBOX|\/host|NODE_OPTIONS|LD_PRELOAD/);
  assert.equal(linuxEnvironment("/tmp/x", "/home", { DISPLAY: ":1.0" }).XDG_RUNTIME_DIR, path.join("/tmp/x", "run"));
  for (const DISPLAY of [undefined, "host:0", ":0 -ac"]) assert.throws(() => linuxEnvironment("x", "y", { DISPLAY }), /DISPLAY/);
  assert.throws(() => linuxEnvironment("x", "y", { DISPLAY: ":0", XDG_RUNTIME_DIR: "x" }), /XDG_RUNTIME_DIR/);
});

test("a single matching local doctor receipt is mandatory", () => {
  const json = JSON.stringify(doctor);
  assert.deepEqual(checkDoctor("log\n" + json, app, version), doctor);
  for (const patch of [{ ok: false }, { local: false }, { app: "os" }, { platform: "win32" },
    { arch: "arm64" }, { version: "0.1.0" }]) {
    assert.throws(() => checkDoctor(JSON.stringify({ ...doctor, ...patch }), app, version), /doctor/);
  }
  for (const text of ["", "not json", json + "\n" + json]) assert.throws(() => checkDoctor(text, app, version), /doctor/);
});

test("the original image runs four times, reusing only the create/read profile", async t => {
  const { calls, released, options } = harness(t);
  const report = await runLinuxTrials(options);
  assert.deepEqual(calls.map(c => c.env.ECHO_PACKAGE_SMOKE_MODE), [undefined, "create", "read", "isolated"]);
  assert.equal(new Set(calls.map(c => c.cwd)).size, 4);
  for (const { file, argv, cwd, env } of calls) {
    assert.equal(file, image);
    assert.deepEqual(argv, ["--appimage-extract-and-run", env.ECHO_PACKAGE_SMOKE_MODE ? "--smoke" : "--doctor"]);
    assert.equal(env.TMPDIR, cwd);
    assert.equal(path.dirname(cwd), options.root);
    assert.equal(fs.existsSync(cwd), false);
    assert.equal(path.dirname(env.HOME), options.root);
    assert.ok(fs.statSync(env.HOME).isDirectory());
  }
  const homes = calls.map(c => c.env.HOME);
  assert.equal(new Set(homes).size, 3);
  assert.equal(homes[1], homes[2]);
  const drafts = calls.slice(1).map(c => c.env.ECHO_PACKAGE_SMOKE_DRAFT);
  assert.equal(new Set(drafts).size, 1);
  assert.match(drafts[0], /^t[a-z0-9]{21}$/);
  assert.deepEqual(released, [32221, 47777, 32222, 47777, 32223, 47777]);
  assert.equal(report.sameOriginOnRestart, true);
  assert.equal(report.launches.length, 3);
  for (const sensitive of ["private", drafts[0], image, options.root, "HOME"]) {
    assert.equal(JSON.stringify(report).includes(sensitive), false);
  }
});

test("invalid renderer, session, backend, IPC and ambiguous receipts stop the trial", async t => {
  for (const patch of [{ ownerReady: false }, { uiSessionVerified: false }, { managedBackend: false },
    { ipcVersionRoundTrip: "0.3.0" }, { ipcBackendBaseURL: "https://private" }, { draftCheck: "read" }, null]) {
    const { options, released } = harness(t);
    options.launch = (file, argv, cwd, env) => {
      if (!env.ECHO_PACKAGE_SMOKE_MODE) return JSON.stringify(doctor);
      const json = JSON.stringify({ ...receipt(env), ...patch });
      return patch ? json : json + "\n" + json;
    };
    await assert.rejects(runLinuxTrials(options), /create failed: Invalid renderer/);
    assert.deepEqual(released, [32221]);
  }
});

test("a different renderer origin on restart fails after port checks", async t => {
  const { options, released } = harness(t);
  const original = options.launch;
  options.launch = (...params) => {
    const text = original(...params);
    return params[3].ECHO_PACKAGE_SMOKE_MODE === "read" ? text.replace("47777", "47778") : text;
  };
  await assert.rejects(runLinuxTrials(options), /origin changed/);
  assert.deepEqual(released, [32221, 47777, 32222, 47778]);
});

test("either occupied port blocks a second launch", async t => {
  for (const busy of [32221, 47777]) {
    const { options, calls } = harness(t);
    const probe = options.probe;
    options.probe = port => {
      if (port === busy) throw new Error("private");
      return probe(port);
    };
    await assert.rejects(runLinuxTrials(options), /create failed: (backend|renderer) port still occupied/);
    assert.equal(calls.length, 2);
  }
});

test("port exhaustion stops after bounded retries without repeating a backend port", async t => {
  const { options, calls } = harness(t);
  options.probe = port => port || 32221;
  await assert.rejects(runLinuxTrials(options), /distinct backend port/);
  assert.equal(calls.length, 2);
});

test("a substituted extraction directory is never cleared between launches", async t => {
  const { options } = harness(t);
  const scratch = path.join(options.root, "tmp-doctor");
  options.launch = () => {
    fs.renameSync(scratch, scratch + "-original");
    fs.mkdirSync(scratch);
    fs.writeFileSync(path.join(scratch, "marker"), "keep");
    return JSON.stringify(doctor);
  };
  await assert.rejects(runLinuxTrials(options), /Private test directory changed/);
  assert.equal(fs.readFileSync(path.join(scratch, "marker"), "utf8"), "keep");
});

test("a changed executable blocks the next trial", async t => {
  const { options, calls } = harness(t);
  options.unchanged = () => { if (calls.length === 1) throw new Error("changed"); };
  await assert.rejects(runLinuxTrials(options), /changed/);
  assert.equal(calls.length, 1);
});

test("diagnostic classes never echo child output, profile paths or secrets", async t => {
  for (const [text, expected] of [
    ["no usable sandbox", "Linux sandbox unavailable"], ["missing X server", "X11 display unavailable"],
    ["error while loading shared libraries", "missing shared library"], ["GLIBC_2.38 not found", "incompatible shared library version"],
    ["no space left on device", "insufficient temporary storage"], ["unexpected error", "no recognized startup diagnostic"],
    ["Draft contents changed", "draft persistence failed"], ["Expected a clean profile", "profile isolation failed"],
    ["UI sign-in timed out", "owner sign-in failed"], ["Echo backend exited before readiness", "backend exited before readiness"],
  ]) assert.equal(diagnose(text + " private"), expected);
  const { options } = harness(t);
  options.launch = () => { throw new Error("private"); };
  await assert.rejects(runLinuxTrials(options), /^Error: doctor failed: launch error$/);
});
