"use strict";

const { spawn, spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const fs = require("node:fs");
const path = require("node:path");

// A frozen Python executable owns a bootloader and a server child on Windows.
// Terminating only the bootloader leaves the server holding its port and its
// previous desktop session credentials across the next application launch.
function terminateBackendChild(child) {
  if (child.exitCode != null || child.signalCode != null) return;
  if (process.platform === "win32" && Number.isInteger(child.pid)) {
    const taskkill = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    const result = spawnSync(
      taskkill,
      ["/PID", String(child.pid), "/T", "/F"],
      {
        windowsHide: true,
        stdio: "ignore",
        timeout: 5000,
      },
    );
    if (!result.error && result.status === 0) return;
  }
  if (typeof child.kill === "function") child.kill();
}

// A different application can already own the configured port. A successful
// HTTP status on its own does not identify a compatible Echo gateway.
async function probeBackendHealth(baseURL, timeoutMs = 1500) {
  const result = { running: false, healthy: false, baseURL: String(baseURL || ""), statusCode: null };
  try {
    const response = await fetch(new URL("/api/health", baseURL), {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });
    result.statusCode = response.status;
    result.running = true;
    if (response.status !== 200) {
      await response.body?.cancel();
      return result;
    }
    const body = await response.json();
    result.healthy = body?.status === "ok" && body.runtime?.name === "echo-ai-runtime";
  } catch {
    // Connection refused, timeout, and malformed health responses are not ready.
  }
  return result;
}

// Keep the launch proof out of process.env, command lines and IPC. A running
// server discovered on the same port never acquires a managed child identity.
const desktopOwners = new WeakMap();

function newDesktopOwner(baseURL) {
  if (process.env.ECHO_DESKTOP !== "1" || process.env.ECHO_BACKEND_URL) return null;
  if ((process.env.ECHO_DEPLOYMENT_MODE || "local") !== "local") return null;
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(baseURL);
  if (!match || Number(match[1]) > 65535) return null;
  return { baseURL, port: Number(match[1]), proof: randomBytes(32).toString("base64url") };
}

function requestDesktopSession({ port, proof }) {
  // Pin the numeric loopback address. Do not follow redirects or use the
  // process-wide HTTP agent, which may be configured to use a proxy.
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: "127.0.0.1",
      port,
      path: "/api/auth/local/login",
      method: "POST",
      agent: false,
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5000),
    }, (response) => {
      const status = response.statusCode;
      const rejected = { ok: false, reason: "rejected", status };
      if (status !== 200) {
        response.destroy();
        resolve(rejected);
        return;
      }
      let text = "";
      response.setEncoding("utf8");
      response.on("error", reject);
      response.on("data", (chunk) => {
        text += chunk;
        if (text.length > 65536) {
          response.destroy();
          resolve(rejected);
        }
      });
      response.on("end", () => {
        try {
          const { access_token, expires_in, user } = JSON.parse(text);
          if (!access_token || typeof access_token !== "string" ||
              !user?.actor_id || user.username !== "owner" || user.provider !== "local" ||
              text.includes(proof)) return resolve(rejected);
          const { actor_id, username, display_name, provider } = user;
          resolve({ ok: true, access_token, expires_in, user: { actor_id, username, display_name, provider } });
        } catch {
          resolve(rejected);
        }
      });
    });
    request.on("error", reject);
    request.end(JSON.stringify({ username: "owner", password: proof }));
  });
}

async function loginManagedDesktopOwner(child, baseURL) {
  const owner = desktopOwners.get(child);
  const notOwned = { ok: false, reason: "backend-not-owned" };
  if (!owner || owner.baseURL !== baseURL || child.killed ||
      child.exitCode != null || child.signalCode != null || child.stdin?.writableEnded) return notOwned;
  try {
    const session = await requestDesktopSession(owner);
    return desktopOwners.has(child) && !child.stdin?.writableEnded ? session : notOwned;
  } catch {
    return { ok: false, reason: "backend-unreachable" };
  }
}

async function startManagedBackend({ command, args, baseURL, rendererOrigin, timeoutMs = 90000 }) {
  const prior = await probeBackendHealth(baseURL, 800);
  if (prior.healthy) return null;
  if (prior.running) throw new Error("Backend port already serves an incompatible or unready application");
  const owner = newDesktopOwner(baseURL);
  const env = { ...process.env, ECHO_MANAGED_BACKEND_STDIN: "1" };
  if (owner && rendererOrigin) env.ECHO_DESKTOP_UI_ORIGIN = rendererOrigin;
  else delete env.ECHO_DESKTOP_UI_ORIGIN;
  if (owner) env.ECHO_DESKTOP_OWNER_TOKEN = owner.proof;
  else delete env.ECHO_DESKTOP_OWNER_TOKEN;
  const child = spawn(command, args, {
    windowsHide: true,
    stdio: ["pipe", "ignore", "ignore"],
    env,
  });
  let failure;
  child.stdin?.on("error", () => { /* closed while stopping */ });
  child.once("error", (err) => { failure = err; });
  child.once("exit", (code, signal) => {
    desktopOwners.delete(child);
    failure = new Error(`Echo backend exited before readiness (${signal || code})`);
  });
  const stop = () => {
    process.off("exit", stop);
    if (child.pid && child.exitCode == null && child.signalCode == null) terminateBackendChild(child);
  };
  process.once("exit", stop);
  child.once("close", () => process.off("exit", stop));
  const deadline = Date.now() + timeoutMs;
  try {
    while (!failure && Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      const probe = await probeBackendHealth(baseURL, Math.min(1000, remaining));
      if (probe.healthy && !failure) {
        if (owner) desktopOwners.set(child, owner);
        return child;
      }
      if (!failure) await delay(Math.min(200, Math.max(1, deadline - Date.now())));
    }
    throw failure || new Error(`Echo backend did not become healthy within ${timeoutMs}ms`);
  } catch (error) {
    process.off("exit", stop);
    if (child.pid) await shutdownManagedBackend(child, 500);
    throw error;
  }
}

// Normal quit must leave enough time for application shutdown hooks and the
// frozen executable's bootloader. Only a stuck process needs forced cleanup.
async function shutdownManagedBackend(child, graceMs = 35_000) {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      terminateBackendChild(child);
      resolve();
    }, graceMs);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.stdin?.end();
  });
}

function defaultMatchesBackendPid(pid, expectedImageName) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (!expectedImageName) return false;
  if (process.platform === "win32") {
    const tasklist = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "tasklist.exe",
    );
    const res = spawnSync(tasklist, ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
      windowsHide: true,
      encoding: "utf8",
      timeout: 3000,
    });
    if (res.error || res.status !== 0) return false;
    return String(res.stdout || "")
      .toLowerCase()
      .includes(String(expectedImageName).toLowerCase());
  }
  const ps = spawnSync("ps", ["-p", String(pid), "-o", "comm="], {
    encoding: "utf8",
    timeout: 3000,
  });
  if (ps.error || ps.status !== 0) return false;
  return String(ps.stdout || "")
    .toLowerCase()
    .includes(path.basename(expectedImageName).toLowerCase());
}

function writeBackendPidFile(pidFilePath, { pid, port }) {
  if (!pidFilePath || !Number.isInteger(pid) || pid <= 0) return;
  try {
    fs.mkdirSync(path.dirname(pidFilePath), { recursive: true });
    fs.writeFileSync(
      pidFilePath,
      JSON.stringify({ pid, port: String(port || "") }),
      "utf8",
    );
  } catch {
    /* non-fatal telemetry write */
  }
}

function removeBackendPidFile(pidFilePath, expectedPid = null) {
  if (!pidFilePath) return;
  try {
    if (expectedPid != null) {
      const raw = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
      if (raw?.pid !== expectedPid) return;
    }
    fs.unlinkSync(pidFilePath);
  } catch {
    /* missing or already cleaned */
  }
}

function reapStaleBackendPid(
  pidFilePath,
  { expectedImageName = "echo-backend", isExpectedProcess } = {},
) {
  if (!pidFilePath) return false;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
  } catch {
    return false;
  }
  const pid = Number(parsed?.pid);
  const matcher = isExpectedProcess || defaultMatchesBackendPid;
  let reaped = false;
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && matcher(pid, expectedImageName)) {
    terminateBackendChild({
      pid,
      kill: (sig) => {
        try {
          process.kill(pid, sig || "SIGTERM");
        } catch {
          /* already exited */
        }
      },
    });
    reaped = true;
  }
  removeBackendPidFile(pidFilePath);
  return reaped;
}

module.exports = {
  loginManagedDesktopOwner,
  probeBackendHealth,
  startManagedBackend,
  shutdownManagedBackend,
  terminateBackendChild,
  writeBackendPidFile,
  removeBackendPidFile,
  reapStaleBackendPid,
};
