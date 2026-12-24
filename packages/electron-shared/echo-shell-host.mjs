import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const {
  resolveEchoChromiumExecutable,
  resolveEchoShellExecutable,
} = require("./echo-shell-launcher.cjs");
const {
  terminateBackendChild, probeBackendHealth, startManagedBackend, shutdownManagedBackend,
  loginManagedDesktopOwner,
} = require("./backend-process.cjs");
const { createNativeOverlayHost } = require("./native-overlay.cjs");

function _requireOptionalCjs(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return require(filePath);
  } catch {
    return null;
  }
}

export function collectLinuxCapabilityTelemetry({
  env = process.env,
  existsSync = fs.existsSync,
  getuid = typeof process.getuid === "function" ? () => process.getuid() : () => 0,
} = {}) {
  const displayBackend =
    String(env.OZONE_PLATFORM || "").trim() ||
    (env.DISPLAY ? "x11" : env.WAYLAND_DISPLAY ? "wayland" : "headless");
  const runtimeDir = env.XDG_RUNTIME_DIR || `/run/user/${getuid()}`;
  const kwinBridgeSocket = path.join(
    runtimeDir,
    "echo-os",
    "kwin-window-bridge.sock",
  );
  return {
    displayBackend,
    kwinBridgePresent: existsSync(kwinBridgeSocket),
    loginctlPresent: ["/usr/bin/loginctl", "/bin/loginctl"].some((p) =>
      existsSync(p),
    ),
    systemctlPresent: ["/usr/bin/systemctl", "/bin/systemctl"].some((p) =>
      existsSync(p),
    ),
  };
}

export function loadNativeSystemModules(electronDir) {
  const dirs = electronDir
    ? [path.resolve(String(electronDir))]
    : [
        __dirname_fallback(),
        path.join(__dirname_fallback(), "native"),
        path.join(__dirname_fallback(), "..", "..", "apps", "echo-os-desktop", "electron"),
      ];
  const load = (filename) => {
    for (const dir of dirs) {
      const mod = _requireOptionalCjs(path.join(dir, filename));
      if (mod) return mod;
    }
    return null;
  };
  return {
    systemControls: load("system-controls.cjs"),
    systemActions: load("system-actions.cjs"),
    systemUpdate: load("system-update.cjs"),
    nativePlayer: load("native-player.cjs"),
  };
}

function _defaultEgoPipeName() {
  const existing = String(process.env.EGO_BROWSER_PIPE_NAME || "").trim();
  if (existing) return existing;
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\ego-browser-ipc-${process.pid}`;
  }
  const baseDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
  return path.join(baseDir, `ego-browser-ipc-${process.pid}.sock`);
}

function _validateBrowserUrl(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str || str === "about:blank") return { ok: true, url: "about:blank" };
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return { ok: false, error: "invalid_url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "disallowed_protocol" };
  }
  return { ok: true, url: parsed.href };
}

function _unwrapList(raw, key) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object" && Array.isArray(raw[key])) return raw[key];
  return [];
}

/**
 * Send a single newline-delimited JSON RPC request to Echo-Chromium //chrome/browser/ego
 * over Windows Named Pipe or POSIX Unix Domain Socket (zero --remote-debugging-port).
 */
export function queryEchoBrowserPipe(pipeName, method, params = {}, options = {}) {
  const targetPipe = String(pipeName || "").trim();
  if (!targetPipe) {
    return Promise.reject(new Error("missing_ego_pipe_name"));
  }
  const timeoutMs = Math.max(200, Number(options.timeoutMs || 2000));
  const reqId = Number.isInteger(options.reqId) ? options.reqId : 1;

  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = "";
    const sock = net.createConnection(targetPipe);

    const cleanup = () => {
      clearTimeout(timer);
      sock.removeAllListeners();
      if (!sock.destroyed) sock.destroy();
    };

    const settleOk = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const settleErr = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const timer = setTimeout(() => {
      settleErr(new Error(`echo_browser_pipe_timeout:${method}`));
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    sock.once("error", (err) => settleErr(err));
    sock.once("close", () => {
      if (!settled) settleErr(new Error("echo_browser_pipe_closed"));
    });

    sock.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            nl = buffer.indexOf("\n");
            continue;
          }
          if (parsed && typeof parsed === "object") {
            if ("event" in parsed) {
              nl = buffer.indexOf("\n");
              continue;
            }
            if (parsed.reqId === reqId) {
              if (parsed.reject && typeof parsed.reject === "object") {
                return settleErr(new Error(parsed.reject.message || parsed.reject.error_code || "ego_rejected"));
              }
              if (parsed.error) {
                return settleErr(new Error(String(parsed.error)));
              }
              const result = parsed.result;
              if (
                result &&
                typeof result === "object" &&
                typeof result.error === "string" &&
                typeof result.error_code === "string"
              ) {
                return settleErr(new Error(`${result.error_code}:${result.error}`));
              }
              return settleOk(result);
            }
          }
        }
        nl = buffer.indexOf("\n");
      }
    });

    sock.once("connect", () => {
      const packet = {
        reqId,
        method,
        params: params || {},
      };
      if (options.taskSpaceId != null) {
        packet.taskSpaceId = options.taskSpaceId;
      }
      sock.write(`${JSON.stringify(packet)}\n`);
    });
  });
}

export function createEchoBrowserController(options = {}) {
  const {
    searchRoots = [],
    userDataDir = os.tmpdir(),
    pipeName = "",
    chromeExePath = "",
    workspaceRoot,
    rpcImpl = queryEchoBrowserPipe,
    allowExternalPipe = false,
  } = options;

  const effectivePipe = String(pipeName || _defaultEgoPipeName()).trim();
  const profileDir = path.join(path.resolve(String(userDataDir)), "lean-browser-profile");
  let child = null;
  let activeRecording = null;
  const recordings = [];
  let recordSeq = 1;

  const resolveExecutable = () =>
    resolveEchoChromiumExecutable({
      chromeExePath: chromeExePath || undefined,
      searchRoots,
      ...(workspaceRoot ? { workspaceRoot } : {}),
    });

  const isRunning = () =>
    Boolean(child && !child.killed && child.exitCode === null && child.signalCode === null);

  const getStatus = () => {
    const executable = resolveExecutable();
    return {
      available: Boolean(executable),
      executable,
      running: isRunning(),
      pid: isRunning() ? (child.pid ?? null) : null,
      pipeName: effectivePipe,
      runtime: "echo-shell",
      recording: Boolean(activeRecording),
      recordingCount: recordings.length,
    };
  };

  const launch = (launchOpts = {}) => {
    const validated = _validateBrowserUrl(launchOpts?.url);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }
    const executable = resolveExecutable();
    if (!executable) {
      return { ok: false, error: "echo_chromium_unavailable", ...getStatus() };
    }
    if (isRunning()) {
      return { ok: true, ...getStatus() };
    }
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      validated.url,
    ];
    child = spawn(executable, args, {
      stdio: "ignore",
      shell: false,
      windowsHide: false,
      env: {
        ...process.env,
        EGO_BROWSER_PIPE_NAME: effectivePipe,
      },
    });
    const spawned = child;
    spawned.once("exit", () => {
      if (child === spawned) {
        child = null;
      }
    });
    return { ok: true, ...getStatus() };
  };

  const stop = () => {
    if (child) {
      const target = child;
      child = null;
      terminateBackendChild(target);
    }
    return { ok: true, running: false, pipeName: effectivePipe };
  };

  const listLiveTabs = async () => {
    if (!isRunning() && !allowExternalPipe) {
      return {
        ok: false,
        running: false,
        pipeName: effectivePipe,
        taskSpaces: [],
        tabs: [],
        error: "echo_browser_not_running",
      };
    }
    try {
      const rawSpaces = await rpcImpl(effectivePipe, "listTaskSpaces", {});
      const taskSpaces = _unwrapList(rawSpaces, "taskSpaces");
      const allTabs = [];
      for (const space of taskSpaces) {
        const spaceId = space?.taskSpaceId ?? space?.id;
        if (spaceId == null) continue;
        try {
          const rawTabs = await rpcImpl(
            effectivePipe,
            "listTabs",
            {},
            { taskSpaceId: spaceId },
          );
          const tabs = _unwrapList(rawTabs, "tabs");
          for (const t of tabs) {
            if (!t || typeof t !== "object") continue;
            allTabs.push({
              ...t,
              taskSpaceId: spaceId,
              taskSpaceName: space?.name || "",
              ownership: space?.ownership || "",
            });
          }
        } catch {
          // Skip unavailable TaskSpace
        }
      }
      return {
        ok: true,
        running: isRunning() || Boolean(allowExternalPipe),
        pipeName: effectivePipe,
        taskSpaces,
        tabs: allTabs,
      };
    } catch (err) {
      return {
        ok: false,
        running: isRunning(),
        pipeName: effectivePipe,
        taskSpaces: [],
        tabs: [],
        error: err?.message || "echo_browser_ipc_error",
      };
    }
  };

  const captureInteractiveSnapshot = async (opts = {}) => {
    if (!isRunning() && !allowExternalPipe) {
      return { ok: false, error: "echo_browser_not_running" };
    }
    let spaceId = opts.taskSpaceId ?? null;
    if (spaceId == null) {
      const listed = await listLiveTabs();
      if (!listed.ok || !listed.taskSpaces.length) {
        return { ok: false, error: listed.error || "no_task_space" };
      }
      spaceId = listed.taskSpaces[0].taskSpaceId ?? listed.taskSpaces[0].id;
    }
    try {
      const snap = await rpcImpl(
        effectivePipe,
        "snapshot",
        {
          interactiveOnly: true,
          includeActionMarks: true,
          maxResultLength: Math.max(1000, Math.min(20000, Number(opts.maxResultLength || 6000))),
        },
        { taskSpaceId: spaceId },
      );
      return { ok: true, taskSpaceId: spaceId, snapshot: snap };
    } catch (err) {
      return { ok: false, error: err?.message || "snapshot_failed" };
    }
  };

  const startRecording = (opts = {}) => {
    activeRecording = {
      id: `demo-${Date.now()}-${recordSeq++}`,
      name: String(opts.name || "浏览器演示技能").trim().slice(0, 80) || "浏览器演示技能",
      taskSpaceId: opts.taskSpaceId ?? null,
      startedAt: Date.now(),
      steps: [],
    };
    return {
      ok: true,
      recording: {
        ...activeRecording,
        steps: [...activeRecording.steps],
      },
    };
  };

  const recordStep = (step = {}) => {
    if (!activeRecording) {
      return { ok: false, error: "no_active_recording" };
    }
    if (activeRecording.steps.length >= 100) {
      return { ok: false, error: "recording_step_limit_reached" };
    }
    const normalized = {
      index: activeRecording.steps.length + 1,
      type: String(step.type || "navigate").trim().slice(0, 32),
      label: String(step.label || step.title || step.url || `步骤 ${activeRecording.steps.length + 1}`)
        .trim()
        .slice(0, 140),
      url: step.url ? String(step.url).slice(0, 500) : "",
      selector: step.selector ? String(step.selector).slice(0, 200) : "",
      text: step.text ? String(step.text).slice(0, 500) : "",
      targetId: step.targetId ? String(step.targetId).slice(0, 128) : "",
      timestamp: Date.now(),
    };
    activeRecording.steps.push(normalized);
    return {
      ok: true,
      step: normalized,
      stepCount: activeRecording.steps.length,
    };
  };

  const stopRecording = () => {
    if (!activeRecording) {
      return { ok: false, error: "no_active_recording" };
    }
    const finished = activeRecording;
    activeRecording = null;
    const summaryLines = finished.steps.map(
      (s) => `${s.index}. [${s.type}] ${s.label}${s.url ? ` (${s.url})` : ""}`,
    );
    const workflow = {
      ...finished,
      finishedAt: Date.now(),
      stepCount: finished.steps.length,
      replayPrompt:
        summaryLines.length > 0
          ? `在 Echo Chromium 159 中按以下演示步骤执行「${finished.name}」：\n${summaryLines.join("\n")}`
          : `在 Echo Chromium 159 中执行「${finished.name}」（暂无录制步骤）。`,
    };
    recordings.unshift(workflow);
    if (recordings.length > 20) recordings.length = 20;
    return { ok: true, workflow };
  };

  const listRecordings = () => ({
    ok: true,
    activeRecording: activeRecording
      ? { ...activeRecording, steps: activeRecording.steps.map((s) => ({ ...s })) }
      : null,
    recordings: recordings.map((w) => ({ ...w, steps: w.steps.map((s) => ({ ...s })) })),
  });

  return {
    getStatus,
    launch,
    stop,
    listLiveTabs,
    captureInteractiveSnapshot,
    startRecording,
    recordStep,
    stopRecording,
    listRecordings,
  };
}

function resolveEchoSdkUrl() {
  const candidates = [
    process.env.ECHO_SDK_PATH,
    path.resolve(__dirname_fallback(), "..", "..", "..", "echo-chromium", "packages", "echo-sdk", "index.mjs"),
    path.resolve("E:\\AGENT\\echo-chromium\\packages\\echo-sdk\\index.mjs"),
  ].filter(Boolean);

  for (const p of candidates) {
    const resolved = path.resolve(String(p));
    if (fs.existsSync(resolved)) {
      return pathToFileURL(resolved).href;
    }
  }
  throw new Error(
    `echo-sdk/index.mjs not found. Checked: ${candidates.join(", ")}. Set ECHO_SDK_PATH.`,
  );
}

function __dirname_fallback() {
  return path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
}

function openExternalSafe(rawUrl) {
  const str = String(rawUrl || "").trim();
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return Promise.resolve({ ok: false, error: "invalid_url" });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return Promise.resolve({ ok: false, error: "disallowed_protocol" });
  }
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("cmd.exe", ["/c", "start", "", parsed.href], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    } else if (process.platform === "darwin") {
      execFile("open", [parsed.href], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    } else {
      execFile("xdg-open", [parsed.href], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    }
  });
}

function writeClipboardSafe(text) {
  const val = String(text ?? "");
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      const ps = execFile(
        "powershell.exe",
        ["-NoProfile", "-Command", "$input | Set-Clipboard"],
        (err) => {
          resolve(err ? { ok: false, error: err.message } : { ok: true });
        },
      );
      ps.stdin?.end(val, "utf8");
    });
  }
  if (process.platform === "linux") {
    return new Promise((resolve) => {
      const wl = execFile("wl-copy", [], (err) => {
        if (!err) return resolve({ ok: true });
        const xclip = execFile("xclip", ["-selection", "clipboard"], (err2) => {
          resolve(err2 ? { ok: false, error: err2.message } : { ok: true });
        });
        xclip.stdin?.end(val, "utf8");
      });
      wl.stdin?.end(val, "utf8");
    });
  }
  return Promise.resolve({ ok: false, error: "clipboard_unsupported_on_platform" });
}

export function readClipboardSafe() {
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-Command", "Get-Clipboard -Raw"],
        { timeout: 2500 },
        (err, stdout) => {
          if (err) return resolve("");
          resolve(String(stdout || "").replace(/\r?\n$/, ""));
        },
      );
    });
  }
  if (process.platform === "linux") {
    return new Promise((resolve) => {
      execFile("wl-paste", ["--no-newline"], { timeout: 2000 }, (err, stdout) => {
        if (!err) return resolve(String(stdout || ""));
        execFile("xclip", ["-selection", "clipboard", "-o"], { timeout: 2000 }, (err2, out2) => {
          resolve(err2 ? "" : String(out2 || ""));
        });
      });
    });
  }
  return Promise.resolve("");
}

export function sendNativeNotification(payload = {}) {
  const title = String(payload.title || "Echo OS").slice(0, 140);
  const body = String(payload.body || payload.message || "").slice(0, 500);
  if (process.platform === "win32") {
    const psScript = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "Add-Type -AssemblyName System.Drawing;",
      "$n = New-Object System.Windows.Forms.NotifyIcon;",
      "$n.Icon = [System.Drawing.SystemIcons]::Information;",
      "$n.Visible = $true;",
      "$n.ShowBalloonTip(4000, $env:ECHO_NOTIFY_TITLE, $env:ECHO_NOTIFY_BODY, [System.Windows.Forms.ToolTipIcon]::Info);",
      "Start-Sleep -Milliseconds 1200;",
      "$n.Dispose();",
    ].join(" ");
    return new Promise((resolve) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
        {
          timeout: 5000,
          windowsHide: true,
          env: {
            ...process.env,
            ECHO_NOTIFY_TITLE: title,
            ECHO_NOTIFY_BODY: body,
          },
        },
        (err) => resolve({ ok: !err, ...(err ? { error: err.message } : {}) }),
      );
    });
  }
  if (process.platform === "linux") {
    return new Promise((resolve) => {
      execFile(
        "notify-send",
        [title, body],
        { timeout: 3000 },
        (err) => resolve({ ok: !err, ...(err ? { error: err.message } : {}) }),
      );
    });
  }
  return Promise.resolve({ ok: false, error: "notifications_unsupported_on_platform" });
}

const SENSITIVE_CLIPBOARD_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{20,}\b/i,
];

export function isSensitiveClipboardText(text) {
  const val = String(text || "");
  if (!val.trim()) return false;
  return SENSITIVE_CLIPBOARD_PATTERNS.some((re) => re.test(val));
}

export function createClipboardManager(options = {}) {
  const maxItems = Math.max(1, Number(options.maxItems || 20));
  const pollIntervalMs = Math.max(200, Number(options.pollIntervalMs || 2500));
  const readImpl = typeof options.readImpl === "function" ? options.readImpl : readClipboardSafe;
  const onSync = typeof options.onSync === "function" ? options.onSync : null;

  const history = [];
  let autoSync = Boolean(options.autoSync);
  let lastHash = "";
  let timer = null;
  let seq = 1;

  const hashOf = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

  const record = (rawText, source = "local") => {
    const text = String(rawText ?? "");
    const trimmed = text.trim();
    if (!trimmed) {
      return { recorded: false, reason: "empty", hash: "" };
    }
    if (isSensitiveClipboardText(trimmed)) {
      return { recorded: false, reason: "sensitive_filtered", hash: "" };
    }
    const hash = hashOf(trimmed);
    const existingIdx = history.findIndex((item) => item.hash === hash);
    if (existingIdx !== -1) {
      const [existing] = history.splice(existingIdx, 1);
      existing.updatedAt = Date.now();
      existing.source = source;
      history.unshift(existing);
      const changed = hash !== lastHash;
      lastHash = hash;
      return { recorded: changed, deduplicated: true, hash, entry: { ...existing } };
    }
    const entry = {
      id: `clip-${seq++}`,
      text: trimmed,
      preview: trimmed.replace(/\s+/g, " ").slice(0, 120),
      hash,
      source,
      updatedAt: Date.now(),
    };
    history.unshift(entry);
    if (history.length > maxItems) history.length = maxItems;
    const changed = hash !== lastHash;
    lastHash = hash;
    return { recorded: changed, deduplicated: false, hash, entry: { ...entry } };
  };

  const pollOnce = async () => {
    const raw = await Promise.resolve(readImpl()).catch(() => "");
    const res = record(raw, "auto-sync");
    if (res.recorded && onSync && res.entry) {
      try {
        await onSync(res.entry.text, res.entry);
      } catch {
        // Keep background watcher non-fatal if continuity bus is offline
      }
    }
    return res;
  };

  const setAutoSync = (enabled) => {
    const next = Boolean(enabled);
    autoSync = next;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (autoSync) {
      timer = setInterval(() => {
        void pollOnce();
      }, pollIntervalMs);
      if (typeof timer.unref === "function") timer.unref();
    }
    return { autoSync, count: history.length, lastHash };
  };

  const stop = () => {
    autoSync = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const clearHistory = () => {
    const cleared = history.length;
    history.length = 0;
    lastHash = "";
    return { ok: true, cleared };
  };

  return {
    record,
    pollOnce,
    getHistory: () => history.map((item) => ({ ...item })),
    getState: () => ({ autoSync, count: history.length, lastHash }),
    setAutoSync,
    clearHistory,
    stop,
  };
}

function _defaultWhichFn(binName) {
  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const res = spawnSync(cmd, [binName], {
      encoding: "utf8",
      timeout: 1500,
      windowsHide: true,
    });
    if (res.status === 0 && res.stdout) {
      return res.stdout.trim().split(/\r?\n/)[0] || null;
    }
  } catch {}
  return null;
}

function _defaultProbeHwDecodeBackends({ ffmpegPath, platform = process.platform } = {}) {
  const backends = [];
  if (platform === "linux") {
    try {
      if (fs.existsSync("/dev/mpp_service")) backends.push("rkmpp");
    } catch {}
    try {
      if (fs.existsSync("/dev/dri") && fs.readdirSync("/dev/dri").some((n) => n.startsWith("renderD"))) {
        backends.push("vaapi");
      }
    } catch {}
    try {
      if (fs.readdirSync("/dev").some((n) => n.startsWith("nvidia"))) {
        backends.push("nvdec");
      }
    } catch {}
  } else if (platform === "darwin") {
    backends.push("videotoolbox");
  }
  if (ffmpegPath) {
    try {
      const res = spawnSync(ffmpegPath, ["-hide_banner", "-hwaccels"], {
        encoding: "utf8",
        timeout: 2000,
        windowsHide: true,
      });
      const out = `${res.stdout || ""}\n${res.stderr || ""}`.toLowerCase();
      for (const candidate of ["rkmpp", "cuda", "nvdec", "qsv", "vaapi", "d3d11va", "dxva2", "videotoolbox"]) {
        if (new RegExp(`\\b${candidate}\\b`).test(out) && !backends.includes(candidate)) {
          backends.push(candidate);
        }
      }
    } catch {}
  }
  return backends;
}

export function probeNativeMediaTooling({
  whichFn = _defaultWhichFn,
  probeHwDecodeFn,
  probeHdrFn,
  probeAudioPassthroughFn,
} = {}) {
  const mpvPath = whichFn("mpv");
  const ffmpegPath = whichFn("ffmpeg");
  const ffprobePath = whichFn("ffprobe");
  const mpvAvailable = Boolean(mpvPath);
  const ffmpegAvailable = Boolean(ffmpegPath);
  const ffprobeAvailable = Boolean(ffprobePath);
  const hwDecodeBackends =
    typeof probeHwDecodeFn === "function"
      ? probeHwDecodeFn({ mpvPath, ffmpegPath }) || []
      : _defaultProbeHwDecodeBackends({ ffmpegPath });
  const hwDecodeCapable = Array.isArray(hwDecodeBackends) && hwDecodeBackends.length > 0;
  const hdrPassthroughSupported =
    mpvAvailable && typeof probeHdrFn === "function" ? Boolean(probeHdrFn({ mpvPath })) : false;
  const audioPassthroughSupported =
    mpvAvailable && typeof probeAudioPassthroughFn === "function"
      ? Boolean(probeAudioPassthroughFn({ mpvPath }))
      : false;
  return {
    mpvAvailable,
    ffmpegAvailable,
    ffprobeAvailable,
    hwDecodeCapable,
    hwDecodeBackends: Array.isArray(hwDecodeBackends) ? hwDecodeBackends : [],
    hdrPassthroughSupported,
    audioPassthroughSupported,
  };
}

export function normalizeWindowControlAction(payload) {
  const obj = payload && typeof payload === "object" ? payload : {};
  const action = String(obj.action || "").trim();
  if (!["bounds", "alwaysOnTop", "snap", "focus"].includes(action)) {
    return { ok: false, error: "unsupported_window_action" };
  }
  if (action === "snap") {
    const zone = String(obj.zone || "").trim();
    if (!["left", "right", "maximize", "restore", "minimize"].includes(zone)) {
      return { ok: false, error: "unsupported_snap_zone" };
    }
    return { ok: true, action, zone };
  }
  if (action === "alwaysOnTop") {
    return { ok: true, action, enabled: Boolean(obj.enabled) };
  }
  if (action === "bounds") {
    const bounds = obj.bounds && typeof obj.bounds === "object" ? obj.bounds : {};
    const next = {};
    for (const key of ["x", "y", "width", "height"]) {
      const val = Number(bounds[key]);
      if (Number.isFinite(val)) next[key] = Math.round(val);
    }
    if (next.width !== undefined && next.width < 200) next.width = 200;
    if (next.height !== undefined && next.height < 160) next.height = 160;
    return { ok: true, action, bounds: next };
  }
  return { ok: true, action };
}

export function buildVoicePillWindowOptions(appName = "Echo", workArea = null) {
  const width = 460;
  const height = 148;
  const opts = {
    width,
    height,
    title: `${appName} Live Voice`,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    backgroundColor: "#00000000",
  };
  if (workArea && Number.isFinite(workArea.width) && Number.isFinite(workArea.height)) {
    const baseX = Number.isFinite(workArea.x) ? workArea.x : 0;
    const baseY = Number.isFinite(workArea.y) ? workArea.y : 0;
    opts.x = Math.round(baseX + (workArea.width - width) / 2);
    opts.y = Math.max(baseY, Math.round(baseY + workArea.height - height - 32));
  }
  return opts;
}

export function buildShellCapabilityPosture({
  platform = process.platform,
  arch = process.arch,
  nativeShell = false,
  clipboardState = {},
  kvmState = {},
  trayActive = false,
  hasEchoBrowserPipe = false,
  mediaPipeline = null,
  globalShortcutRegistered = false,
} = {}) {
  return {
    runtime: "echo-shell",
    platform: String(platform || process.platform),
    arch: String(arch || process.arch),
    nativeShell: Boolean(nativeShell),
    nativeWindowBridge: true,
    clipboardAutoSync: Boolean(clipboardState?.autoSync),
    clipboardCount: Number(clipboardState?.count || 0),
    kvmActive: Boolean(kvmState?.serverRunning || kvmState?.connectedPeer),
    timeMachineReady: true,
    trayActive: Boolean(trayActive),
    browserPipeReady: Boolean(hasEchoBrowserPipe),
    globalSpotlightReady: Boolean(trayActive || globalShortcutRegistered),
    quickAskReady: true,
    globalShortcutRegistered: Boolean(globalShortcutRegistered),
    mediaPipeline: mediaPipeline || probeNativeMediaTooling(),
    hostCpuCount: os.cpus().length,
    totalMemGb: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
  };
}

function _postJsonWithTimeout(targetUrl, bodyObj, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(String(targetUrl));
    } catch {
      return resolve({ ok: false, error: "invalid_url" });
    }
    const body = Buffer.from(JSON.stringify(bodyObj), "utf8");
    const client = parsed.protocol === "https:" ? https : http;
    const req = client.request(
      parsed,
      {
        method: "POST",
        timeout: timeoutMs,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": body.length,
        },
      },
      (res) => {
        res.resume();
        const code = res.statusCode ?? 0;
        resolve({ ok: code >= 200 && code < 400, statusCode: code });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, error: "timeout" });
    });
    req.on("error", (err) => {
      resolve({ ok: false, error: err.message });
    });
    req.end(body);
  });
}

const SKIP_SEARCH_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "__pycache__",
  "appdata",
  ".venv",
  ".cache",
]);

const SEARCHABLE_TEXT_EXTS = new Set([
  ".md",
  ".txt",
  ".json",
  ".csv",
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".py",
  ".yml",
  ".yaml",
  ".toml",
  ".html",
  ".css",
  ".log",
  ".ini",
]);
const _DEFAULT_FILE_INDEX_TTL_MS = 30_000;
const _fileIndexCache = new Map();

function _decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function _extractDocxFromBuffer(buf, maxChars = 16384) {
  // Locate End of Central Directory (0x06054b50) scanning backwards from EOF
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1 || eocdOffset + 22 > buf.length) return "";

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;

  for (let n = 0; n < totalEntries && ptr + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);
    const entryName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (entryName !== "word/document.xml") continue;
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      return "";
    }
    const lfNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const dataEnd = Math.min(buf.length, dataStart + compressedSize);
    if (dataStart >= dataEnd) return "";
    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let xmlBuf;
    if (method === 0) {
      xmlBuf = compressedSlice;
    } else if (method === 8) {
      xmlBuf = zlib.inflateRawSync(compressedSlice);
    } else {
      return "";
    }
    const xml = xmlBuf.toString("utf8");
    const text = _decodeXmlEntities(
      xml
        .replace(/<\/w:(p|tr)>/g, "\n")
        .replace(/<w:tab\b[^>]*\/>/g, "\t")
        .replace(/<[^>]+>/g, ""),
    )
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text.slice(0, maxChars);
  }
  return "";
}

function _unescapePdfLiteral(raw) {
  return String(raw || "")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function _collectPdfOperatorsText(content) {
  const pieces = [];
  // Match (...) Tj or [(...) ...] TJ blocks
  const tjRe = /\(((?:\\.|[^\\()])*)\)\s*Tj|\[\s*([\s\S]*?)\s*\]\s*TJ/g;
  let match;
  while ((match = tjRe.exec(content)) !== null) {
    if (match[1] !== undefined) {
      const cleaned = _unescapePdfLiteral(match[1]).replace(/[^\x20-\x7E\u00A0-\uFFFF\n\t]/g, "");
      if (cleaned.trim()) pieces.push(cleaned);
    } else if (match[2] !== undefined) {
      const innerRe = /\(((?:\\.|[^\\()])*)\)/g;
      let inner;
      let chunk = "";
      while ((inner = innerRe.exec(match[2])) !== null) {
        chunk += _unescapePdfLiteral(inner[1]);
      }
      const cleaned = chunk.replace(/[^\x20-\x7E\u00A0-\uFFFF\n\t]/g, "");
      if (cleaned.trim()) pieces.push(cleaned);
    }
  }
  return pieces.join(" ").replace(/\s+/g, " ").trim();
}

function _extractPdfFromBuffer(buf, maxChars = 16384) {
  const chunks = [];
  const latin = buf.toString("latin1");
  const topText = _collectPdfOperatorsText(latin);
  if (topText) chunks.push(topText);

  // Also scan stream ... endstream blocks (raw & FlateDecode)
  let cursor = 0;
  let blocks = 0;
  while (cursor < latin.length && blocks < 64) {
    const streamIdx = latin.indexOf("stream", cursor);
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx === -1) break;
    let dataEnd = endIdx;
    if (dataEnd > dataStart && latin[dataEnd - 1] === "\n") dataEnd -= 1;
    if (dataEnd > dataStart && latin[dataEnd - 1] === "\r") dataEnd -= 1;
    cursor = endIdx + 9;
    blocks += 1;
    if (dataEnd <= dataStart) continue;
    const rawStream = buf.subarray(dataStart, dataEnd);
    try {
      const inflated = zlib.inflateSync(rawStream).toString("latin1");
      const text = _collectPdfOperatorsText(inflated);
      if (text) chunks.push(text);
    } catch {
      // Not zlib-compressed or partial stream; raw top-level scan already covered uncompressed ops
    }
  }
  return chunks.join("\n").trim().slice(0, maxChars);
}

/**
 * Pure-Node bounded text extractor for `.docx` and `.pdf` documents.
 */
export function extractDocumentText(filePath, options = {}) {
  const resolved = path.resolve(String(filePath || ""));
  const ext = path.extname(resolved).toLowerCase();
  const maxChars = Math.max(256, Number(options.maxChars || 16384));
  if (ext !== ".docx" && ext !== ".pdf") return "";
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size <= 0) return "";
    const maxFileBytes = ext === ".docx" ? 2 * 1024 * 1024 : 512 * 1024;
    if (stat.size > maxFileBytes) return "";
    const buf = fs.readFileSync(resolved);
    if (ext === ".docx") return _extractDocxFromBuffer(buf, maxChars);
    return _extractPdfFromBuffer(buf, maxChars);
  } catch {
    return "";
  }
}

function _extractSnippet(rawText, matchIdx) {
  const start = Math.max(0, matchIdx - 32);
  const end = Math.min(rawText.length, matchIdx + 64);
  const rawSlice = rawText.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${rawSlice}${end < rawText.length ? "…" : ""}`;
}

export function createLocalFileIndex(options = {}) {
  const maxEntries = Math.max(50, Number(options.maxEntries || 4000));
  const maxDepth = Math.max(1, Math.min(5, Number(options.maxDepth || 3)));
  const maxDirs = Math.max(10, Number(options.maxDirs || 400));
  const maxContentFiles = Math.max(20, Number(options.maxContentFiles || 300));

  const build = (roots) => {
    const items = [];
    let visitedDirs = 0;
    let contentCount = 0;
    const walk = (dir, depth) => {
      if (items.length >= maxEntries || visitedDirs >= maxDirs || depth > maxDepth) return;
      visitedDirs += 1;
      let dirents;
      try {
        dirents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of dirents) {
        if (items.length >= maxEntries) break;
        if (d.name.startsWith(".") || d.name === "desktop.ini") continue;
        if (d.isDirectory() && SKIP_SEARCH_DIRS.has(d.name.toLowerCase())) continue;
        const fullPath = path.join(dir, d.name);
        const isDir = d.isDirectory();
        let sizeBytes = 0;
        let updatedAt = 0;
        try {
          const stat = fs.statSync(fullPath);
          sizeBytes = isDir ? 0 : stat.size;
          updatedAt = stat.mtimeMs;
        } catch {
          // Skip unreadable stat
        }
        let rawText = "";
        let lowerText = "";
        const ext = isDir ? "" : path.extname(d.name).toLowerCase();
        if (!isDir && contentCount < maxContentFiles && sizeBytes > 0) {
          if (sizeBytes <= 65536 && SEARCHABLE_TEXT_EXTS.has(ext)) {
            try {
              const fd = fs.openSync(fullPath, "r");
              try {
                const buf = Buffer.alloc(Math.min(sizeBytes, 16384));
                const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
                rawText = buf.subarray(0, bytesRead).toString("utf8");
                lowerText = rawText.toLowerCase();
                contentCount += 1;
              } finally {
                fs.closeSync(fd);
              }
            } catch {
              // Skip unreadable content file
            }
          } else if ((ext === ".docx" || ext === ".pdf") && sizeBytes <= 2 * 1024 * 1024) {
            const docText = extractDocumentText(fullPath, { maxChars: 16384 });
            if (docText) {
              rawText = docText;
              lowerText = docText.toLowerCase();
              contentCount += 1;
            }
          }
        }
        items.push({
          name: d.name,
          lowerName: d.name.toLowerCase(),
          path: fullPath,
          folder: path.basename(dir),
          kind: isDir ? "dir" : "file",
          sizeBytes,
          updatedAt,
          rawText,
          lowerText,
        });
        if (isDir && depth < maxDepth && items.length < maxEntries) {
          walk(fullPath, depth + 1);
        }
      }
    };
    for (const root of roots) {
      if (items.length >= maxEntries) break;
      walk(root, 0);
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  };

  return { build };
}

export function searchLocalFiles(query, options = {}) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return [];
  const limit = Math.max(1, Math.min(50, Number(options.limit || 15)));
  const maxDepth = Math.max(1, Math.min(5, Number(options.maxDepth || 3)));
  const maxDirs = Math.max(10, Number(options.maxDirs || 400));
  const ttlMs = Math.max(0, Number(options.ttlMs ?? _DEFAULT_FILE_INDEX_TTL_MS));
  const useCache = options.useCache !== false && ttlMs > 0;
  const includeContent = options.includeContent !== false && needle.length >= 2;

  const home = os.homedir();
  const rawRoots = Array.isArray(options.roots)
    ? options.roots
    : [
        path.join(home, "Desktop"),
        path.join(home, "Documents"),
        path.join(home, "Downloads"),
      ];
  const roots = rawRoots
    .map((r) => path.resolve(String(r)))
    .filter((r) => fs.existsSync(r));
  if (roots.length === 0) return [];

  const cacheKey = `${roots.join("|")}::d=${maxDepth}::m=${maxDirs}`;
  const now = Date.now();
  let indexed;
  const cached = _fileIndexCache.get(cacheKey);
  if (useCache && !options.refresh && cached && now - cached.builtAt < ttlMs) {
    indexed = cached.items;
  } else {
    indexed = createLocalFileIndex({ maxDepth, maxDirs }).build(roots);
    if (useCache) {
      _fileIndexCache.set(cacheKey, { builtAt: now, items: indexed });
    }
  }

  const nameMatches = [];
  const contentMatches = [];
  for (const item of indexed) {
    if (item.lowerName.includes(needle)) {
      nameMatches.push({
        name: item.name,
        path: item.path,
        folder: item.folder,
        kind: item.kind,
        sizeBytes: item.sizeBytes,
        updatedAt: item.updatedAt,
        matchKind: "name",
      });
      if (nameMatches.length >= limit) break;
      continue;
    }
    if (includeContent && item.lowerText) {
      const idx = item.lowerText.indexOf(needle);
      if (idx !== -1 && nameMatches.length + contentMatches.length < limit) {
        contentMatches.push({
          name: item.name,
          path: item.path,
          folder: item.folder,
          kind: item.kind,
          sizeBytes: item.sizeBytes,
          updatedAt: item.updatedAt,
          matchKind: "content",
          snippet: _extractSnippet(item.rawText, idx),
        });
      }
    }
  }
  return [...nameMatches, ...contentMatches].slice(0, limit);
}

const _WIN_AUDIO_CS = `
using System;
using System.Runtime.InteropServices;
namespace EchoWinAudio {
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute(out bool pbMute);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
  public static class Vol {
    static IAudioEndpointVolume Ep() {
      var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
      IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
      Guid iid = typeof(IAudioEndpointVolume).GUID;
      object o; dev.Activate(ref iid, 23, IntPtr.Zero, out o);
      return (IAudioEndpointVolume)o;
    }
    public static int GetPercent() {
      float v; Ep().GetMasterVolumeLevelScalar(out v);
      return (int)Math.Round(v * 100.0f);
    }
    public static bool GetMute() {
      bool m; Ep().GetMute(out m);
      return m;
    }
    public static void SetPercent(int p) {
      float v = Math.Max(0, Math.Min(100, p)) / 100.0f;
      Guid g = Guid.Empty;
      Ep().SetMasterVolumeLevelScalar(v, ref g);
    }
    public static void SetMute(bool m) {
      Guid g = Guid.Empty;
      Ep().SetMute(m, ref g);
    }
  }
}`;

export function applyWindowsDwmStyling(targetProcess = "echo_shell", options = {}) {
  const platform = options.platform || process.platform;
  const execFileImpl = options.execFileImpl || execFile;
  if (platform !== "win32") {
    return Promise.resolve({ ok: false, appliedCount: 0, error: "win32_only" });
  }
  const darkVal = options.darkMode === false ? 0 : 1;
  const cornerVal = 2; // DWMWCP_ROUND
  const backdropVal = options.backdrop === "acrylic" ? 3 : 2; // DWMSBT_MAINWINDOW (Mica) | DWMSBT_TRANSIENTWINDOW
  const filterExpr = typeof targetProcess === "number"
    ? `$procs = Get-Process -Id ${Math.trunc(targetProcess)} -ErrorAction SilentlyContinue`
    : `$procs = Get-Process -Name '${String(targetProcess || "echo_shell").replace(/[^a-zA-Z0-9_-]/g, "")}' -ErrorAction SilentlyContinue`;

  const psCmd =
    "$sig = 'using System; using System.Runtime.InteropServices; public static class EchoDwm { " +
    "[DllImport(\"dwmapi.dll\")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int val, int size); }'; " +
    "Add-Type -TypeDefinition $sig -ErrorAction SilentlyContinue; " +
    `${filterExpr}; $n = 0; ` +
    "foreach ($p in $procs) { $h = $p.MainWindowHandle; if ($h -ne [IntPtr]::Zero) { " +
    `$vDark = ${darkVal}; $vCorner = ${cornerVal}; $vBack = ${backdropVal}; ` +
    "[void][EchoDwm]::DwmSetWindowAttribute($h, 20, [ref]$vDark, 4); " +
    "[void][EchoDwm]::DwmSetWindowAttribute($h, 33, [ref]$vCorner, 4); " +
    "[void][EchoDwm]::DwmSetWindowAttribute($h, 38, [ref]$vBack, 4); " +
    "$n++; } } @{ appliedCount = $n } | ConvertTo-Json -Compress";

  return new Promise((resolve) => {
    execFileImpl(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psCmd],
      { timeout: 2500, windowsHide: true, maxBuffer: 32 * 1024 },
      (err, stdout) => {
        if (err) {
          return resolve({ ok: false, appliedCount: 0, error: err.message });
        }
        let appliedCount = 0;
        try {
          appliedCount = Number(JSON.parse(String(stdout || "{}").trim()).appliedCount || 0);
        } catch {
          appliedCount = 0;
        }
        resolve({ ok: true, appliedCount, backdrop: options.backdrop || "mica" });
      },
    );
  });
}

export function createWindowsSystemFallback(options = {}) {
  const execFileImpl = options.execFileImpl || execFile;
  const platform = options.platform || process.platform;
  let selectedSinkId = null;

  const runExec = (exe, args, timeout = 2000) =>
    new Promise((resolve) => {
      execFileImpl(
        exe,
        args,
        { timeout, windowsHide: true, maxBuffer: 64 * 1024 },
        (err, stdout) => {
          resolve({ ok: !err, stdout: String(stdout || ""), error: err ? err.message : "" });
        },
      );
    });

  const getControlState = async () => {
    if (platform !== "win32") {
      return {
        nativeShell: false,
        platform,
        wifi: { available: false, enabled: null, connection: null },
        bluetooth: { available: false, enabled: null },
        audio: { available: false, volume: null, muted: null },
        display: { available: false, brightness: null },
        cec: { available: false },
        battery: { present: false, percentage: null, state: null },
      };
    }

    const psQuery =
      "$b = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus; " +
      "$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1 CurrentBrightness; " +
      "$bt = @(Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' }).Count; " +
      "@{ battery = $b; brightness = ($m.CurrentBrightness); btCount = $bt } | ConvertTo-Json -Compress";
    const psAudioQuery =
      `Add-Type -TypeDefinition @'\n${_WIN_AUDIO_CS}\n'@ -ErrorAction Stop; ` +
      "@{ volume = [EchoWinAudio.Vol]::GetPercent(); muted = [EchoWinAudio.Vol]::GetMute() } | ConvertTo-Json -Compress";

    const [wlanRes, psRes, audioRes] = await Promise.all([
      runExec("netsh", ["wlan", "show", "interfaces"], 1800),
      runExec("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psQuery], 2200),
      runExec("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psAudioQuery], 2800),
    ]);

    const wifiStateMatch = /\bState\s*:\s*(.+)/i.exec(wlanRes.stdout);
    const wifiSsidMatch = /^\s*SSID\s*:\s*(.+)$/im.exec(wlanRes.stdout);
    const wifiConnected = Boolean(wifiStateMatch && /connected/i.test(wifiStateMatch[1]) && !/disconnected/i.test(wifiStateMatch[1]));
    const wifi = {
      available: wlanRes.ok && Boolean(wifiStateMatch),
      enabled: wifiConnected || (wifiStateMatch ? false : null),
      connection: wifiConnected && wifiSsidMatch ? wifiSsidMatch[1].trim() : null,
    };

    let battery = { present: false, percentage: null, state: null };
    let display = { available: false, brightness: null };
    let bluetooth = { available: false, present: false, enabled: null };
    if (psRes.ok && psRes.stdout.trim()) {
      try {
        const parsed = JSON.parse(psRes.stdout.trim());
        if (parsed.battery && typeof parsed.battery.EstimatedChargeRemaining === "number") {
          battery = {
            present: true,
            percentage: parsed.battery.EstimatedChargeRemaining,
            state: parsed.battery.BatteryStatus === 2 ? "charging" : "discharging",
          };
        }
        if (typeof parsed.brightness === "number") {
          display = { available: true, brightness: parsed.brightness };
        }
        if (typeof parsed.btCount === "number" && parsed.btCount > 0) {
          bluetooth = { available: true, present: true, enabled: true };
        }
      } catch {
        // Ignore unparseable WMI JSON
      }
    }

    let audio = { available: false, volume: null, muted: null };
    if (audioRes.ok && audioRes.stdout.trim()) {
      try {
        const parsedAudio = JSON.parse(audioRes.stdout.trim());
        if (typeof parsedAudio.volume === "number") {
          audio = {
            available: true,
            volume: Math.max(0, Math.min(100, Math.round(parsedAudio.volume))),
            muted: Boolean(parsedAudio.muted),
          };
        }
      } catch {
        // Ignore unparseable CoreAudio JSON
      }
    }

    return {
      nativeShell: true,
      platform: "win32",
      wifi,
      bluetooth,
      audio,
      display,
      cec: { available: false },
      battery,
    };
  };

  const setAudioVolume = async (percentage) => {
    if (platform !== "win32") return { ok: false, error: "windows_controls_only" };
    const val = Number(percentage);
    if (!Number.isFinite(val)) return { ok: false, error: "invalid_audio_volume" };
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    const cmd =
      `Add-Type -TypeDefinition @'\n${_WIN_AUDIO_CS}\n'@ -ErrorAction Stop; ` +
      `[EchoWinAudio.Vol]::SetPercent(${clamped}); ` +
      "@{ volume = [EchoWinAudio.Vol]::GetPercent(); muted = [EchoWinAudio.Vol]::GetMute() } | ConvertTo-Json -Compress";
    const res = await runExec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", cmd],
      2800,
    );
    if (!res.ok) return { ok: false, error: res.error || "audio_unavailable" };
    let muted = false;
    try {
      const parsed = JSON.parse(res.stdout.trim() || "{}");
      if (typeof parsed.muted === "boolean") muted = parsed.muted;
    } catch {
      // Ignore parse warning when scalar was applied
    }
    return { ok: true, audio: { available: true, volume: clamped, muted } };
  };

  const setAudioMuted = async (muted) => {
    if (platform !== "win32") return { ok: false, error: "windows_controls_only" };
    if (typeof muted !== "boolean") return { ok: false, error: "invalid_mute_flag" };
    const cmd =
      `Add-Type -TypeDefinition @'\n${_WIN_AUDIO_CS}\n'@ -ErrorAction Stop; ` +
      `[EchoWinAudio.Vol]::SetMute(${muted ? "$true" : "$false"}); ` +
      "@{ volume = [EchoWinAudio.Vol]::GetPercent(); muted = [EchoWinAudio.Vol]::GetMute() } | ConvertTo-Json -Compress";
    const res = await runExec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", cmd],
      2800,
    );
    if (!res.ok) return { ok: false, error: res.error || "audio_unavailable" };
    let volume = null;
    try {
      const parsed = JSON.parse(res.stdout.trim() || "{}");
      if (typeof parsed.volume === "number") volume = parsed.volume;
    } catch {
      // Ignore parse warning
    }
    return { ok: true, audio: { available: true, volume, muted } };
  };

  const listAudioSinks = async () => {
    if (platform !== "win32") return { ok: false, sinks: [], error: "windows_controls_only" };
    const cmd =
      "@(Get-CimInstance -ClassName Win32_SoundDevice -ErrorAction SilentlyContinue | Where-Object { $_.Name } | Select-Object Name,Status) | ConvertTo-Json -Compress";
    const res = await runExec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", cmd],
      2200,
    );
    if (!res.ok) return { ok: false, sinks: [], error: res.error || "audio_sinks_unavailable" };
    let rawList = [];
    try {
      const parsed = JSON.parse(res.stdout.trim() || "[]");
      rawList = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      rawList = [];
    }
    const sinks = rawList
      .filter((d) => d && d.Name)
      .map((d, idx) => {
        const id = idx + 1;
        return {
          id,
          name: String(d.Name),
          status: String(d.Status || "OK"),
          isDefault: selectedSinkId !== null ? id === selectedSinkId : idx === 0,
        };
      });
    return { ok: true, sinks };
  };

  const setDefaultAudioSink = async (sinkId) => {
    if (platform !== "win32") return { ok: false, error: "windows_controls_only" };
    const numId = Number(sinkId);
    if (!Number.isInteger(numId) || numId < 1) {
      return { ok: false, error: "invalid_audio_sink_id" };
    }
    const listed = await listAudioSinks();
    if (!listed.ok) return { ok: false, error: listed.error || "audio_sinks_unavailable" };
    const matched = listed.sinks.find((s) => s.id === numId);
    if (!matched) {
      return { ok: false, error: "audio_sink_not_found" };
    }
    selectedSinkId = numId;
    const sinks = listed.sinks.map((s) => ({ ...s, isDefault: s.id === numId }));
    return {
      ok: true,
      sinkId: numId,
      sink: { ...matched, isDefault: true },
      sinks,
    };
  };

  const setDisplayBrightness = async (percentage) => {
    if (platform !== "win32") return { ok: false, error: "windows_controls_only" };
    const val = Number(percentage);
    if (!Number.isFinite(val)) return { ok: false, error: "invalid_brightness" };
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    const cmd = `(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1).WmiSetBrightness(1, ${clamped})`;
    const res = await runExec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", cmd],
      2500,
    );
    return res.ok ? { ok: true, display: { available: true, brightness: clamped } } : { ok: false, error: res.error || "brightness_unavailable" };
  };

  const getActionCapabilities = () => ({
    runtime: "echo-shell",
    nativeShell: platform === "win32",
    platform,
    lock: platform === "win32",
    logout: false,
    suspend: false,
    restart: false,
    shutdown: false,
  });

  const runAction = async (action) => {
    if (platform !== "win32") return { ok: false, error: "windows_actions_only" };
    if (action !== "lock") {
      return { ok: false, action: String(action || ""), error: `unsupported windows action: ${String(action || "")}` };
    }
    const res = await runExec("rundll32.exe", ["user32.dll,LockWorkStation"], 2500);
    return res.ok ? { ok: true, action: "lock" } : { ok: false, action: "lock", error: res.error };
  };

  return {
    getControlState,
    setAudioVolume,
    setAudioMuted,
    listAudioSinks,
    setDefaultAudioSink,
    setDisplayBrightness,
    getActionCapabilities,
    runAction,
  };
}

/**
 * Compare two dot-separated semver strings (numeric core parts).
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const parse = (v) =>
    String(v || "")
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function _isAllowedUpdateFeedUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return { ok: false, reason: "missing_feed_url" };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid_feed_url" };
  }
  if (parsed.protocol === "https:") {
    return { ok: true, url: parsed.href };
  }
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "[::1]")
  ) {
    return { ok: true, url: parsed.href };
  }
  return { ok: false, reason: "insecure_feed_url" };
}

/**
 * Pure-Node zero-Electron desktop app updater for echo_shell.
 */
export function createEchoAutoUpdater(options = {}) {
  const {
    appName = "Echo Desktop",
    appVersion = "0.3.0",
    feedUrl = "",
    platform = process.platform,
    arch = process.arch,
    fetchImpl = typeof fetch === "function" ? fetch : null,
    onEvent = null,
  } = options;

  let status = {
    runtime: "echo-shell",
    zeroElectron: true,
    appName,
    appVersion,
    platform,
    arch,
    feedConfigured: Boolean(String(feedUrl || "").trim()),
    state: "idle",
    latestVersion: null,
    releaseNotes: null,
    downloadUrl: null,
    sha256: null,
    checkedAt: null,
    error: null,
    stagedPath: null,
  };

  const getState = () => ({ ...status });

  const checkForUpdates = async () => {
    const check = _isAllowedUpdateFeedUrl(feedUrl);
    if (!check.ok) {
      status = {
        ...status,
        feedConfigured: Boolean(String(feedUrl || "").trim()),
        state: check.reason === "missing_feed_url" ? "idle" : "error",
        checkedAt: new Date().toISOString(),
        error: check.reason === "missing_feed_url" ? null : check.reason,
      };
      return {
        ok: false,
        reason: check.reason === "missing_feed_url" ? "not_configured" : check.reason,
        ...getState(),
      };
    }
    if (!fetchImpl) {
      status = { ...status, state: "error", error: "fetch_unavailable" };
      return { ok: false, reason: "fetch_unavailable", ...getState() };
    }
    status = { ...status, state: "checking", error: null };
    try {
      const resp = await fetchImpl(check.url, {
        headers: { Accept: "application/json" },
      });
      if (!resp || !resp.ok) {
        const reason = `http_${resp?.status ?? "error"}`;
        status = { ...status, state: "error", checkedAt: new Date().toISOString(), error: reason };
        return { ok: false, reason, ...getState() };
      }
      const manifest = await resp.json();
      const latestVersion = String(manifest?.version || "").trim();
      if (!latestVersion) {
        status = { ...status, state: "error", checkedAt: new Date().toISOString(), error: "missing_manifest_version" };
        return { ok: false, reason: "missing_manifest_version", ...getState() };
      }
      const hasNewer = compareSemver(latestVersion, appVersion) > 0;
      const downloadUrl = typeof manifest?.url === "string" ? manifest.url.trim() : null;
      const sha256 = typeof manifest?.sha256 === "string" ? manifest.sha256.trim() : null;
      const releaseNotes = typeof manifest?.releaseNotes === "string" ? manifest.releaseNotes : null;
      status = {
        ...status,
        feedConfigured: true,
        state: hasNewer ? "available" : "up-to-date",
        latestVersion,
        releaseNotes,
        downloadUrl,
        sha256,
        checkedAt: new Date().toISOString(),
        error: null,
      };
      if (hasNewer && typeof onEvent === "function") {
        onEvent("app:update-downloaded", {
          version: latestVersion,
          releaseNotes,
          url: downloadUrl,
          sha256,
          zeroElectron: true,
        });
      }
      return { ok: true, available: hasNewer, ...getState() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      status = { ...status, state: "error", checkedAt: new Date().toISOString(), error: message };
      return { ok: false, reason: message, ...getState() };
    }
  };

  const installUpdate = async () => {
    if (!status.stagedPath || !fs.existsSync(status.stagedPath)) {
      return { ok: false, reason: "no_downloaded_update", ...getState() };
    }
    return { ok: true, stagedPath: status.stagedPath, ...getState() };
  };

  return {
    getState,
    checkForUpdates,
    installUpdate,
  };
}

export function createNotificationLedger(maxItems = 50) {
  const entries = [];
  let nextId = 1;
  return {
    add(payload = {}) {
      const item = {
        id: `echo-notif-${nextId++}`,
        title: String(payload.title || "Echo OS"),
        body: String(payload.body || payload.message || ""),
        createdAt: Date.now(),
        read: false,
      };
      entries.unshift(item);
      if (entries.length > maxItems) entries.length = maxItems;
      return item;
    },
    list() {
      return entries.map((e) => ({ ...e }));
    },
    close(id) {
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) return { ok: false };
      entries.splice(idx, 1);
      return { ok: true };
    },
    clear() {
      entries.length = 0;
      return { ok: true };
    },
  };
}

export function listLocalDesktopItems(desktopDir = path.join(os.homedir(), "Desktop"), limit = 200) {
  try {
    const resolvedDir = path.resolve(String(desktopDir));
    if (!fs.existsSync(resolvedDir)) return [];
    const dirents = fs.readdirSync(resolvedDir, { withFileTypes: true });
    const items = [];
    for (const d of dirents) {
      if (d.name.startsWith(".") || d.name === "desktop.ini") continue;
      const fullPath = path.join(resolvedDir, d.name);
      let stat;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      items.push({
        name: d.name,
        path: fullPath,
        kind: d.isDirectory() ? "dir" : "file",
        sizeBytes: d.isDirectory() ? 0 : stat.size,
        updatedAt: stat.mtimeMs,
      });
      if (items.length >= limit) break;
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function openPathWithinHome(targetPath, homeDir = os.homedir()) {
  const resolved = path.resolve(String(targetPath || ""));
  const resolvedHome = path.resolve(String(homeDir));
  const normTarget = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const normHome = process.platform === "win32" ? resolvedHome.toLowerCase() : resolvedHome;
  if (
    !resolved ||
    (normTarget !== normHome && !normTarget.startsWith(normHome + path.sep)) ||
    !fs.existsSync(resolved)
  ) {
    return Promise.resolve({ ok: false, error: "invalid_or_out_of_scope_path" });
  }
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("cmd.exe", ["/c", "start", "", resolved], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    } else if (process.platform === "darwin") {
      execFile("open", [resolved], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    } else {
      execFile("xdg-open", [resolved], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    }
  });
}

function _isWithinRoot(candidatePath, rootDir) {
  const resolved = path.resolve(String(candidatePath || ""));
  const resolvedRoot = path.resolve(String(rootDir));
  const normCandidate = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const normRoot = process.platform === "win32" ? resolvedRoot.toLowerCase() : resolvedRoot;
  return Boolean(
    resolved &&
      (normCandidate === normRoot || normCandidate.startsWith(normRoot + path.sep)),
  );
}

/**
 * Reveal a local file inside homeDir in the host OS file manager.
 */
export function revealPathWithinHome(targetPath, homeDir = os.homedir()) {
  const resolved = path.resolve(String(targetPath || ""));
  if (!_isWithinRoot(resolved, homeDir) || !fs.existsSync(resolved)) {
    return Promise.resolve({ ok: false, error: "invalid_or_out_of_scope_path" });
  }
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("explorer.exe", [`/select,${resolved}`], (err) => {
        // explorer.exe often exits with code 1 even on success; check existence as sanity
        resolve(err && !fs.existsSync(resolved) ? { ok: false, error: err.message } : { ok: true });
      });
    } else if (process.platform === "darwin") {
      execFile("open", ["-R", resolved], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    } else {
      execFile("xdg-open", [path.dirname(resolved)], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    }
  });
}

/**
 * Move one direct child item on the user's Desktop to the OS trash safely.
 */
export function trashDirectDesktopItem(
  targetPath,
  desktopDir = path.join(os.homedir(), "Desktop"),
) {
  const raw = String(targetPath || "").trim();
  if (!raw) {
    return Promise.resolve({ ok: false, error: "Only direct items on the Desktop can be removed" });
  }
  const resolved = path.resolve(raw);
  const resolvedDesktop = path.resolve(String(desktopDir));
  const normParent =
    process.platform === "win32"
      ? path.dirname(resolved).toLowerCase()
      : path.dirname(resolved);
  const normDesktop =
    process.platform === "win32" ? resolvedDesktop.toLowerCase() : resolvedDesktop;
  if (normParent !== normDesktop) {
    return Promise.resolve({
      ok: false,
      error: "Only direct items on the Desktop can be removed",
    });
  }
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return Promise.resolve({ ok: false, error: "Item no longer exists" });
  }
  if (stat.isSymbolicLink()) {
    return Promise.resolve({
      ok: false,
      error: "Only direct items on the Desktop can be removed",
    });
  }
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      const psScript = [
        "Add-Type -AssemblyName Microsoft.VisualBasic",
        "$p = $env:ECHO_TRASH_TARGET",
        "if (Test-Path -LiteralPath $p -PathType Container) {",
        "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
        "} else {",
        "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')",
        "}",
      ].join("; ");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        { env: { ...process.env, ECHO_TRASH_TARGET: resolved }, windowsHide: true },
        (err) => {
          resolve(err ? { ok: false, error: err.message } : { ok: true });
        },
      );
    } else if (process.platform === "darwin") {
      execFile(
        "osascript",
        ["-e", "on run argv", "-e", 'tell application "Finder" to delete POSIX file (item 1 of argv)', "-e", "end run", resolved],
        (err) => {
          resolve(err ? { ok: false, error: err.message } : { ok: true });
        },
      );
    } else {
      execFile("gio", ["trash", resolved], (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    }
  });
}

const PREVIEW_IMAGE_MIMES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
};

const EXTRA_PREVIEW_TEXT_EXTS = new Set([
  ".jsx",
  ".sh",
  ".xml",
  ".sql",
  ".tsx",
  ".ts",
  ".js",
  ".mjs",
  ".cjs",
]);

/**
 * Safely read a bounded preview payload for Spotlight / Finder QuickLook inside homeDir.
 */
export function readLocalFilePreview(targetPath, options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const maxTextBytes = Math.max(512, Number(options.maxTextBytes || 32768));
  const maxImageBytes = Math.max(1024, Number(options.maxImageBytes || 2 * 1024 * 1024));
  const resolved = path.resolve(String(targetPath || ""));
  if (!_isWithinRoot(resolved, homeDir) || !fs.existsSync(resolved)) {
    return { ok: false, error: "invalid_or_out_of_scope_path" };
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    return { ok: false, error: err?.message || "stat_failed" };
  }
  const name = path.basename(resolved);
  const ext = path.extname(name).toLowerCase();
  if (stat.isDirectory()) {
    return {
      ok: true,
      kind: "meta",
      isDirectory: true,
      name,
      path: resolved,
      ext: "",
      sizeBytes: 0,
      updatedAt: stat.mtimeMs,
    };
  }

  if (ext === ".docx" || ext === ".pdf") {
    const text = extractDocumentText(resolved, { maxChars: maxTextBytes });
    if (text) {
      return {
        ok: true,
        kind: "text",
        name,
        path: resolved,
        ext,
        sizeBytes: stat.size,
        updatedAt: stat.mtimeMs,
        text,
        truncated: text.length >= maxTextBytes,
      };
    }
  }

  if (SEARCHABLE_TEXT_EXTS.has(ext) || EXTRA_PREVIEW_TEXT_EXTS.has(ext)) {
    try {
      const fd = fs.openSync(resolved, "r");
      try {
        const readCap = Math.min(stat.size, maxTextBytes);
        const buf = Buffer.alloc(readCap);
        const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
        return {
          ok: true,
          kind: "text",
          name,
          path: resolved,
          ext,
          sizeBytes: stat.size,
          updatedAt: stat.mtimeMs,
          text: buf.subarray(0, bytesRead).toString("utf8"),
          truncated: stat.size > maxTextBytes,
        };
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      return { ok: false, error: err?.message || "read_preview_failed" };
    }
  }

  const mimeType = PREVIEW_IMAGE_MIMES[ext];
  if (mimeType && stat.size > 0 && stat.size <= maxImageBytes) {
    try {
      const b64 = fs.readFileSync(resolved).toString("base64");
      return {
        ok: true,
        kind: "image",
        name,
        path: resolved,
        ext,
        sizeBytes: stat.size,
        updatedAt: stat.mtimeMs,
        mimeType,
        dataUrl: `data:${mimeType};base64,${b64}`,
      };
    } catch (err) {
      return { ok: false, error: err?.message || "read_image_failed" };
    }
  }

  return {
    ok: true,
    kind: "meta",
    isDirectory: false,
    name,
    path: resolved,
    ext,
    sizeBytes: stat.size,
    updatedAt: stat.mtimeMs,
  };
}

export function createLocalTimeMachine(options = {}) {
  const homeDir = path.resolve(String(options.homeDir || os.homedir()));
  const snapshotRoot = path.resolve(
    String(options.snapshotRoot || path.join(homeDir, ".echo-time-machine")),
  );
  const maxSnapshots = Math.max(1, Number(options.maxSnapshots || 25));
  const maxFolderBytes = Math.max(1024, Number(options.maxFolderBytes || 50 * 1024 * 1024));
  const SNAPSHOT_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

  const copyTree = (srcDir, dstDir, state) => {
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    fs.mkdirSync(dstDir, { recursive: true });
    for (const d of entries) {
      if (d.name.startsWith(".") || d.name === "desktop.ini") continue;
      if (d.isDirectory() && SKIP_SEARCH_DIRS.has(d.name.toLowerCase())) continue;
      const srcPath = path.join(srcDir, d.name);
      const dstPath = path.join(dstDir, d.name);
      if (d.isDirectory()) {
        copyTree(srcPath, dstPath, state);
      } else if (d.isFile()) {
        const stat = fs.statSync(srcPath);
        if (state.totalBytes + stat.size > maxFolderBytes) {
          throw new Error("snapshot_size_limit_exceeded");
        }
        fs.copyFileSync(srcPath, dstPath);
        state.fileCount += 1;
        state.totalBytes += stat.size;
      }
    }
  };

  const restoreTree = (srcDir, dstDir, counter) => {
    fs.mkdirSync(dstDir, { recursive: true });
    for (const d of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, d.name);
      const dstPath = path.join(dstDir, d.name);
      if (d.isDirectory()) {
        restoreTree(srcPath, dstPath, counter);
      } else if (d.isFile()) {
        fs.copyFileSync(srcPath, dstPath);
        counter.restoredFiles += 1;
      }
    }
  };

  const listSnapshots = (targetDir) => {
    if (!fs.existsSync(snapshotRoot)) return [];
    const normFilter = targetDir
      ? (process.platform === "win32"
          ? path.resolve(String(targetDir)).toLowerCase()
          : path.resolve(String(targetDir)))
      : "";
    const out = [];
    for (const dirent of fs.readdirSync(snapshotRoot, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const manifestPath = path.join(snapshotRoot, dirent.name, "manifest.json");
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (!parsed?.id || !parsed?.targetDir) continue;
        if (normFilter) {
          const normTarget = process.platform === "win32"
            ? path.resolve(String(parsed.targetDir)).toLowerCase()
            : path.resolve(String(parsed.targetDir));
          if (normTarget !== normFilter) continue;
        }
        out.push(parsed);
      } catch {
        // Ignore malformed snapshot manifest
      }
    }
    return out.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  };

  const createSnapshot = (targetDir, label = "") => {
    const resolvedTarget = path.resolve(String(targetDir || ""));
    if (!_isWithinRoot(resolvedTarget, homeDir)) {
      return { ok: false, error: "target_outside_home" };
    }
    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isDirectory()) {
      return { ok: false, error: "target_not_directory" };
    }
    fs.mkdirSync(snapshotRoot, { recursive: true });
    const id = `snap-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const snapDir = path.join(snapshotRoot, id);
    const filesDir = path.join(snapDir, "files");
    const state = { fileCount: 0, totalBytes: 0 };
    try {
      copyTree(resolvedTarget, filesDir, state);
      const manifest = {
        id,
        targetDir: resolvedTarget,
        folderName: path.basename(resolvedTarget),
        label: String(label || "手动快照").slice(0, 80),
        fileCount: state.fileCount,
        totalBytes: state.totalBytes,
        createdAt: Date.now(),
      };
      fs.writeFileSync(path.join(snapDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
      const all = listSnapshots();
      for (const stale of all.slice(maxSnapshots)) {
        fs.rmSync(path.join(snapshotRoot, stale.id), { recursive: true, force: true });
      }
      return { ok: true, snapshot: manifest };
    } catch (err) {
      fs.rmSync(snapDir, { recursive: true, force: true });
      return { ok: false, error: err?.message || "snapshot_failed" };
    }
  };

  const restoreSnapshot = (snapshotId) => {
    const id = String(snapshotId || "").trim();
    if (!SNAPSHOT_ID_RE.test(id)) {
      return { ok: false, error: "invalid_snapshot_id" };
    }
    const snapDir = path.join(snapshotRoot, id);
    const manifestPath = path.join(snapDir, "manifest.json");
    const filesDir = path.join(snapDir, "files");
    if (!fs.existsSync(manifestPath) || !fs.existsSync(filesDir)) {
      return { ok: false, error: "snapshot_not_found" };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const targetDir = path.resolve(String(manifest.targetDir || ""));
    if (!_isWithinRoot(targetDir, homeDir)) {
      return { ok: false, error: "target_outside_home" };
    }
    const counter = { restoredFiles: 0 };
    restoreTree(filesDir, targetDir, counter);
    return {
      ok: true,
      snapshotId: id,
      targetDir,
      restoredFiles: counter.restoredFiles,
    };
  };

  const deleteSnapshot = (snapshotId) => {
    const id = String(snapshotId || "").trim();
    if (!SNAPSHOT_ID_RE.test(id)) {
      return { ok: false, error: "invalid_snapshot_id" };
    }
    const snapDir = path.join(snapshotRoot, id);
    if (!fs.existsSync(snapDir)) {
      return { ok: false, error: "snapshot_not_found" };
    }
    fs.rmSync(snapDir, { recursive: true, force: true });
    return { ok: true, snapshotId: id };
  };

  return {
    createSnapshot,
    listSnapshots,
    restoreSnapshot,
    deleteSnapshot,
  };
}

export function isAllowedLanHost(rawHost) {
  const host = String(rawHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  if (host.endsWith(".local")) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n < 0 || n > 255)) return false;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT
  return false;
}

const ALLOWED_KVM_ACTIONS = new Set([
  "move",
  "tap",
  "swipe",
  "click",
  "scroll",
  "edit",
  "key",
  "clipboard",
]);

function _safeTokenEquals(expected, actual) {
  const a = Buffer.from(String(expected || ""), "utf8");
  const b = Buffer.from(String(actual || ""), "utf8");
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getLocalLanAddresses(ifacesProvider = os.networkInterfaces) {
  const addrs = [];
  let ifaces = {};
  try {
    ifaces = ifacesProvider() || {};
  } catch {
    ifaces = {};
  }
  for (const entries of Object.values(ifaces)) {
    if (!Array.isArray(entries)) continue;
    for (const info of entries) {
      if (!info || info.internal) continue;
      if (info.family === "IPv4" || info.family === 4) {
        addrs.push(info.address);
      }
    }
  }
  return addrs.length > 0 ? addrs : ["127.0.0.1"];
}

const WIN32_VK_ALLOWLIST = {
  Enter: 0x0d,
  Escape: 0x1b,
  Tab: 0x09,
  Backspace: 0x08,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
};

const LINUX_KEY_ALLOWLIST = {
  Enter: "Return",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "BackSpace",
  Space: "space",
  PageUp: "Prior",
  PageDown: "Next",
  End: "End",
  Home: "Home",
  ArrowLeft: "Left",
  ArrowUp: "Up",
  ArrowRight: "Right",
  ArrowDown: "Down",
};

const _WIN_INPUT_CS = [
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class EchoKvmInput {",
  '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
  '  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int dx, int dy, int data, UIntPtr extra);',
  '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, int flags, UIntPtr extra);',
  '  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int idx);',
  "  public static void Move(double nx, double ny, int px, int py, bool hasNorm) {",
  "    int x = px; int y = py;",
  "    if (hasNorm) {",
  "      int w = Math.Max(1, GetSystemMetrics(0)); int h = Math.Max(1, GetSystemMetrics(1));",
  "      x = (int)Math.Round(Math.Max(0.0, Math.Min(1.0, nx)) * (w - 1));",
  "      y = (int)Math.Round(Math.Max(0.0, Math.Min(1.0, ny)) * (h - 1));",
  "    }",
  "    SetCursorPos(Math.Max(0, x), Math.Max(0, y));",
  "  }",
  "  public static void Click(int btn) {",
  "    int down = btn == 2 ? 0x0008 : 0x0002; int up = btn == 2 ? 0x0010 : 0x0004;",
  "    mouse_event(down, 0, 0, 0, UIntPtr.Zero);",
  "    mouse_event(up, 0, 0, 0, UIntPtr.Zero);",
  "  }",
  "  public static void Wheel(int delta) {",
  "    mouse_event(0x0800, 0, 0, delta, UIntPtr.Zero);",
  "  }",
  "  public static void Key(byte vk) {",
  "    keybd_event(vk, 0, 0, UIntPtr.Zero);",
  "    keybd_event(vk, 0, 2, UIntPtr.Zero);",
  "  }",
  "}",
].join("\n");

/**
 * Safe OS-level input injector for LAN KVM receiving hosts (zero shell interpolation).
 */
export function createLanKvmInputInjector(options = {}) {
  const platform = options.platform || process.platform;
  const execFileImpl = options.execFileImpl || execFile;

  const runCmd = (exe, args, envExtra = null) =>
    new Promise((resolve) => {
      execFileImpl(
        exe,
        args,
        {
          timeout: 2500,
          windowsHide: true,
          ...(envExtra ? { env: { ...process.env, ...envExtra } } : {}),
        },
        (err) => resolve({ ok: !err, ...(err ? { error: err.message } : {}) }),
      );
    });

  const inject = async (evt = {}) => {
    const action = String(evt.action || "");
    if (!["move", "click", "tap", "scroll", "key", "edit"].includes(action)) {
      return { ok: false, error: "unsupported_input_action" };
    }

    const hasNorm = Number.isFinite(Number(evt.nx)) && Number.isFinite(Number(evt.ny));
    const nx = hasNorm ? Math.max(0, Math.min(1, Number(evt.nx))) : 0;
    const ny = hasNorm ? Math.max(0, Math.min(1, Number(evt.ny))) : 0;
    const px = Math.max(0, Math.round(Number(evt.x || 0)));
    const py = Math.max(0, Math.round(Number(evt.y || 0)));

    if (platform === "win32") {
      let body = "";
      let envExtra = null;
      if (action === "move") {
        body = `[EchoKvmInput]::Move(${nx}, ${ny}, ${px}, ${py}, ${hasNorm ? "$true" : "$false"})`;
      } else if (action === "click" || action === "tap") {
        const btn = evt.button === "right" ? 2 : 1;
        const movePart =
          hasNorm || evt.x != null || evt.y != null
            ? `[EchoKvmInput]::Move(${nx}, ${ny}, ${px}, ${py}, ${hasNorm ? "$true" : "$false"}); `
            : "";
        body = `${movePart}[EchoKvmInput]::Click(${btn})`;
      } else if (action === "scroll") {
        const dy = Number(evt.deltaY ?? evt.dy ?? 0);
        const wheelDelta = Math.max(-1200, Math.min(1200, Math.round(-(Number.isFinite(dy) ? dy : 0))));
        body = `[EchoKvmInput]::Wheel(${wheelDelta})`;
      } else if (action === "key") {
        const vk = WIN32_VK_ALLOWLIST[String(evt.key || "")];
        if (!vk) return { ok: false, error: "disallowed_kvm_key" };
        body = `[EchoKvmInput]::Key(${vk})`;
      } else if (action === "edit") {
        const rawText = String(evt.text || "").slice(0, 500);
        if (!rawText) return { ok: false, error: "empty_edit_text" };
        envExtra = { ECHO_KVM_TEXT: rawText };
        body =
          "Add-Type -AssemblyName System.Windows.Forms; " +
          "$esc = [System.Text.RegularExpressions.Regex]::Replace($env:ECHO_KVM_TEXT, '([+^%~(){}\\[\\]])', '{$1}'); " +
          "[System.Windows.Forms.SendKeys]::SendWait($esc)";
      }

      const fullCmd =
        action === "edit"
          ? body
          : `Add-Type -TypeDefinition @'\n${_WIN_INPUT_CS}\n'@ -ErrorAction Stop; ${body}`;
      const res = await runCmd(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", fullCmd],
        envExtra,
      );
      return res.ok ? { ok: true, action } : { ok: false, action, error: res.error };
    }

    if (platform === "linux") {
      if (action === "move") {
        const res = await runCmd("xdotool", ["mousemove", String(px), String(py)]);
        if (res.ok) return { ok: true, action };
        const ydo = await runCmd("ydotool", ["mousemove", "--absolute", "-x", String(px), "-y", String(py)]);
        return ydo.ok ? { ok: true, action } : { ok: false, action, error: "input_injector_unavailable" };
      }
      if (action === "click" || action === "tap") {
        const btn = evt.button === "right" ? "3" : "1";
        const res = await runCmd("xdotool", ["click", btn]);
        return res.ok ? { ok: true, action } : { ok: false, action, error: "input_injector_unavailable" };
      }
      if (action === "scroll") {
        const dy = Number(evt.deltaY ?? evt.dy ?? 0);
        const btn = dy < 0 ? "4" : "5";
        const res = await runCmd("xdotool", ["click", btn]);
        return res.ok ? { ok: true, action } : { ok: false, action, error: "input_injector_unavailable" };
      }
      if (action === "key") {
        const mapped = LINUX_KEY_ALLOWLIST[String(evt.key || "")];
        if (!mapped) return { ok: false, error: "disallowed_kvm_key" };
        const res = await runCmd("xdotool", ["key", mapped]);
        return res.ok ? { ok: true, action } : { ok: false, action, error: "input_injector_unavailable" };
      }
      if (action === "edit") {
        const rawText = String(evt.text || "").slice(0, 500);
        if (!rawText) return { ok: false, error: "empty_edit_text" };
        const res = await runCmd("xdotool", ["type", "--clearmodifiers", "--", rawText]);
        return res.ok ? { ok: true, action } : { ok: false, action, error: "input_injector_unavailable" };
      }
    }

    return { ok: false, error: "input_injector_unsupported_platform" };
  };

  return { inject };
}

export function createLanKvmBridge(options = {}) {
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : null;
  const injectEvent = typeof options.injectEvent === "function" ? options.injectEvent : null;
  let server = null;
  let serverHost = String(options.host || "127.0.0.1");
  let serverPort = null;
  let serverToken = "";
  let peer = null;
  const receivedEvents = [];

  const getState = () => {
    const localAddresses = getLocalLanAddresses();
    const primaryHost = serverHost === "0.0.0.0" ? localAddresses[0] : serverHost;
    return {
      serverRunning: Boolean(server),
      serverHost,
      serverPort,
      localAddresses,
      tokenPreview: serverToken ? `${serverToken.slice(0, 4)}…` : "",
      serverToken: serverRunningToken(),
      pairingUri:
        server && serverPort
          ? `echo-kvm://${primaryHost}:${serverPort}?token=${serverToken}`
          : "",
      peer: peer ? { host: peer.host, port: peer.port, name: peer.name } : null,
      receivedCount: receivedEvents.length,
      recentEvents: receivedEvents.slice(0, 10),
    };
  };

  function serverRunningToken() {
    return server ? serverToken : "";
  }

  const startServer = async (opts = {}) => {
    if (server) {
      return { ok: true, ...getState() };
    }
    const listenHost = String(opts.host || options.host || "127.0.0.1").trim();
    if (!isAllowedLanHost(listenHost) && listenHost !== "0.0.0.0") {
      return { ok: false, error: "disallowed_listen_host" };
    }
    const listenPort = Number.isInteger(opts.port) ? opts.port : 0;
    serverToken = String(opts.token || crypto.randomBytes(12).toString("hex"));
    serverHost = listenHost;

    server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/kvm/status") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            host: serverHost,
            port: serverPort,
            receivedCount: receivedEvents.length,
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/kvm/event") {
        const hdrToken = req.headers["x-echo-kvm-token"];
        if (!_safeTokenEquals(serverToken, Array.isArray(hdrToken) ? hdrToken[0] : hdrToken)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          if (body.length < 16 * 1024) body += chunk.toString("utf8");
        });
        req.on("end", () => {
          try {
            const parsed = JSON.parse(body || "{}");
            const action = String(parsed.action || "");
            if (!ALLOWED_KVM_ACTIONS.has(action)) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: "unsupported_kvm_action" }));
              return;
            }
            const entry = { ...parsed, action, receivedAt: Date.now() };
            receivedEvents.unshift(entry);
            if (receivedEvents.length > 50) receivedEvents.length = 50;
            onEvent?.(entry);
            if (injectEvent && action !== "clipboard") {
              void Promise.resolve(injectEvent(entry)).catch(() => {});
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
          } catch {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "invalid_json" }));
          }
        });
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "not_found" }));
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(listenPort, serverHost, () => {
        const addr = server.address();
        serverPort = typeof addr === "object" && addr ? addr.port : listenPort;
        resolve();
      });
    });
    return { ok: true, ...getState() };
  };

  const stopServer = async () => {
    if (!server) return { ok: true, serverRunning: false };
    const s = server;
    server = null;
    serverPort = null;
    await new Promise((resolve) => s.close(() => resolve()));
    return { ok: true, serverRunning: false };
  };

  const connectPeer = (opts = {}) => {
    const host = String(opts.host || "").trim();
    const port = Number(opts.port);
    const token = String(opts.token || "").trim();
    const name = String(opts.name || host || "LAN Peer").trim().slice(0, 64);
    if (!isAllowedLanHost(host)) {
      return { ok: false, error: "disallowed_non_lan_host" };
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: "invalid_port" };
    }
    if (!token) {
      return { ok: false, error: "missing_kvm_token" };
    }
    peer = { host, port, token, name };
    return { ok: true, ...getState() };
  };

  const disconnect = () => {
    peer = null;
    return { ok: true, ...getState() };
  };

  const sendEvent = (evt = {}) => {
    if (!peer) {
      return Promise.resolve({ ok: false, error: "no_kvm_peer_connected" });
    }
    const action = String(evt.action || "");
    if (!ALLOWED_KVM_ACTIONS.has(action)) {
      return Promise.resolve({ ok: false, error: "unsupported_kvm_action" });
    }
    const payload = Buffer.from(JSON.stringify({ ...evt, action, sentAt: Date.now() }), "utf8");
    return new Promise((resolve) => {
      const req = http.request(
        {
          hostname: peer.host,
          port: peer.port,
          path: "/kvm/event",
          method: "POST",
          timeout: 1500,
          headers: {
            "Content-Type": "application/json",
            "Content-Length": payload.length,
            "X-Echo-Kvm-Token": peer.token,
          },
        },
        (res) => {
          res.resume();
          const code = res.statusCode ?? 0;
          resolve({ ok: code >= 200 && code < 400, statusCode: code });
        },
      );
      req.on("timeout", () => {
        req.destroy();
        resolve({ ok: false, error: "timeout" });
      });
      req.on("error", (err) => {
        resolve({ ok: false, error: err.message });
      });
      req.end(payload);
    });
  };

  const pingPeer = (opts = {}) => {
    const host = String(opts.host || peer?.host || "").trim();
    const port = Number(opts.port || peer?.port);
    if (!isAllowedLanHost(host)) {
      return Promise.resolve({ ok: false, error: "disallowed_non_lan_host" });
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return Promise.resolve({ ok: false, error: "invalid_port" });
    }
    return new Promise((resolve) => {
      const req = http.request(
        {
          hostname: host,
          port,
          path: "/kvm/status",
          method: "GET",
          timeout: 1500,
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => {
            if (body.length < 8192) body += chunk.toString("utf8");
          });
          res.on("end", () => {
            const code = res.statusCode ?? 0;
            let data = null;
            try {
              data = JSON.parse(body || "null");
            } catch {
              data = null;
            }
            resolve({ ok: code >= 200 && code < 400, statusCode: code, data });
          });
        },
      );
      req.on("timeout", () => {
        req.destroy();
        resolve({ ok: false, error: "timeout" });
      });
      req.on("error", (err) => {
        resolve({ ok: false, error: err.message });
      });
      req.end();
    });
  };

  return {
    getState,
    startServer,
    stopServer,
    connectPeer,
    disconnect,
    sendEvent,
    pingPeer,
  };
}

export function discoverLocalApps(options = {}) {
  const limit = Number(options.limit || 80);
  const apps = [];
  const seen = new Set();

  if (process.platform === "win32") {
    const startDirs = options.searchDirs || [
      path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows", "Start Menu", "Programs"),
      path.join(os.homedir(), "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs"),
    ];
    const walk = (dir) => {
      if (apps.length >= limit || !dir || !fs.existsSync(dir)) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (apps.length >= limit) break;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(full);
        } else if (/\.lnk$/i.test(e.name)) {
          const id = e.name.replace(/\.lnk$/i, "");
          if (seen.has(id.toLowerCase()) || /uninstall/i.test(id)) continue;
          seen.add(id.toLowerCase());
          apps.push({
            id: full,
            name: id,
            icon: "",
            categories: ["Desktop"],
            source: "start-menu",
          });
        }
      }
    };
    for (const d of startDirs) walk(d);
    return apps;
  }

  const desktopDirs = options.searchDirs || [
    "/usr/share/applications",
    path.join(os.homedir(), ".local", "share", "applications"),
  ];
  for (const dir of desktopDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of entries) {
      if (apps.length >= limit) break;
      if (!file.endsWith(".desktop")) continue;
      const full = path.join(dir, file);
      let raw = "";
      try {
        raw = fs.readFileSync(full, "utf8");
      } catch {
        continue;
      }
      if (/^NoDisplay=true$/m.test(raw)) continue;
      const nameMatch = /^Name=(.+)$/m.exec(raw);
      const name = nameMatch ? nameMatch[1].trim() : file.replace(/\.desktop$/, "");
      if (seen.has(file)) continue;
      seen.add(file);
      apps.push({
        id: full,
        name,
        icon: "",
        categories: ["Linux"],
        source: "desktop-entry",
      });
    }
  }
  return apps;
}

export { probeBackendHealth };

// echo-sdk resolves both fields from its own window registry. Unlike Electron
// it has no senderFrame, so owner IPC requires the packaged app's main window
// and the native bridge's default app-only origin policy.
export function isDesktopOwnerSender(event, win, { devUrl, allowDevOrigin, extraArgs = [], rendererOrigin }) {
  if (devUrl || allowDevOrigin || extraArgs.some((arg) => /^--?allow-dev-origin(?:=|$)/i.test(arg))) {
    return false;
  }
  if (!win?.webContents || win.id == null || event?.sender !== win.webContents ||
      event.windowId !== win.id) return false;
  if ("senderFrame" in event || "mainFrame" in event.sender) {
    return Boolean(event.senderFrame && event.senderFrame === event.sender.mainFrame &&
      event.senderFrame.url?.startsWith((rendererOrigin || "app://app") + "/"));
  }
  return true;
}

/**
 * Launch an Echo desktop app directly on Chromium 159 `echo_shell` (zero Electron).
 */
export async function launchEchoShellApp(options = {}) {
  const {
    appName = "Echo Desktop",
    appVersion = "0.3.0",
    distDir,
    devUrl = "",
    backendBaseURL = process.env.ECHO_BACKEND_URL || "http://127.0.0.1:8310",
    width = 1280,
    height = 820,
    frame = true,
    allowDevOrigin = process.env.ECHO_ALLOW_DEV_ORIGIN || "",
    ozonePlatform = process.env.OZONE_PLATFORM || "",
    extraArgs = [],
    smoke = false,
    smokeTimeoutMs = 45000,
    userDataDir = "",
    exePath = "",
    searchRoots = [],
    autoStartBackend = false,
    backendCommand = "",
    backendArgs = [],
    desktopDir = "",
  } = options;

  if (!distDir || !fs.existsSync(distDir)) {
    throw new Error(`distDir does not exist: ${distDir}`);
  }

  const resolvedExe = resolveEchoShellExecutable({
    exePath: exePath || undefined,
    searchRoots,
  });
  if (!resolvedExe) {
    throw new Error(
      "echo_shell executable not found. Extract echo-runtime-linux-x64.tar.xz or echo-runtime-win-x64.7z into echo-chromium/dist/ or set ECHO_SHELL_EXE.",
    );
  }

  const effectiveUserDataDir =
    userDataDir ||
    path.join(
      os.tmpdir(),
      `echo-shell-profile-${appName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    );
  fs.mkdirSync(effectiveUserDataDir, { recursive: true });

  const sdkUrl = resolveEchoSdkUrl();
  const {
    app,
    BrowserWindow,
    ipcMain: nativeIPC,
    dialog,
    Tray,
    protocol,
    globalShortcut,
  } = await import(sdkUrl);
  let globalShortcutRegistered = false;
  const pendingInvokes = new Set();
  const ipcMain = {
    on: nativeIPC.on.bind(nativeIPC),
    handle(channel, handler) {
      nativeIPC.handle(channel, (...args) => {
        const pending = Promise.resolve().then(() => handler(...args));
        pendingInvokes.add(pending);
        return pending.finally(() => pendingInvokes.delete(pending));
      });
    },
  };

  let win = null;
  let companionWin = null;
  let companionEnabled = false;
  let companionCovered = false;
  let voicePillWin = null;
  let tvHomeRegion = null;
  let tray = null;
  let managedBackendChild = null;
  let assets = null;
  const nativeOverlay = !smoke
    ? createNativeOverlayHost({ directory: effectiveUserDataDir, searchRoots })
    : null;
  const nativeModules = loadNativeSystemModules();
  const nativeShell = process.env.ECHO_NATIVE_SHELL === "1";
  const echoBrowser = createEchoBrowserController({
    searchRoots,
    userDataDir: effectiveUserDataDir,
  });
  const nativePlayer = nativeModules.nativePlayer
    ? nativeModules.nativePlayer.createNativePlayerController()
    : null;
  const windowsSystem =
    process.platform === "win32" ? createWindowsSystemFallback() : null;
  const clipboardManager = createClipboardManager({
    onSync: async (text) =>
      _postJsonWithTimeout(`${backendBaseURL.replace(/\/+$/, "")}/api/continuity/clipboard`, {
        source_device: "desktop",
        text,
      }),
  });
  const timeMachine = createLocalTimeMachine();
  const kvmInjector = createLanKvmInputInjector();
  const lanKvm = createLanKvmBridge({
    injectEvent: (evt) => kvmInjector.inject(evt),
    onEvent: (evt) => {
      if (evt.action === "clipboard" && typeof evt.text === "string") {
        void writeClipboardSafe(evt.text);
        clipboardManager.record(evt.text, "lan-kvm");
      }
    },
  });
  const notificationLedger = createNotificationLedger();
  const autoUpdater = createEchoAutoUpdater({
    appName,
    appVersion,
    feedUrl: process.env.ECHO_UPDATE_FEED_URL || "",
    onEvent: (channel, payload) => {
      try {
        win?.webContents?.send?.(channel, payload);
      } catch {}
    },
  });

  let shutdown = Promise.resolve();
  const stopBackend = () => {
    const child = managedBackendChild;
    managedBackendChild = null;
    if (child) shutdown = shutdownManagedBackend(child);
    return shutdown;
  };

  const entryURL = () => devUrl || (assets?.origin || "app://app") + "/index.html";
  const companionUrl = () => entryURL().replace(/#.*$/, "") + "#/companion";
  const voicePillUrl = (autoStart = true) =>
    entryURL().replace(/#.*$/, "") + "#/voice-pill" + (autoStart ? "?autoStart=1" : "");
  let quitting;
  const quitShell = () => (quitting ??= (async () => {
    try {
      nativeOverlay?.stop();
      // Let the SDK finish pending renderer replies (for instance a system
      // status probe) before it closes the native transport.
      if (pendingInvokes.size) await Promise.allSettled([...pendingInvokes]);
      await new Promise((resolve) => setImmediate(resolve));
      await app.quit();
    } finally {
      await assets?.close();
    }
  })());

  const ensureCompanionWindow = async (enabled) => {
    companionEnabled = Boolean(enabled);
    if (companionEnabled) {
      if (!companionWin) {
        companionWin = new BrowserWindow({
          width: 320,
          height: 320,
          title: `${appName} Companion`,
          frame: false,
          transparent: true,
          skipTaskbar: true,
          alwaysOnTop: true,
          resizable: false,
          backgroundColor: "#00000000",
        });
        companionWin.on("closed", () => {
          companionWin = null;
          companionEnabled = false;
        });
        await companionWin.loadURL(companionUrl());
      } else {
        await companionWin.show();
      }
    } else if (companionWin) {
      const target = companionWin;
      companionWin = null;
      await target.close().catch(() => {});
    }
    return companionEnabled;
  };

  const openVoicePillWindow = async (opts = {}) => {
    const autoStart = opts?.autoStart !== false;
    if (!voicePillWin) {
      voicePillWin = new BrowserWindow(buildVoicePillWindowOptions(appName));
      voicePillWin.on("closed", () => {
        voicePillWin = null;
      });
      await voicePillWin.loadURL(voicePillUrl(autoStart));
      await voicePillWin.show?.();
    } else {
      await voicePillWin.show?.();
      voicePillWin.focus?.();
      if (autoStart) {
        voicePillWin.webContents?.send?.("shell:open-voice-pill", { autoStart: true });
      }
    }
    return {
      ok: true,
      open: true,
      windowId: voicePillWin?.id ?? null,
      runtime: "echo-shell",
    };
  };

  const closeVoicePillWindow = async () => {
    if (voicePillWin) {
      const target = voicePillWin;
      voicePillWin = null;
      await target.close().catch(() => {});
    }
    return { ok: true, open: false, runtime: "echo-shell" };
  };

  const toggleVoicePillWindow = async (opts = {}) =>
    voicePillWin ? closeVoicePillWindow() : openVoicePillWindow(opts);

  const focusMainWindow = (route = null) => {
    try {
      win?.show?.();
      win?.focus?.();
      if (route) {
        win?.webContents?.send?.("shell:focus-main-window", { route });
      }
    } catch {}
    return { ok: true, runtime: "echo-shell" };
  };

  ipcMain.handle("app:getVersion", async () => appVersion);
  ipcMain.handle("app:getPlatform", async () => process.platform);
  ipcMain.handle("app:openExternal", async (_evt, url) => openExternalSafe(url));
  ipcMain.handle("echo:version", async () => ({
    appName,
    appVersion,
    runtime: "echo-shell",
    node: process.version,
  }));

  ipcMain.handle("backend:getBaseURL", async () => backendBaseURL);
  ipcMain.handle("backend:getStatus", async () => {
    const probe = await probeBackendHealth(backendBaseURL, 1200);
    return {
      running: probe.running,
      healthy: probe.healthy,
      statusCode: probe.statusCode,
      baseURL: backendBaseURL,
      managed: Boolean(managedBackendChild),
      runtime: "echo-shell",
    };
  });
  ipcMain.handle("backend:restart", async () => {
    if (!managedBackendChild) {
      return {
        ok: false,
        reason:
          "backend runs externally in dev or external-server mode; restart is only available for owned backends",
        runtime: "echo-shell",
      };
    }
    return {
      ok: false,
      reason: "managed_backend_restart_not_configured",
      runtime: "echo-shell",
    };
  });
  ipcMain.handle("backend:ensureOptionalDeps", async () => ({
    ok: false,
    reason: "optional deps are managed by host runtime in echo-shell",
    runtime: "echo-shell",
  }));
  ipcMain.handle("auth:desktopOwnerLogin", async (event) => {
    if (!isDesktopOwnerSender(event, win, { devUrl, allowDevOrigin, extraArgs, rendererOrigin: assets?.origin })) {
      return { ok: false, reason: "forbidden" };
    }
    return loginManagedDesktopOwner(managedBackendChild, backendBaseURL);
  });
  ipcMain.on("app:check-for-update", () => {
    void autoUpdater.checkForUpdates();
  });
  ipcMain.on("app:install-update", () => {
    void autoUpdater.installUpdate();
  });
  ipcMain.handle("updates:checkAppUpdate", async () => autoUpdater.checkForUpdates());
  ipcMain.handle("updates:getAppUpdateState", async () => autoUpdater.getState());
  ipcMain.on("bridge:setActiveTab", () => {});

  ipcMain.handle("dialog:open", async (_evt, opts) =>
    dialog.showOpenDialog(win, opts || {}),
  );
  ipcMain.handle("dialog:save", async (_evt, opts) =>
    dialog.showSaveDialog(win, opts || {}),
  );
  ipcMain.handle("clipboard:writeText", async (_evt, text) => {
    const res = await writeClipboardSafe(text);
    if (res?.ok) {
      clipboardManager.record(text, "write");
    }
    return res;
  });
  ipcMain.handle("clipboard:readText", async () => {
    const text = await readClipboardSafe();
    clipboardManager.record(text, "read");
    return text;
  });
  ipcMain.handle("clipboard:getHistory", async () => clipboardManager.getHistory());
  ipcMain.handle("clipboard:getAutoSyncState", async () => clipboardManager.getState());
  ipcMain.handle("clipboard:setAutoSync", async (_evt, enabled) =>
    clipboardManager.setAutoSync(Boolean(enabled)),
  );
  ipcMain.handle("clipboard:clearHistory", async () => clipboardManager.clearHistory());
  const triggerQuickAsk = () => {
    try {
      win?.show?.();
      win?.focus?.();
      win?.webContents?.send?.("shell:open-quick-ask");
    } catch {}
    return { ok: true };
  };
  ipcMain.handle("shell:openQuickAsk", async () => triggerQuickAsk());
  ipcMain.handle("shell:openVoicePill", async (_evt, opts) =>
    openVoicePillWindow(opts || {}),
  );
  ipcMain.handle("shell:closeVoicePill", async () => closeVoicePillWindow());
  ipcMain.handle("shell:toggleVoicePill", async (_evt, opts) =>
    toggleVoicePillWindow(opts || {}),
  );
  ipcMain.handle("shell:getVoicePillState", async () => ({
    open: Boolean(voicePillWin),
    windowId: voicePillWin?.id ?? null,
    runtime: "echo-shell",
  }));
  ipcMain.handle("shell:focusMainWindow", async (_evt, opts) =>
    focusMainWindow(opts?.route ?? null),
  );
  ipcMain.handle("shell:getCapabilityPosture", async () =>
    buildShellCapabilityPosture({
      platform: process.platform,
      arch: process.arch,
      nativeShell,
      clipboardState: clipboardManager.getState(),
      kvmState: lanKvm.getState(),
      trayActive: Boolean(tray),
      hasEchoBrowserPipe: Boolean(_defaultEgoPipeName()),
      mediaPipeline: probeNativeMediaTooling(),
      globalShortcutRegistered,
    }),
  );
  ipcMain.handle("shell:windowControl", async (_evt, payload) => {
    const parsed = normalizeWindowControlAction(payload);
    if (!parsed.ok) return parsed;
    if (!win) return { ok: false, error: "window_not_ready" };
    if (parsed.action === "focus") {
      win.focus?.();
      return { ok: true, action: "focus" };
    }
    if (parsed.action === "alwaysOnTop") {
      win.setAlwaysOnTop?.(parsed.enabled);
      return { ok: true, action: "alwaysOnTop", enabled: parsed.enabled };
    }
    if (parsed.action === "snap") {
      if (parsed.zone === "maximize") win.maximize?.();
      else if (parsed.zone === "restore") win.restore?.();
      else if (parsed.zone === "minimize") win.minimize?.();
      else if (win.getBounds && win.setBounds) {
        const cur = win.getBounds();
        const scrW = Number(cur?.width || 1280);
        const scrH = Number(cur?.height || 800);
        const halfW = Math.floor(scrW / 2);
        win.setBounds(
          parsed.zone === "left"
            ? { x: 0, y: 0, width: halfW, height: scrH }
            : { x: halfW, y: 0, width: scrW - halfW, height: scrH },
        );
      }
      return { ok: true, action: "snap", zone: parsed.zone };
    }
    if (parsed.action === "bounds" && win.setBounds) {
      const cur = win.getBounds ? win.getBounds() : {};
      win.setBounds({ ...cur, ...parsed.bounds });
      return { ok: true, action: "bounds", bounds: win.getBounds?.() || parsed.bounds };
    }
    return { ok: true, action: parsed.action };
  });
  ipcMain.handle("desktop:listItems", async () =>
    listLocalDesktopItems(desktopDir || undefined),
  );
  ipcMain.handle("desktop:searchFiles", async (_evt, query, opts) =>
    searchLocalFiles(query, opts || {}),
  );
  ipcMain.handle("desktop:openItem", async (_evt, targetPath) =>
    openPathWithinHome(targetPath),
  );
  ipcMain.handle("desktop:revealItem", async (_evt, targetPath) =>
    revealPathWithinHome(targetPath),
  );
  ipcMain.handle("desktop:trashItem", async (_evt, targetPath) =>
    trashDirectDesktopItem(
      targetPath,
      desktopDir || path.join(os.homedir(), "Desktop"),
    ),
  );
  ipcMain.handle("desktop:getAutomationPermissions", async () => ({
    ok: true,
    runtime: "echo-shell",
    platform: process.platform,
    accessibility: true,
    screenRecording: true,
  }));
  ipcMain.handle("desktop:openAutomationPermission", async () => ({
    ok: true,
    runtime: "echo-shell",
  }));
  ipcMain.handle("desktop:readFilePreview", async (_evt, targetPath, opts) =>
    readLocalFilePreview(targetPath, opts || {}),
  );
  ipcMain.handle("timeMachine:createSnapshot", async (_evt, targetDir, label) =>
    timeMachine.createSnapshot(targetDir, label),
  );
  ipcMain.handle("timeMachine:listSnapshots", async (_evt, targetDir) =>
    timeMachine.listSnapshots(targetDir),
  );
  ipcMain.handle("timeMachine:restoreSnapshot", async (_evt, snapshotId) =>
    timeMachine.restoreSnapshot(snapshotId),
  );
  ipcMain.handle("timeMachine:deleteSnapshot", async (_evt, snapshotId) =>
    timeMachine.deleteSnapshot(snapshotId),
  );
  ipcMain.handle("kvm:getState", async () => lanKvm.getState());
  ipcMain.handle("kvm:startServer", async (_evt, opts) => lanKvm.startServer(opts || {}));
  ipcMain.handle("kvm:stopServer", async () => lanKvm.stopServer());
  ipcMain.handle("kvm:connectPeer", async (_evt, opts) => lanKvm.connectPeer(opts || {}));
  ipcMain.handle("kvm:disconnect", async () => lanKvm.disconnect());
  ipcMain.handle("kvm:sendEvent", async (_evt, evt) => lanKvm.sendEvent(evt || {}));
  ipcMain.handle("kvm:pingPeer", async (_evt, opts) => lanKvm.pingPeer(opts || {}));
  ipcMain.handle("desktop:getSystemInfo", async () => ({
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    freeMemMB: Math.round(os.freemem() / 1048576),
    runtime: "echo-shell",
    nodeVersion: process.version,
  }));

  ipcMain.handle("window:isFullScreen", async () => false);
  ipcMain.handle("window:getScreenBounds", async () => win.getBounds());
  ipcMain.handle("window:setDeviceBounds", async (_evt, mode) => ({
    ok: true,
    mode: mode || "desktop",
    runtime: "echo-shell",
  }));
  ipcMain.handle("window:openDevTools", async () => ({
    ok: false,
    reason: "devtools_managed_by_shell",
    runtime: "echo-shell",
  }));
  ipcMain.handle("window:setTitleBarOverlay", async () => ({ ok: true }));
  ipcMain.handle("window:setMousePassthrough", async () => ({ ok: true }));

  ipcMain.handle("echo:window:minimize", async () => win.minimize());
  ipcMain.handle("echo:window:maximize", async () => win.maximize());
  ipcMain.handle("echo:window:restore", async () => win.restore());
  ipcMain.handle("echo:window:close", async () => win.close());

  ipcMain.handle("system:getCapabilities", async () => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.getActionCapabilities();
    }
    const telemetry = collectLinuxCapabilityTelemetry();
    const base = nativeModules.systemActions
      ? {
          runtime: "echo-shell",
          ...nativeModules.systemActions.getSystemActionCapabilities({ nativeShell }),
        }
      : { runtime: "echo-shell", supported: false };
    return {
      ...base,
      ...telemetry,
    };
  });
  ipcMain.handle("system:runAction", async (_evt, action) => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.runAction(action);
    }
    return nativeModules.systemActions
      ? nativeModules.systemActions.runSystemAction(action, { nativeShell })
      : { ok: false, error: "system_actions_unavailable" };
  });
  ipcMain.handle("nativeGlass:getCapabilities", async () => ({
    runtime: "echo-shell",
    supported: false,
  }));
  ipcMain.handle("updates:getCapabilities", async () =>
    nativeModules.systemUpdate
      ? {
          runtime: "echo-shell",
          ...nativeModules.systemUpdate.getSystemUpdateCapabilities({ nativeShell }),
        }
      : { runtime: "echo-shell", supported: false },
  );
  ipcMain.handle("updates:getStatus", async () =>
    nativeModules.systemUpdate
      ? nativeModules.systemUpdate.getSystemUpdateStatus({ nativeShell })
      : { schema: 1, state: "unavailable", error: "system_update_unavailable" },
  );
  ipcMain.handle("updates:apply", async () =>
    nativeModules.systemUpdate
      ? nativeModules.systemUpdate.applySystemUpdate({ nativeShell })
      : { ok: false, error: "system_update_unavailable" },
  );

  ipcMain.handle("controls:getState", async () => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.getControlState();
    }
    return nativeModules.systemControls
      ? nativeModules.systemControls.getSystemControlState({ nativeShell })
      : { capabilities: { nativeShell: false } };
  });
  ipcMain.handle("controls:setWifiEnabled", async (_evt, enabled) => {
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.setWifiEnabled(enabled, { nativeShell });
  });
  ipcMain.handle("controls:setBluetoothEnabled", async (_evt, enabled) => {
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.setBluetoothEnabled(enabled, { nativeShell });
  });
  ipcMain.handle("controls:setAudioVolume", async (_evt, percentage) => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.setAudioVolume(percentage);
    }
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.setAudioVolume(percentage, { nativeShell });
  });
  ipcMain.handle("controls:setAudioMuted", async (_evt, muted) => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.setAudioMuted(muted);
    }
    return { ok: false, error: "mute_unavailable_on_platform" };
  });
  ipcMain.handle("controls:setDisplayBrightness", async (_evt, percentage) => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.setDisplayBrightness(percentage);
    }
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.setDisplayBrightness(percentage, { nativeShell });
  });
  ipcMain.handle("controls:listAudioSinks", async () => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.listAudioSinks();
    }
    return nativeModules.systemControls
      ? nativeModules.systemControls.listAudioSinks({ nativeShell })
      : { ok: false, sinks: [], error: "controls_unavailable" };
  });
  ipcMain.handle("controls:setDefaultAudioSink", async (_evt, sinkId) => {
    if (process.platform === "win32" && windowsSystem) {
      return windowsSystem.setDefaultAudioSink(sinkId);
    }
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.setDefaultAudioSink(sinkId, { nativeShell });
  });
  ipcMain.handle("controls:sendCecAction", async (_evt, action) => {
    if (!nativeModules.systemControls) return { ok: false, error: "controls_unavailable" };
    return nativeModules.systemControls.sendCecAction(action, { nativeShell });
  });

  ipcMain.handle("notifications:getCapabilities", async () => ({
    runtime: "echo-shell",
    supported: process.platform === "win32" || process.platform === "linux",
    nativeToast: process.platform === "win32" || process.platform === "linux",
  }));
  ipcMain.handle("notifications:isSupported", async () =>
    process.platform === "win32" || process.platform === "linux",
  );
  ipcMain.handle("notifications:list", async () => notificationLedger.list());
  ipcMain.handle("notifications:close", async (_evt, id) =>
    notificationLedger.close(id),
  );
  ipcMain.handle("notifications:clear", async () => notificationLedger.clear());
  ipcMain.handle("notifications:show", async (_evt, payload) => {
    const item = notificationLedger.add(payload);
    const dispatchRes = await sendNativeNotification(item);
    return { ...item, ...dispatchRes };
  });
  ipcMain.handle("nativePlayer:getCapabilities", async () =>
    nativePlayer
      ? nativePlayer.getCapabilities()
      : { runtime: "echo-shell", available: false },
  );
  ipcMain.handle("nativePlayer:launch", async (_evt, opts) =>
    nativePlayer ? nativePlayer.launch(opts) : { ok: false, error: "native_player_unavailable" },
  );
  ipcMain.handle("nativePlayer:command", async (_evt, action, value) =>
    nativePlayer ? nativePlayer.command(action, value) : { ok: false, error: "native_player_unavailable" },
  );
  ipcMain.handle("nativePlayer:getStatus", async () =>
    nativePlayer ? nativePlayer.getStatus() : { running: false },
  );
  ipcMain.handle("nativePlayer:screenshot", async () =>
    nativePlayer ? nativePlayer.screenshot() : { ok: false, error: "native_player_unavailable" },
  );
  ipcMain.handle("nativePlayer:stop", async () =>
    nativePlayer ? nativePlayer.stop() : { ok: true, running: false },
  );
  ipcMain.handle("echoBrowser:getStatus", async () => echoBrowser.getStatus());
  ipcMain.handle("echoBrowser:launch", async (_evt, opts) => echoBrowser.launch(opts));
  ipcMain.handle("echoBrowser:stop", async () => echoBrowser.stop());
  ipcMain.handle("echoBrowser:listTabs", async () => echoBrowser.listLiveTabs());
  ipcMain.handle("echoBrowser:captureSnapshot", async (_evt, opts) =>
    echoBrowser.captureInteractiveSnapshot(opts || {}),
  );
  ipcMain.handle("echoBrowser:startRecording", async (_evt, opts) =>
    echoBrowser.startRecording(opts || {}),
  );
  ipcMain.handle("echoBrowser:recordStep", async (_evt, step) =>
    echoBrowser.recordStep(step || {}),
  );
  ipcMain.handle("echoBrowser:stopRecording", async () => echoBrowser.stopRecording());
  ipcMain.handle("echoBrowser:listRecordings", async () => echoBrowser.listRecordings());
  ipcMain.handle("windows:getCapabilities", async () => ({
    runtime: "echo-shell",
    supported: false,
  }));
  ipcMain.handle("apps:list", async () => discoverLocalApps());
  ipcMain.handle("apps:launch", async (_evt, appId) => {
    const apps = discoverLocalApps();
    const match = apps.find((a) => a.id === appId || a.name === appId);
    if (!match || !fs.existsSync(match.id)) {
      return { ok: false, error: "app_not_found" };
    }
    return new Promise((resolve) => {
      const cmd = process.platform === "win32" ? "cmd.exe" : "xdg-open";
      const args = process.platform === "win32" ? ["/c", "start", "", match.id] : [match.id];
      execFile(cmd, args, (err) => {
        resolve(err ? { ok: false, error: err.message } : { ok: true });
      });
    });
  });
  ipcMain.handle("desktopCompanion:getEnabled", async () => companionEnabled);
  ipcMain.handle("desktopCompanion:setEnabled", async (_evt, enabled) => {
    const ok = await ensureCompanionWindow(Boolean(enabled));
    return { enabled: ok, supported: true, runtime: "echo-shell" };
  });
  ipcMain.handle("desktopCompanion:setCovered", async (_evt, covered) => {
    companionCovered = Boolean(covered);
    return { covered: companionCovered, supported: true, runtime: "echo-shell" };
  });
  ipcMain.handle("desktopCompanion:setTVHomeRegion", async (_evt, region) => {
    tvHomeRegion = region || null;
    return { ok: true, region: tvHomeRegion, runtime: "echo-shell" };
  });
  ipcMain.handle("desktopCompanion:getState", async () => ({
    enabled: companionEnabled,
    covered: companionCovered,
    supported: true,
    windowId: companionWin?.id ?? null,
    tvHomeRegion,
    runtime: "echo-shell",
  }));
  ipcMain.handle("desktopCompanion:refresh", async () => {
    if (companionWin) {
      await companionWin.loadURL(companionUrl());
    }
    return { ok: true, enabled: companionEnabled };
  });
  ipcMain.handle("pet:start", async () => {
    const ok = await ensureCompanionWindow(true);
    return { ok, running: ok, runtime: "echo-shell" };
  });
  ipcMain.handle("pet:stop", async () => {
    await ensureCompanionWindow(false);
    return { ok: true, running: false, runtime: "echo-shell" };
  });
  ipcMain.handle("pet:isRunning", async () => companionEnabled);
  ipcMain.handle("pet:sendEvent", async (_evt, state) => {
    if (companionWin && typeof companionWin.webContents?.executeJavaScript === "function") {
      const payloadJson = JSON.stringify({
        mood: state === "waiting_user" ? "waiting" : String(state || "idle"),
        event: String(state || "idle"),
      });
      await companionWin.webContents
        .executeJavaScript(
          `window.dispatchEvent(new CustomEvent("echo:pet-agent-mood", { detail: ${payloadJson} }))`,
        )
        .catch(() => {});
    }
    return {
      ok: true,
      running: companionEnabled,
      state: String(state || "idle"),
      runtime: "echo-shell",
    };
  });
  ipcMain.handle("pet:sendRaw", async (_evt, type, extra) => ({
    ok: true,
    running: companionEnabled,
    type: String(type || ""),
    extra: extra ?? null,
    runtime: "echo-shell",
  }));

  const effectiveAllowDevOrigin = (() => {
    if (allowDevOrigin) return allowDevOrigin;
    if (!devUrl) return "";
    try {
      const parsed = new URL(devUrl);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
      ) {
        return parsed.origin;
      }
      return "localhost";
    } catch {
      return "localhost";
    }
  })();

  try {
    nativeOverlay?.start();
    if (autoStartBackend) {
      if (!backendCommand) throw new Error("Missing managed backend command");
      if (!devUrl && process.env.ECHO_DESKTOP === "1" && !process.env.ECHO_BACKEND_URL) {
        // The native shell has no permission delegate for app: -> loopback
        // fetch. Keep untrusted API responses off the privileged UI origin.
        if (allowDevOrigin || process.env.ECHO_SHELL_EXTRA_ARGS?.trim() || extraArgs.length) {
          throw new Error("Managed desktop cannot accept custom shell arguments or origins");
        }
        const { startDesktopAssets } = require("./desktop-assets.cjs");
        assets = await startDesktopAssets({
          distDir, userDataDir: effectiveUserDataDir, excludePort: new URL(backendBaseURL).port,
        });
      }
      managedBackendChild = await startManagedBackend({
        command: backendCommand, args: backendArgs, baseURL: backendBaseURL,
        rendererOrigin: assets?.origin,
      });
      if (assets && !managedBackendChild) throw new Error("Desktop gateway port is already in use");
      managedBackendChild?.once("exit", () => { managedBackendChild = null; });
    }
    await app.whenReady({
      exePath: resolvedExe,
      appRoot: distDir,
      userDataDir: effectiveUserDataDir,
      allowDevOrigin: assets?.origin || effectiveAllowDevOrigin,
      ozonePlatform,
      extraArgs,
    });
    await app.setQuitOnAllWindowsClosed(false);
    await protocol.registerAppRoot(distDir);
    win = new BrowserWindow({
      width,
      height,
      title: appName,
      frame,
      show: !smoke || process.env.ECHO_SHELL_SHOW_SMOKE === "1",
      backgroundColor: "#090a0c",
    });
  } catch (error) {
    nativeOverlay?.stop();
    await stopBackend();
    await quitShell().catch(() => {});
    throw error;
  }

  if (process.env.ECHO_RENDERER_READY_FILE) {
    const readyFilePath = process.env.ECHO_RENDERER_READY_FILE;
    win.webContents.on("did-finish-load", () => {
      try {
        fs.mkdirSync(path.dirname(readyFilePath), { recursive: true });
        fs.writeFileSync(readyFilePath, `runtime=echo-shell\n`, "utf8");
      } catch {}
    });
  }

  if (smoke) {
    try {
      let loadedUrl = "";
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for did-finish-load")),
          smokeTimeoutMs,
        );
        win.webContents.on("did-finish-load", (payload) => {
          clearTimeout(timer);
          loadedUrl = payload?.url || "";
          resolve();
        });
        win.loadURL(entryURL()).catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const report = await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Timed out waiting for renderer window.echo smoke report")),
          smokeTimeoutMs,
        );
        ipcMain.on("echo:smoke:report", (_evt, data) => {
          clearTimeout(timer);
          resolve(data);
        });

        // Only installer tests with an explicit synthetic ID can write a
        // draft. A developer URL or an external gateway never receives one.
        const verifyOwner = Boolean(managedBackendChild && !devUrl);
        const trialId = process.env.ECHO_PACKAGE_SMOKE_DRAFT || "";
        const trialMode = process.env.ECHO_PACKAGE_SMOKE_MODE || "";
        if (trialId && (!verifyOwner || !/^t[A-Za-z0-9_-]{21}$/.test(trialId) ||
            !["create", "read", "isolated"].includes(trialMode))) {
          clearTimeout(timer);
          reject(new Error("Invalid local smoke draft configuration"));
          return;
        }
        const pollScript = `
          async function checkOwnerAndDraft(base) {
            if (!${verifyOwner}) return false;
            const id = ${JSON.stringify(trialId)};
            if (!id) {
              const session = await window.echo.auth.desktopOwnerLogin();
              return Boolean(session?.ok && session.access_token);
            }
            // Use the same sign-in flow and request interceptor as a user.
            // Never pass IPC credentials directly into the task API.
            const isOS = ${JSON.stringify(appName === "Echo OS")};
            let clicked = false;
            let ready = false;
            for (let i = 0; i < 250; i++) {
              const button = document.querySelector('[data-testid="desktop-owner-login"]');
              if (isOS && button && !button.disabled && !clicked) {
                button.click();
                clicked = true;
              }
              const surface = isOS ? '[data-desktop-authenticated="true"]' : '[data-testid="chat-composer"]';
              if (sessionStorage.getItem("echo_auth_token") && document.querySelector(surface)) {
                ready = true;
                break;
              }
              await new Promise(resolve => setTimeout(resolve, 100));
            }
            if (!ready) throw new Error("UI sign-in timed out (clicked=" + clicked + ")");
            const readiness = await fetch(base + "/readyz", { cache: "no-store", redirect: "error" });
            if (!readiness.ok) throw new Error("Desktop not ready: HTTP " + readiness.status);
            const me = await fetch("/api/auth/me", { cache: "no-store", redirect: "error" });
            if (!me.ok || (await me.json()).actor_id !== "local:owner") {
              throw new Error("UI owner check failed: HTTP " + me.status);
            }
            if (isOS) {
              const pending = await fetch("/api/appliance/tv-os/commands/pending", { cache: "no-store", redirect: "error" });
              if (!pending.ok) throw new Error("TV handoff check failed: HTTP " + pending.status);
              if (!document.querySelector('[data-desktop-authenticated="true"]')) {
                throw new Error("Desktop disappeared after sign-in");
              }
            }
            const mode = ${JSON.stringify(trialMode)};
            const url = base + "/api/threads";
            const tasksUrl = "/api/collab/" + id + "/tasks";
            const headers = { "Content-Type": "application/json" };
            const title = "Echo delivery " + id;
            const message = { id, type: "human", content: "Verify " + id };
            const options = { redirect: "error", cache: "no-store" };
            if (mode === "create") {
              const created = await fetch(url, {
                ...options, method: "POST",
                headers,
                body: JSON.stringify({ draft_id: id, values: { title, messages: [message] } }),
              });
              if (!created.ok) throw new Error("Create draft failed: HTTP " + created.status);
              const task = await fetch(tasksUrl, {
                ...options, method: "POST",
                headers,
                body: JSON.stringify({
                  title, description: message.content, run: false,
                  room: { name: title, members: [{ name: "general" }], leaderId: "general" },
                }),
              });
              if (!task.ok) throw new Error("Create task failed: HTTP " + task.status);
            }
            const response = await fetch(url + "/" + id, options);
            if (mode === "isolated") {
              if (response.status !== 404) throw new Error("Expected a clean profile");
              // The thread access guard hides the task list until the user
              // owns the parent thread. Reuse its ID in the clean profile
              // and make sure no detached tasks can reappear there.
              const hidden = await fetch(tasksUrl, options);
              if (hidden.status !== 404) throw new Error("Expected the old task to be hidden");
              const blank = await fetch(url, {
                ...options, method: "POST", headers,
                body: JSON.stringify({ draft_id: id, values: { title: "Fresh " + id, messages: [] } }),
              });
              if (!blank.ok) throw new Error("Create draft failed: HTTP " + blank.status);
              const tasks = await fetch(tasksUrl, options);
              if (!tasks.ok || (await tasks.json()).tasks?.length !== 0) {
                throw new Error("Expected an empty task list in another profile");
              }
              return true;
            }
            if (!response.ok) throw new Error("Read draft failed: HTTP " + response.status);
            const saved = await response.json();
            if (saved.thread_id !== id || saved.values?.title !== title ||
                saved.values?.messages?.[0]?.content !== message.content) {
              throw new Error("Draft contents changed");
            }
            const tasks = await fetch(tasksUrl, options);
            if (!tasks.ok) throw new Error("Read tasks failed: HTTP " + tasks.status);
            const { tasks: rows } = await tasks.json();
            if (rows?.length !== 1 || rows[0].title !== title || !rows[0].id) {
              throw new Error("Task not persisted exactly once");
            }
            return true;
          }
          (function poll(attempt) {
            const root = document.getElementById("root");
            if (root?.childElementCount && window.echo && window.echo.app && typeof window.echo.app.getVersion === "function") {
              Promise.all([
                window.echo.app.getVersion(),
                window.echo.backend.getBaseURL(),
                window.echo.system.getCapabilities(),
                window.echo.systemControls.getState(),
                window.echo.echoBrowser ? window.echo.echoBrowser.getStatus() : Promise.resolve(null),
                window.echo.shell && window.echo.shell.getVoicePillState ? window.echo.shell.getVoicePillState() : Promise.resolve(null),
              ]).then(async ([ver, base, sysCaps, ctrlState, browserStatus, voicePillState]) => {
                if (base !== ${JSON.stringify(backendBaseURL)}) throw new Error("Wrong gateway");
                const managedOrigin = ${JSON.stringify(assets?.origin || "")};
                if (managedOrigin && (location.origin !== managedOrigin ||
                    !document.querySelector('meta[name="echo-desktop"][content="managed"]'))) {
                  throw new Error("Expected the packaged desktop page");
                }
                const ownerReady = await checkOwnerAndDraft(base);
                window.echoIPC.send("echo:smoke:report", {
                  ok: true,
                  ownerReady,
                  uiSessionVerified: ownerReady && ${Boolean(trialId)},
                  rendererOrigin: location.origin,
                  draftCheck: ${JSON.stringify(trialId ? trialMode : null)},
                  href: String(location.href),
                  hasEchoIPC: Boolean(window.echoIPC),
                  hasWindowEcho: Boolean(window.echo),
                  isEchoShell: Boolean(window.echo.isEchoShell),
                  isElectron: Boolean(window.echo.isElectron),
                  backendBaseURL: window.echo.backendBaseURL,
                  ipcBackendBaseURL: base,
                  ipcVersionRoundTrip: ver,
                  rootMounted: Boolean(root.childElementCount),
                  systemCapabilities: sysCaps,
                  systemControlsReady: Boolean(
                    ctrlState &&
                      Object.prototype.hasOwnProperty.call(ctrlState, "nativeShell") &&
                      Object.prototype.hasOwnProperty.call(ctrlState, "wifi"),
                  ),
                  echoBrowserStatus: browserStatus,
                  voicePillBridgeReady: Boolean(
                    window.echo.shell &&
                      typeof window.echo.shell.openVoicePill === "function" &&
                      typeof window.echo.shell.toggleVoicePill === "function" &&
                      typeof window.echo.shell.getVoicePillState === "function",
                  ),
                  voicePillState,
                });
              }).catch((err) => {
                window.echoIPC.send("echo:smoke:report", {
                  ok: false,
                  error: String(err && err.message || err),
                });
              });
              return;
            }
            if (attempt >= 80) {
              window.echoIPC.send("echo:smoke:report", {
                ok: false,
                href: String(location.href),
                hasEchoIPC: Boolean(window.echoIPC),
                hasWindowEcho: Boolean(window.echo),
                error: "Timed out waiting for the renderer and Echo shell bridge",
              });
              return;
            }
            setTimeout(() => poll(attempt + 1), 100);
          })(0);
        `;

        win.webContents.executeJavaScript(pollScript).catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const fullReport = {
        echoShellExecutable: resolvedExe,
        url: loadedUrl || report.href,
        ...report,
        managedBackend: Boolean(managedBackendChild),
        backendReady: (await probeBackendHealth(backendBaseURL)).healthy,
      };
      if (
        !fullReport.ok ||
        !fullReport.hasEchoIPC ||
        !fullReport.hasWindowEcho ||
        !fullReport.rootMounted ||
        !fullReport.isEchoShell ||
        !fullReport.voicePillBridgeReady ||
        (fullReport.managedBackend && !devUrl && !fullReport.ownerReady) ||
        (autoStartBackend && !fullReport.backendReady) ||
        fullReport.ipcBackendBaseURL !== backendBaseURL ||
        fullReport.isElectron !== false ||
        fullReport.backendBaseURL !== backendBaseURL ||
        fullReport.ipcVersionRoundTrip !== appVersion
      ) {
        throw new Error(`Smoke assertions failed: ${JSON.stringify(fullReport)}`);
      }
      return fullReport;
    } finally {
      try {
        await win?.close();
      } catch {}
      try {
        clipboardManager.stop();
      } catch {}
      try {
        await lanKvm.stopServer();
      } catch {}
      try {
        echoBrowser.stop();
      } catch {}
      try {
        if (nativePlayer) {
          await nativePlayer.stop();
        }
      } catch {}
      try {
        await stopBackend();
      } catch {}
      try {
        await quitShell();
      } catch {}
    }
  }

  if (globalShortcut && typeof globalShortcut.register === "function" && !smoke) {
    for (const accelerator of ["Alt+Space", "CommandOrControl+Shift+Space"]) {
      try {
        if (globalShortcut.register(accelerator, triggerQuickAsk)) {
          globalShortcutRegistered = true;
          break;
        }
      } catch {
        // Accelerator may be held by another app; try fallback.
      }
    }
    for (const accelerator of ["Alt+V", "CommandOrControl+Shift+V"]) {
      try {
        if (
          globalShortcut.register(accelerator, () => {
            void toggleVoicePillWindow({ autoStart: true });
          })
        ) {
          globalShortcutRegistered = true;
          break;
        }
      } catch {
        // Accelerator may be held by another app; try fallback.
      }
    }
  }

  try {
    tray = new Tray("", appName);
    await tray.setContextMenu([
      { label: `Show ${appName}`, click: () => win.show() },
      {
        label: "Echo Quick-Ask (Alt+Space)",
        click: triggerQuickAsk,
      },
      {
        label: "Echo 实时语音浮条 (Alt+V)",
        click: () => {
          void toggleVoicePillWindow({ autoStart: true });
        },
      },
      {
        label: "唤起 Spotlight 聚焦搜索",
        click: () => {
          win.show();
          win.focus();
          win.webContents?.send?.("shell:open-spotlight");
        },
      },
      {
        label: "切换剪贴板自动同步",
        click: () => clipboardManager.setAutoSync(!clipboardManager.getState().autoSync),
      },
      { type: "separator" },
      { label: "Quit", click: async () => { await stopBackend(); return quitShell(); } },
    ]);
    tray.on("click", () => win.focus());
  } catch {
    tray = null;
  }

  app.on("window-all-closed", () => {
    try {
      globalShortcut?.unregisterAll?.();
    } catch {}
    try {
      clipboardManager.stop();
    } catch {}
    try {
      void lanKvm.stopServer();
    } catch {}
    try {
      echoBrowser.stop();
    } catch {}
    try {
      nativePlayer?.stop();
    } catch {}
    Promise.allSettled([
      stopBackend(),
      companionWin ? companionWin.close() : Promise.resolve(),
      voicePillWin ? voicePillWin.close() : Promise.resolve(),
      tray ? tray.destroy() : Promise.resolve(),
    ]).finally(() => quitShell());
  });

  try {
    await win.loadURL(entryURL());
  } catch (error) {
    nativeOverlay?.stop();
    await stopBackend();
    await quitShell().catch(() => {});
    throw error;
  }
  if (process.platform === "win32" && !smoke) {
    setTimeout(() => {
      void applyWindowsDwmStyling("echo_shell", { darkMode: true, backdrop: "mica" });
    }, 350).unref?.();
  }
  return { echoShellExecutable: resolvedExe, windowId: win.id };
}
