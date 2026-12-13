#!/usr/bin/env node
// Run a trusted, independently hash-pinned release under a disposable Linux user.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { sha256File } from "./package-common.mjs";
import { checkReceipt } from "./verify-installed-desktop.mjs";

class VerificationError extends Error {}

function requireCheck(ok, detail) {
  if (!ok) throw new VerificationError(detail);
}

export function parseOptions(args) {
  const usage = "Expected --app ai|os --image /abs/image --sha256 HASH --version X.Y.Z --out /abs/new.json";
  let parsed;
  try {
    const options = Object.fromEntries(["app", "image", "sha256", "version", "out"].map(name => [name, { type: "string" }]));
    parsed = parseArgs({ args, options, tokens: true });
  } catch {
    throw new VerificationError(usage);
  }
  const { app, image, sha256, version, out } = parsed.values;
  requireCheck(parsed.tokens.length === 5 && ["ai", "os"].includes(app) &&
    /^[a-f0-9]{64}$/i.test(sha256) && /^\d+\.\d+\.\d+$/.test(version) &&
    [image, out].every(file => file && path.posix.isAbsolute(file) && path.posix.resolve(file) === file &&
      !/[\x00-\x1f]/.test(file)) && out.endsWith(".json") && image !== out, usage);
  return { app, image, sha256: sha256.toLowerCase(), version, out };
}

function imageIdentity(file) {
  const stat = fs.lstatSync(file, { bigint: true });
  requireCheck(stat.isFile() && stat.nlink === 1n && stat.size > 64n &&
    fs.realpathSync.native(file) === file && !(stat.mode & 0o6000n),
  "Expected a regular, unlinked AppImage without setuid or setgid bits");
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
}

export function checkImage(file, sha256) {
  const identity = imageIdentity(file);
  fs.accessSync(file, fs.constants.X_OK | fs.constants.R_OK);
  const header = Buffer.alloc(20);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, header);
  } finally {
    fs.closeSync(fd);
  }
  requireCheck(header.subarray(0, 6).toString("hex") === "7f454c460201" &&
    header.subarray(8, 11).toString("hex") === "414902" && header.readUInt16LE(18) === 62,
    "Expected a Linux x64 type 2 AppImage");
  requireCheck(sha256File(file) === sha256, "AppImage SHA-256 mismatch");
  const unchanged = () => requireCheck(identity === imageIdentity(file), "AppImage changed during verification");
  unchanged();
  return unchanged;
}

export function linuxEnvironment(temp, home, source = process.env) {
  const { DISPLAY, XDG_RUNTIME_DIR } = source;
  requireCheck(/^:\d+(\.\d+)?$/.test(DISPLAY), "Set a local X11 DISPLAY, e.g. :0");
  requireCheck(!XDG_RUNTIME_DIR || path.posix.isAbsolute(XDG_RUNTIME_DIR), "Expected absolute XDG_RUNTIME_DIR");
  return {
    PATH: "/usr/bin:/bin", LANG: "C.UTF-8", DISPLAY, LIBGL_ALWAYS_SOFTWARE: "1",
    HOME: home, TMP: temp, TEMP: temp, TMPDIR: temp,
    XDG_RUNTIME_DIR: XDG_RUNTIME_DIR || path.join(temp, "run"),
    XDG_DATA_HOME: path.join(home, ".local/share"), XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_CONFIG_HOME: path.join(home, ".config"), XDG_STATE_HOME: path.join(home, ".local/state"),
    CODEX_HOME: path.join(home, ".codex"), ECHO_DATA_DIR: path.join(home, "echo"),
    NO_PROXY: "127.0.0.1,localhost,::1",
    HTTP_PROXY: "http://127.0.0.1:1", HTTPS_PROXY: "http://127.0.0.1:1",
    HF_HUB_OFFLINE: "1", DO_NOT_TRACK: "1",
  };
}

export function checkDoctor(stdout, app, version) {
  const expected = { ok: true, app, version, platform: "linux", arch: "x64", local: true };
  const reports = stdout.split(/\r?\n/).flatMap(line => {
    try {
      const value = JSON.parse(line);
      return value && Object.hasOwn(value, "ok") ? [value] : [];
    } catch {
      return [];
    }
  });
  requireCheck(reports.length === 1 && Object.entries(expected).every(([k, v]) => reports[0][k] === v),
    "Invalid or ambiguous doctor receipt");
  return expected;
}

function probePort(port = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
      const selected = server.address().port;
      server.close(error => error ? reject(error) : resolve(selected));
    });
  });
}

export function diagnose(stderr) {
  for (const [pattern, hint] of [
    [/no usable sandbox|setuid sandbox|failed to move to new namespace|running as root|zygote_host_impl/i, "Linux sandbox unavailable"],
    [/error while loading shared libraries|cannot open shared object file/i, "missing shared library"],
    [/GLIBC(?:XX)?_[\d.]+.*not found/i, "incompatible shared library version"],
    [/missing x server|cannot open display|failed to open display|unable to open X display/i, "X11 display unavailable"],
    [/no space left on device/i, "insufficient temporary storage"],
    [/out of memory|cannot allocate memory/i, "insufficient memory"],
    [/permission denied/i, "permission denied"],
    [/echo backend exited before readiness/i, "backend exited before readiness"],
    [/echo_shell runtime is not connected|timed out waiting for did-finish-load/i, "renderer startup failed"],
    [/timed out waiting for renderer window\.echo smoke report/i, "renderer receipt timeout"],
    [/UI sign-in timed out|UI owner check failed|desktop disappeared after sign-in/i, "owner sign-in failed"],
    [/draft contents changed|task not persisted exactly once|(?:read|create) (?:draft|tasks?) failed/i, "draft persistence failed"],
    [/expected a clean profile|expected an empty task list in another profile/i, "profile isolation failed"],
    [/timed out|timeout/i, "startup timeout"],
  ]) if (pattern.test(stderr)) return hint;
  return "no recognized startup diagnostic";
}

// A detached process gets its own session and group. Signal 0 only checks
// existence. Never target other groups or look up processes by executable name.
function groupActive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function launchImage(image, args, cwd, env) {
  const child = spawn(image, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const limit = 4 * 1024 * 1024;
  const logs = { stdout: "", stderr: "" };
  let overflow = false;
  for (const key of Object.keys(logs)) {
    child[key].setEncoding("utf8").on("data", chunk => {
      if (logs[key].length + chunk.length > limit) overflow = true;
      else logs[key] += chunk;
    });
  }
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* status checked below */ }
    }
    child.stdout.destroy();
    child.stderr.destroy();
  }, 240_000);
  let status;
  try {
    status = await new Promise((resolve, reject) => {
      child.once("error", () => reject(new VerificationError("Unable to start AppImage")));
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
  } finally {
    clearTimeout(timeout);
  }
  for (let i = 0; i < 100 && groupActive(child.pid); i++) await delay(100);
  const hint = diagnose(logs.stderr);
  requireCheck(!groupActive(child.pid), "AppImage process group still present (" + hint + ")");
  requireCheck(!timedOut, "AppImage timed out");
  requireCheck(!overflow, "AppImage output exceeded limit");
  requireCheck(status.code === 0, "AppImage exited with " + (status.signal || status.code) + " (" + hint + ")");
  return logs.stdout;
}

function pinDirectory(folder) {
  const before = fs.lstatSync(folder, { bigint: true });
  return () => {
    const after = fs.lstatSync(folder, { bigint: true });
    requireCheck(before.isDirectory() && after.isDirectory() && fs.realpathSync.native(folder) === folder &&
      before.dev === after.dev && before.ino === after.ino, "Private test directory changed");
  };
}

export async function runLinuxTrials({ app, version, image, root, unchanged, source = process.env,
  launch = launchImage, probe = probePort }) {
  const draft = "t" + randomBytes(11).toString("hex").slice(0, 21);
  const launches = [];
  const checkRoot = pinDirectory(root);
  let doctor;
  for (const mode of ["doctor", "create", "read", "isolated"]) {
    const profile = ["create", "read"].includes(mode) ? "first" : mode;
    const home = path.join(root, profile);
    const temp = path.join(root, "tmp-" + mode);
    const env = linuxEnvironment(temp, home, source);
    fs.mkdirSync(temp, { mode: 0o700 });
    const checkTemp = pinDirectory(temp);
    if (mode !== "read") fs.mkdirSync(home, { mode: 0o700 });
    if (!source.XDG_RUNTIME_DIR) fs.mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
    const smoke = mode !== "doctor";
    let port;
    if (smoke) {
      for (let i = 0; i < 32; i++) {
        const candidate = await probe();
        if (launches.every(item => ![item.backendPort, item.rendererPort].includes(candidate))) {
          port = candidate;
          break;
        }
      }
      requireCheck(port, "Could not allocate a distinct backend port");
      Object.assign(env, { ECHO_PACKAGE_SMOKE_DRAFT: draft, ECHO_PACKAGE_SMOKE_MODE: mode,
        ECHO_PACKAGE_SMOKE_PORT: String(port) });
    }
    unchanged();
    let rendererPort;
    try {
      const stdout = await launch(image, ["--appimage-extract-and-run", smoke ? "--smoke" : "--doctor"], temp, env);
      if (smoke) {
        try {
          rendererPort = checkReceipt(stdout, mode, version, port);
        } catch {
          throw new VerificationError("Invalid renderer or managed backend receipt");
        }
      } else doctor = checkDoctor(stdout, app, version);
    } catch (error) {
      throw new VerificationError(mode + " failed: " + (error instanceof VerificationError ? error.message : "launch error"));
    } finally {
      for (const used of [port, rendererPort].filter(Boolean)) {
        try {
          await probe(used);
        } catch {
          throw new VerificationError(mode + " failed: " + (used === port ? "backend" : "renderer") + " port still occupied");
        }
      }
    }
    unchanged();
    // The runtime can retain a full extracted image in TMPDIR. Drop it before
    // the next launch, keeping only the home needed for the restart check.
    checkRoot();
    checkTemp();
    fs.rmSync(temp, { recursive: true, maxRetries: 2 });
    if (smoke) {
      requireCheck(mode !== "read" || rendererPort === launches[0].rendererPort, "Renderer origin changed on restart");
      launches.push({ mode, profile, backendPort: port, rendererPort, receiptVerified: true, portsReleased: true });
    }
  }
  return { doctor, launches, sameOriginOnRestart: true, processGroupsExited: true };
}

export function checkOutput(out) {
  const parent = path.dirname(out);
  requireCheck(fs.realpathSync.native(parent) === parent && fs.statSync(parent).isDirectory() &&
    !fs.lstatSync(out, { throwIfNoEntry: false }), "Expected a new report in an existing physical directory");
}

export async function verifyAppImage(options) {
  requireCheck(process.platform === "linux" && process.arch === "x64" && process.getuid() !== 0 && process.geteuid() !== 0,
    "Run as a non-root Linux x64 user");
  const { out, app, version, sha256, image } = options;
  checkOutput(out);
  const unchanged = checkImage(image, sha256);
  const base = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(base, "echo-ai-"));
  const checkRoot = pinDirectory(root);
  let trials;
  try {
    trials = await runLinuxTrials({ ...options, root, unchanged });
  } finally {
    checkRoot();
    fs.rmSync(root, { recursive: true, maxRetries: 2 });
  }
  const report = { ok: true, app, version, sha256, platform: "linux", arch: "x64", ...trials, temporaryProfileRemoved: true };
  checkOutput(out);
  fs.writeFileSync(out, JSON.stringify(report) + "\n", { flag: "wx", mode: 0o600 });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await verifyAppImage(parseOptions(process.argv.slice(2)))));
  } catch (error) {
    console.error(error instanceof VerificationError ? error.message : "AppImage verification failed (filesystem or host error)");
    process.exitCode = 1;
  }
}
