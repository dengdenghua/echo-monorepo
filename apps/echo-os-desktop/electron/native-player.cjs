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
  "quit",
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
  let active = null;

  function stop() {
    if (!active) {
      return { ok: true, stopped: false };
    }
    const { child, ipcPath } = active;
    active = null;
    try {
      child.kill();
    } catch {
      /* ignore already-exited child */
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
    active = {
      child,
      ipcPath,
      mediaId: String(options.mediaId || ""),
    };
    if (typeof child.on === "function") {
      child.on("exit", () => {
        if (active && active.child === child) {
          active = null;
        }
      });
    }
    return {
      ok: true,
      pid: child.pid ?? null,
      mediaId: active.mediaId,
      running: true,
    };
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

    let payload;
    if (action === "pause") payload = { command: ["set_property", "pause", true] };
    else if (action === "resume") payload = { command: ["set_property", "pause", false] };
    else if (action === "toggle_pause") payload = { command: ["cycle", "pause"] };
    else if (action === "mute") payload = { command: ["cycle", "mute"] };
    else if (action === "cycle_sub") payload = { command: ["cycle", "sub"] };
    else if (action === "seek") {
      const offset = Number(value);
      if (!Number.isFinite(offset) || Math.abs(offset) > 86_400) {
        return { ok: false, error: "invalid seek offset" };
      }
      payload = { command: ["seek", offset, "relative"] };
    }

    const ipcTarget = active.ipcPath;
    return new Promise((resolve) => {
      const socket = net.createConnection(ipcTarget);
      let settled = false;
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
      socket.on("connect", () => {
        socket.write(`${JSON.stringify(payload)}\n`, () => done({ ok: true }));
      });
    });
  }

  return {
    getCapabilities: () => getNativePlayerCapabilities(deps),
    launch,
    command,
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
  resolveMpvBinary,
  validateMediaTarget,
};
