#!/usr/bin/env node
// Opt-in Windows qualification of a trusted Echo installer. Everything lives
// in a private profile. No development login or external gateway is used.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { desktopApp, sha256File } from "./package-common.mjs";
import {
  cleanupTestRoot, createMemoryMonitor, inspectBuild, isolatedEnvironment,
  memoryPolicy, readWindowsMemory, run, verifyShutdown,
} from "./verify-installed-desktop.mjs";
import { readWindowsManifest, verifyWindowsRenderer } from "./windows-renderer-root.mjs";
import { checkDesktopHandoff } from "./desktop-handoff-check.mjs";

const load = createRequire(import.meta.url);
const host = "127.0.0.1";
class CheckError extends Error {}
function check(ok, label) {
  if (!ok) throw new CheckError(label);
}

function probe(port = 0) {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen({ host, port, exclusive: true }, () => {
      const actual = s.address().port;
      s.close(error => error ? reject(error) : resolve(actual));
    });
  });
}

// Only allow application API paths on the instance we launched. Do not
// follow redirects or return server text as a verification error.
export function bindSession(base, session, state, fetchLocal = fetch) {
  check(/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(base) && Number(base.split(":").at(-1)) <= 65535,
    "Invalid gateway origin");
  check(session?.ok === true && session.user?.actor_id === "local:owner" &&
    typeof session.access_token === "string" && session.access_token.length > 0, "Owner login failed");
  const auth = "Bearer " + session.access_token;
  return async (method, endpoint, expected = 200, body) => {
    check(["GET", "POST", "DELETE"].includes(method) && typeof endpoint === "string" &&
      /^\/api\/(?:threads|comparison-handoffs)(?:\/[a-zA-Z0-9_-]+)*$/.test(endpoint), "Unexpected API route");
    check(state.running(), "Managed backend unavailable");
    const headers = { Authorization: auth };
    if (body !== undefined && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const number = ++state.requests;
    const response = await fetchLocal(base + endpoint, {
      method, headers, body, redirect: "error", signal: AbortSignal.timeout(30000),
    });
    if (response.status !== expected || expected !== 200) {
      await response.body?.cancel();
      check(response.status === expected, "Request " + number + " expected " + expected + ", got " + response.status);
      return null;
    }
    return response.json();
  };
}

export async function verifyActiveAssets(assets, dist, stale) {
  const file = fs.readdirSync(path.join(dist, "assets")).find(name => /^[a-zA-Z0-9_.-]+\.js$/.test(name));
  check(file && /^http:\/\/127\.0\.0\.1:\d+$/.test(assets.origin), "Missing active renderer assets");
  const request = name => fetch(assets.origin + "/assets/" + name, {
    redirect: "error", signal: AbortSignal.timeout(10000),
  });
  const found = await request(file);
  check(found.status === 200 && createHash("sha256").update(Buffer.from(await found.arrayBuffer())).digest("hex") ===
    sha256File(path.join(dist, "assets", file)), "Active script not served intact");
  const other = await request(stale);
  await other.body?.cancel();
  check(other.status === 404, "Legacy script visible at active origin");
}

function gatewayEnvironment(env, install, app, base) {
  const data = env.ECHO_DATA_DIR;
  const info = JSON.parse(fs.readFileSync(path.join(install, "codex/echo-codex-bundle.json"), "utf8"));
  return {
    ...env, ECHO_DESKTOP: "1", ECHO_INTERNAL_GATEWAY_BASE_URL: base,
    ECHO_RESOURCES_DIR: path.join(data, "resources"), ECHO_DATA_DIR: path.join(data, "data"),
    ECHO_ENGINES_DIR: path.join(data, "engines"), ECHO_PACKAGED_CODEX_VERSION: info.version,
    ECHO_CODEX_EXECUTABLE: path.join(install, "codex/bin/codex.exe"), ECHO_ENGINES_BUNDLED: "codex",
    ECHO_BROWSER_EXTENSION_DIR: path.join(install, "extensions/echo-browser-relay"),
    ...(app === "os" ? { ECHO_NATIVE_OS: "1", ECHO_APP_EXTENSIONS: "appliance.native_extension",
      ECHO_REQUIRED_APP_EXTENSIONS: "1" } : {}),
  };
}

async function exercise({ root, install, app, env, monitor, origin, port, build }) {
  const backend = load(path.join(install, "runtime/backend-process.cjs"));
  const base = "http://" + host + ":" + port;
  const command = path.join(install, "backend/echo-backend.exe");
  const args = ["serve", "--config", path.join(env.ECHO_DATA_DIR, "config.yaml"), "--host", host, "--port", String(port)];
  const launches = [];
  let child;
  const state = { requests: 0, running: () => !!child && child.exitCode === null && child.signalCode === null && !child.killed };
  async function start() {
    await monitor.checkpoint("before-launch", { step: launches.length + 1 });
    check(sha256File(command) === build.backendSha256, "Backend changed");
    const started = performance.now();
    child = await backend.startManagedBackend({ command, args, baseURL: base, rendererOrigin: origin });
    check(state.running(), "Expected a new managed backend");
    launches.push({ readyMs: Math.round(performance.now() - started) });
  }
  async function stop() {
    if (!child) return;
    const current = child;
    child = null;
    await backend.shutdownManagedBackend(current);
    await verifyShutdown(root, env, port);
    check(current.exitCode === 0, "Unclean backend shutdown");
    launches.at(-1).cleanShutdown = true;
  }
  const cwd = process.cwd();
  const original = process.env;
  try {
    process.chdir(env.ECHO_DATA_DIR);
    process.env = gatewayEnvironment(env, install, app, base);
    await start();
    const first = await backend.loginManagedDesktopOwner(child, base);
    const second = await backend.loginManagedDesktopOwner(child, base);
    const sender = bindSession(base, first, state);
    const receiver = bindSession(base, second, state);
    check(first.access_token !== second.access_token, "Expected independent sessions");
    const result = await checkDesktopHandoff({ app, sender, receiver, restart: async () => {
      await stop();
      await start();
    } }).catch(error => {
      // checkDesktopHandoff emits only its own fixed stage labels.
      throw new CheckError(error.message + " (after " + state.requests + " requests)");
    });
    await stop();
    check(launches.length === 2 && state.requests === 28 && result.acknowledged && result.replayVerified && result.deletionVerified &&
      /^[a-f0-9]{64}$/.test(result.reportSha256), "Incomplete handoff");
    return { launches, requests: state.requests, independentLogins: 2, reportSha256: result.reportSha256,
      acknowledged: true, replayVerified: true, deletionVerified: true };
  } finally {
    try { await stop(); } finally { process.chdir(cwd); process.env = original; }
  }
}

async function installedTrial({ app, version, installer, sha256, root, env, monitor }) {
  const install = path.join(root, "Echo-Install-" + randomUUID());
  await monitor.checkpoint("before-install", { build: "current" });
  check(fs.realpathSync.native(installer) === installer && fs.lstatSync(installer).isFile() &&
    sha256File(installer) === sha256, "Installer identity mismatch");
  run(installer, ["/ECHOISOLATED=1", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-",
    "/NOCLOSEAPPLICATIONS", "/NORESTARTAPPLICATIONS", "/DIR=" + install], root, env, "Install", 600_000);
  const build = inspectBuild(install, app, version, "current");
  check(build.rendererSha256, "Expected content-addressed Windows assets");
  const stale = "legacy-" + randomUUID() + ".js";
  const legacy = path.join(install, "app-dist");
  fs.mkdirSync(legacy);
  fs.mkdirSync(path.join(legacy, "assets"));
  const old = path.join(legacy, "assets", stale);
  fs.writeFileSync(old, "/* synthetic old script */", { flag: "wx" });
  const digest = sha256File(old);
  const doctor = JSON.parse(run(build.node, [build.entry, "--doctor"], install, env, "Profile initialization"));
  check(doctor.ok && doctor.local && doctor.app === app && doctor.version === version, "Wrong local profile");
  const dist = verifyWindowsRenderer(install, readWindowsManifest(install));
  const { startDesktopAssets } = load(path.join(install, "runtime/desktop-assets.cjs"));
  const port = await probe();
  const assets = await startDesktopAssets({ distDir: dist, userDataDir: env.ECHO_DATA_DIR, excludePort: port });
  let result;
  try {
    await verifyActiveAssets(assets, dist, stale);
    result = await exercise({ root, install, app, env, monitor, origin: assets.origin, port, build });
  } finally {
    await assets.close();
  }
  await probe(Number(new URL(assets.origin).port));
  check(sha256File(old) === digest, "Legacy file changed");
  return { ok: true, synthetic: true, scope: "two local sessions on one managed gateway", app, version,
    installerSha256: sha256, backendSha256: build.backendSha256, rendererSha256: build.rendererSha256,
    legacyAssetHttpStatus: 404, legacyFilePreserved: true, portsReleased: true, ...result };
}

export function parseHandoffOptions(args) {
  const options = Object.fromEntries(["app", "installer", "sha256", "out"].map(k => [k, { type: "string" }]));
  const { values, tokens } = parseArgs({ args, options, tokens: true });
  const { app, installer, sha256, out } = values;
  check(tokens.length === 4 && ["ai", "os"].includes(app) && /^[a-f0-9]{64}$/i.test(sha256) &&
    [installer, out].every(f => f && /^[a-z]:\\/i.test(f) && path.win32.normalize(f) === f &&
      !/[\x00-\x1f:*?"<>|]/.test(f.slice(2))) && /\.exe$/i.test(installer) && /\.json$/i.test(out),
    "Supply --app ai|os --installer absolute.exe --sha256 HASH --out new.json");
  return { app, installer, sha256: sha256.toLowerCase(), out };
}

async function main() {
  check(process.platform === "win32" && process.arch === "x64", "Requires Windows x64");
  const options = parseHandoffOptions(process.argv.slice(2));
  const { out, app } = options;
  const { version } = desktopApp(app);
  check(!fs.lstatSync(out, { throwIfNoEntry: false }) &&
    fs.realpathSync.native(path.dirname(out)) === path.dirname(out), "Choose a new local report file");
  const parent = fs.realpathSync.native(os.tmpdir());
  check(/^[a-z]:\\/i.test(parent), "Use a local temporary directory");
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const profile = path.join(root, "setup");
  const env = isolatedEnvironment(root, profile);
  const monitor = createMemoryMonitor(memoryPolicy({ "memory-check": true, "min-free-commit-mib": "3584",
    "memory-wait-ms": "300000" }), () => readWindowsMemory(root, env));
  let report;
  try {
    for (const dir of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(dir, { recursive: true });
    report = await installedTrial({ ...options, root, version, env, monitor });
  } finally {
    const retained = await cleanupTestRoot(parent, root, env);
    if (report) report.externalProfileFilesRetained = retained;
  }
  fs.writeFileSync(out, JSON.stringify({ ...report, memory: monitor.report }, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof CheckError ? error.message : "Desktop handoff verification failed");
    process.exitCode = 1;
  });
}
