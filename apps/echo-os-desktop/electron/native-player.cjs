/**
 * Echo OS native media player controller (libmpv / mpv CLI IPC bridge).
 *
 * Strictly validates media targets and constructs bounded fixed-flag argv lists
 * with ``shell: false`` so renderer callers cannot pass arbitrary flags.
 */
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const PLATFORM_MPV_CANDIDATES = Object.freeze({
  linux: ["/usr/bin/mpv", "/bin/mpv", "/usr/local/bin/mpv"],
  darwin: ["/opt/homebrew/bin/mpv", "/usr/local/bin/mpv"],
  win32: [
    "C:\\Program Files\\mpv\\mpv.exe",
    "C:\\ProgramData\\chocolatey\\bin\\mpv.exe",
  ],
});

const ALLOWED_IPC_ACTIONS = new Set([
  "pause",
  "resume",
  "toggle_pause",
  "seek",
  "mute",
  "cycle_sub",
  "cycle_audio",
  "sub_delay_delta",
  "screenshot",
  "quit",
]);

const ALLOWED_LOOPBACK_HEADERS = new Set([
  "authorization",
  "cookie",
  "user-agent",
  "referer",
]);

function resolveMpvBinary({
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync,
} = {}) {
  const override = String(env.ECHO_MPV_PATH || "").trim();
  if (override && existsSync(override)) {
    return override;
  }
  const fixed = PLATFORM_MPV_CANDIDATES[platform] || [];
  for (const candidate of fixed) {
    if (existsSync(candidate)) return candidate;
  }
  const exeName = platform === "win32" ? "mpv.exe" : "mpv";
  const pathEnv = String(env.PATH || "");
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const joined = path.join(dir, exeName);
    if (existsSync(joined)) return joined;
  }
  return null;
}

function validateMediaTarget(rawTarget) {
  if (typeof rawTarget !== "string") {
    throw new TypeError("media target must be a string");
  }
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.length > 4096) {
    throw new Error("media target length is invalid");
  }
  if (/[\x00\r\n]/.test(trimmed)) {
    throw new Error("media target contains forbidden control characters");
  }
  if (trimmed.startsWith("-")) {
    throw new Error("media target cannot start with '-'");
  }
  if (!/^[a-zA-Z]:[\\/]/.test(trimmed) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`unsupported media scheme: ${parsed.protocol}`);
    }
    return trimmed;
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed;
  }
  throw new Error("media target must be an http(s) URL or absolute path");
}

function isLoopbackMediaUrl(rawTarget) {
  try {
    const parsed = new URL(String(rawTarget || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function sanitizeHttpHeaders(rawHeaders, target) {
  if (!rawHeaders || typeof rawHeaders !== "object") return [];
  const entries = Object.entries(rawHeaders).filter(
    ([, val]) => typeof val === "string" && val.trim().length > 0,
  );
  if (entries.length === 0) return [];
  if (!isLoopbackMediaUrl(target)) {
    throw new Error("httpHeaders are only permitted for loopback streams");
  }
  const out = [];
  for (const [rawKey, rawVal] of entries.slice(0, 6)) {
    const key = String(rawKey).trim();
    const val = String(rawVal).trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || !ALLOWED_LOOPBACK_HEADERS.has(key.toLowerCase())) {
      throw new Error(`unsupported header name: ${key}`);
    }
    if (/[\x00\r\n,]/.test(val) || val.length > 2048) {
      throw new Error(`invalid header value for ${key}`);
    }
    out.push(`${key}: ${val}`);
  }
  return out;
}

function sanitizeTitle(rawTitle) {
  return String(rawTitle || "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .trim()
    .slice(0, 120);
}

function buildMpvArgs(options = {}, ipcPath = null) {
  const target = validateMediaTarget(options.url);
  const args = ["--fs", "--hwdec=auto-safe", "--keep-open=no"];

  const safeTitle = sanitizeTitle(options.title);
  if (safeTitle) {
    args.push(`--force-media-title=${safeTitle}`);
  }

  const start = Number(options.startSeconds);
  if (Number.isFinite(start) && start > 0) {
    args.push(`--start=${Math.floor(start)}`);
  }

  if (options.audioPassthrough) {
    args.push("--audio-spdif=ac3,eac3,dts-hd,truehd");
  }
  if (options.hdrPassthrough) {
    args.push("--target-colorspace-hint=yes");
  }

  const headerFields = sanitizeHttpHeaders(options.httpHeaders, target);
  if (headerFields.length > 0) {
    args.push(`--http-header-fields=${headerFields.join(",")}`);
  }

  const subs = Array.isArray(options.subtitleUrls) ? options.subtitleUrls.slice(0, 4) : [];
  for (const rawSub of subs) {
    if (typeof rawSub !== "string" || !rawSub.trim()) continue;
    const validatedSub = validateMediaTarget(rawSub);
    args.push(`--sub-file=${validatedSub}`);
  }

  if (ipcPath) {
    args.push(`--input-ipc-server=${ipcPath}`);
  }

  args.push("--", target);
  return args;
}

function getNativePlayerCapabilities(options = {}) {
  const binaryPath = resolveMpvBinary(options);
  return {
    available: Boolean(binaryPath),
    binaryPath,
    backend: binaryPath ? "mpv" : null,
    features: {
      hdrPassthrough: Boolean(binaryPath),
      audioPassthrough: Boolean(binaryPath),
      assSubtitles: Boolean(binaryPath),
    },
  };
}

function defaultIpcPath(platform = process.platform) {
  const suffix = `${process.pid}-${Date.now()}`;
  if (platform === "win32") {
    return `\\\\.\\pipe\\echo-mpv-${suffix}`;
  }
  return path.join(os.tmpdir(), `echo-mpv-${suffix}.sock`);
}

function createNativePlayerController(deps = {}) {
  const spawnImpl = deps.spawnImpl || spawn;
  const netImpl = deps.netImpl || net;
  let active = null;
  let pollTimer = null;
  let nextRequestId = 1;
  let lastState = {
    mediaId: "",
    running: false,
    position: 0,
    duration: 0,
    paused: false,
  };

  function sendIpcCommand(ipcTarget, commandArray, { waitResponse = false } = {}) {
    const requestId = nextRequestId++;
    const payload = { command: commandArray, request_id: requestId };
    return new Promise((resolve) => {
      const socket = netImpl.createConnection(ipcTarget);
      let settled = false;
      let buffer = "";
      const done = (result) => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          /* ignore */
        }
        resolve(result);
      };
      socket.setTimeout(1500, () => done({ ok: false, error: "player IPC timeout" }));
      socket.on("error", (err) => done({ ok: false, error: String(err.message || err) }));
      if (waitResponse) {
        socket.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const parsed = JSON.parse(trimmed);
              if (parsed && parsed.request_id === requestId) {
                const ok = parsed.error === "success" || parsed.error == null;
                done({
                  ok,
                  data: parsed.data,
                  ...(ok ? {} : { error: String(parsed.error || "mpv error") }),
                });
                return;
              }
            } catch {
              /* ignore malformed/partial IPC event line */
            }
          }
        });
      }
      socket.on("connect", () => {
        socket.write(`${JSON.stringify(payload)}\n`, () => {
          if (!waitResponse) done({ ok: true });
        });
      });
    });
  }

  async function refreshStatusFromIpc() {
    if (!active) return;
    const ipcTarget = active.ipcPath;
    const [posRes, durRes, pauseRes] = await Promise.all([
      sendIpcCommand(ipcTarget, ["get_property", "time-pos"], { waitResponse: true }),
      sendIpcCommand(ipcTarget, ["get_property", "duration"], { waitResponse: true }),
      sendIpcCommand(ipcTarget, ["get_property", "pause"], { waitResponse: true }),
    ]);
    if (!active) return;
    if (posRes.ok && typeof posRes.data === "number" && Number.isFinite(posRes.data)) {
      lastState.position = Math.max(0, posRes.data);
    }
    if (durRes.ok && typeof durRes.data === "number" && Number.isFinite(durRes.data)) {
      lastState.duration = Math.max(0, durRes.data);
    }
    if (pauseRes.ok && typeof pauseRes.data === "boolean") {
      lastState.paused = pauseRes.data;
    }
  }

  function clearPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function stop() {
    clearPolling();
    if (!active) {
      lastState.running = false;
      return { ok: true, stopped: false };
    }
    const { child, ipcPath } = active;
    active = null;
    lastState.running = false;
    try {
      child.kill();
    } catch {
      /* ignore already-exited child */
    }
    if (
      deps.platform === "win32" &&
      typeof child.pid === "number" &&
      child.pid > 0
    ) {
      try {
        const killer = spawnImpl(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { stdio: "ignore", windowsHide: true, shell: false },
        );
        killer?.on?.("error", () => {});
      } catch {
        /* ignore cleanup error */
      }
    }
    if (ipcPath && !ipcPath.startsWith("\\\\.\\pipe\\")) {
      try {
        if (fs.existsSync(ipcPath)) fs.unlinkSync(ipcPath);
      } catch {
        /* ignore cleanup error */
      }
    }
    return { ok: true, stopped: true };
  }

  function launch(options = {}) {
    const caps = getNativePlayerCapabilities(deps);
    if (!caps.available || !caps.binaryPath) {
      return {
        ok: false,
        error: "未检测到本机 mpv 解码内核，可安装 mpv 或设置 ECHO_MPV_PATH 后重试",
      };
    }
    const ipcPath = defaultIpcPath(deps.platform);
    let args;
    try {
      args = buildMpvArgs(options, ipcPath);
    } catch (error) {
      return {
        ok: false,
        error: error && error.message ? String(error.message) : "无效播放参数",
      };
    }

    stop();

    const child = spawnImpl(caps.binaryPath, args, {
      shell: false,
      stdio: "ignore",
      windowsHide: false,
    });
    const mediaId = String(options.mediaId || "");
    active = {
      child,
      ipcPath,
      mediaId,
    };
    lastState = {
      mediaId,
      running: true,
      position: Number.isFinite(Number(options.startSeconds)) ? Math.max(0, Number(options.startSeconds)) : 0,
      duration: 0,
      paused: false,
    };
    if (deps.enableStatusPolling !== false) {
      pollTimer = setInterval(() => {
        void refreshStatusFromIpc().catch(() => {});
      }, 2000);
      if (typeof pollTimer.unref === "function") {
        pollTimer.unref();
      }
    }
    if (typeof child.on === "function") {
      child.on("exit", () => {
        if (active && active.child === child) {
          clearPolling();
          active = null;
          lastState.running = false;
        }
      });
    }
    return {
      ok: true,
      pid: child.pid ?? null,
      mediaId,
      running: true,
    };
  }

  async function getStatus() {
    if (active) {
      await refreshStatusFromIpc().catch(() => {});
    }
    return {
      running: Boolean(active),
      mediaId: lastState.mediaId,
      position: lastState.position,
      duration: lastState.duration,
      paused: lastState.paused,
    };
  }

  async function screenshot() {
    if (!active) {
      return { ok: false, error: "no active native player session" };
    }
    const shotPath = path.join(os.tmpdir(), `echo-mpv-shot-${process.pid}-${Date.now()}.jpg`);
    try {
      const res = await sendIpcCommand(
        active.ipcPath,
        ["screenshot-to-file", shotPath, "video"],
        { waitResponse: true },
      );
      if (!res.ok) {
        return { ok: false, error: res.error || "screenshot failed" };
      }
      if (!fs.existsSync(shotPath)) {
        return { ok: false, error: "screenshot output missing" };
      }
      const bytes = fs.readFileSync(shotPath);
      if (!bytes.length || bytes.length > 2 * 1024 * 1024) {
        return { ok: false, error: "screenshot size out of bounds" };
      }
      return {
        ok: true,
        dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}`,
      };
    } catch (error) {
      return {
        ok: false,
        error: error && error.message ? String(error.message) : "screenshot read failed",
      };
    } finally {
      try {
        if (fs.existsSync(shotPath)) fs.unlinkSync(shotPath);
      } catch {
        /* ignore cleanup error */
      }
    }
  }

  async function command(action, value) {
    if (!ALLOWED_IPC_ACTIONS.has(action)) {
      return { ok: false, error: `unsupported player command: ${action}` };
    }
    if (!active) {
      return { ok: false, error: "no active native player session" };
    }
    if (action === "quit") {
      return stop();
    }
    if (action === "screenshot") {
      return screenshot();
    }

    let cmdArray;
    if (action === "pause") cmdArray = ["set_property", "pause", true];
    else if (action === "resume") cmdArray = ["set_property", "pause", false];
    else if (action === "toggle_pause") cmdArray = ["cycle", "pause"];
    else if (action === "mute") cmdArray = ["cycle", "mute"];
    else if (action === "cycle_sub") cmdArray = ["cycle", "sub"];
    else if (action === "cycle_audio") cmdArray = ["cycle", "audio"];
    else if (action === "sub_delay_delta") {
      const delta = Number(value);
      if (!Number.isFinite(delta) || Math.abs(delta) > 30) {
        return { ok: false, error: "invalid subtitle delay delta" };
      }
      cmdArray = ["add", "sub-delay", delta];
    } else if (action === "seek") {
      const offset = Number(value);
      if (!Number.isFinite(offset) || Math.abs(offset) > 86_400) {
        return { ok: false, error: "invalid seek offset" };
      }
      cmdArray = ["seek", offset, "relative"];
    }

    return sendIpcCommand(active.ipcPath, cmdArray, { waitResponse: false });
  }

  return {
    getCapabilities: () => getNativePlayerCapabilities(deps),
    launch,
    command,
    getStatus,
    screenshot,
    stop,
    isRunning: () => Boolean(active),
  };
}

module.exports = {
  ALLOWED_IPC_ACTIONS,
  PLATFORM_MPV_CANDIDATES,
  buildMpvArgs,
  createNativePlayerController,
  getNativePlayerCapabilities,
  isLoopbackMediaUrl,
  resolveMpvBinary,
  validateMediaTarget,
};
