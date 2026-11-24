/**
 * Echo OS native hardware controls.
 *
 * The renderer never supplies command text. Every operation is mapped to a
 * fixed executable and a bounded argument set, and the bridge remains inert
 * outside the native Linux desktop session.
 */
"use strict";

const fs = require("fs");
const { execFile } = require("child_process");

const TOOL_CANDIDATES = Object.freeze({
  nmcli: ["/usr/bin/nmcli", "/bin/nmcli"],
  bluetoothctl: ["/usr/bin/bluetoothctl", "/bin/bluetoothctl"],
  wpctl: ["/usr/bin/wpctl", "/bin/wpctl"],
  brightnessctl: ["/usr/bin/brightnessctl", "/bin/brightnessctl"],
  cecClient: ["/usr/bin/cec-client", "/bin/cec-client"],
});
const CEC_COMMANDS = Object.freeze({
  power_on: "on 0",
  standby: "standby 0",
  active_source: "as",
  volume_up: "volup",
  volume_down: "voldown",
  mute: "mute",
});
const DEFAULT_POWER_SUPPLY_ROOT = "/sys/class/power_supply";

function resolveTool(candidates, existsSync = fs.existsSync) {
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

function resolveSystemControlTools(existsSync = fs.existsSync) {
  return Object.fromEntries(
    Object.entries(TOOL_CANDIDATES).map(([name, candidates]) => [
      name,
      resolveTool(candidates, existsSync),
    ]),
  );
}

function getSystemControlCapabilities({
  platform = process.platform,
  nativeShell = false,
  tools = resolveSystemControlTools(),
  powerSupplyRoot = DEFAULT_POWER_SUPPLY_ROOT,
  existsSync = fs.existsSync,
} = {}) {
  const sessionShell = nativeShell && platform === "linux";
  return {
    nativeShell: sessionShell,
    wifi: sessionShell && Boolean(tools.nmcli),
    bluetooth: sessionShell && Boolean(tools.bluetoothctl),
    audio: sessionShell && Boolean(tools.wpctl),
    display: sessionShell && Boolean(tools.brightnessctl),
    cec: sessionShell && Boolean(tools.cecClient),
    battery: sessionShell && existsSync(powerSupplyRoot),
    reason: !sessionShell
      ? "hardware controls require the native Linux session shell"
      : undefined,
  };
}

function boundedError(value) {
  return String(value || "hardware control failed")
    .trim()
    .slice(0, 512);
}

function runTool(executable, args, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl(
      executable,
      args,
      { timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, stdout: String(stdout || ""), stderr: "" });
          return;
        }
        resolve({
          ok: false,
          stdout: String(stdout || ""),
          stderr: boundedError(stderr || error.message || error),
        });
      },
    );
  });
}

function parseNmcliTerseLine(line) {
  const fields = [];
  let field = "";
  let escaped = false;
  for (const character of String(line)) {
    if (escaped) {
      field += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === ":") {
      fields.push(field);
      field = "";
    } else {
      field += character;
    }
  }
  if (escaped) field += "\\";
  fields.push(field);
  return fields;
}

async function readWifiState(nmcliPath, execFileImpl) {
  if (!nmcliPath) return { available: false, enabled: null, connection: null };
  const radio = await runTool(nmcliPath, ["radio", "wifi"], execFileImpl);
  if (!radio.ok) {
    return {
      available: true,
      enabled: null,
      connection: null,
      error: radio.stderr,
    };
  }
  const enabled = radio.stdout.trim().toLowerCase() === "enabled";
  let connection = null;
  if (enabled) {
    const devices = await runTool(
      nmcliPath,
      ["-t", "-f", "TYPE,STATE,CONNECTION", "device", "status"],
      execFileImpl,
    );
    if (devices.ok) {
      for (const line of devices.stdout.split(/\r?\n/)) {
        const [type, state, ...nameParts] = parseNmcliTerseLine(line);
        if (type === "wifi" && state === "connected") {
          connection = nameParts.join(":") || null;
          break;
        }
      }
    }
  }
  return { available: true, enabled, connection };
}

async function readBluetoothState(bluetoothctlPath, execFileImpl) {
  if (!bluetoothctlPath) {
    return {
      available: false,
      present: false,
      enabled: null,
      controller: null,
    };
  }
  const result = await runTool(bluetoothctlPath, ["show"], execFileImpl);
  if (!result.ok) {
    return {
      available: true,
      present: false,
      enabled: null,
      controller: null,
      error: result.stderr,
    };
  }
  const controller = result.stdout
    .match(/^Controller\s+\S+\s+(.+)$/m)?.[1]
    ?.trim();
  const powered = result.stdout.match(/^\s*Powered:\s*(yes|no)\s*$/im)?.[1];
  return {
    available: true,
    present: Boolean(powered),
    enabled: powered ? powered.toLowerCase() === "yes" : null,
    controller: controller || null,
  };
}

async function readAudioState(wpctlPath, execFileImpl) {
  if (!wpctlPath) return { available: false, volume: null, muted: null };
  const result = await runTool(
    wpctlPath,
    ["get-volume", "@DEFAULT_AUDIO_SINK@"],
    execFileImpl,
  );
  if (!result.ok) {
    return {
      available: true,
      volume: null,
      muted: null,
      error: result.stderr,
    };
  }
  const rawVolume = Number(result.stdout.match(/Volume:\s*([0-9.]+)/i)?.[1]);
  return {
    available: true,
    volume: Number.isFinite(rawVolume)
      ? Math.max(0, Math.min(100, Math.round(rawVolume * 100)))
      : null,
    muted: /\[MUTED\]/i.test(result.stdout),
  };
}

async function readDisplayState(brightnessctlPath, execFileImpl) {
  if (!brightnessctlPath) return { available: false, brightness: null };
  const result = await runTool(brightnessctlPath, ["-m", "info"], execFileImpl);
  if (!result.ok) {
    return { available: true, brightness: null, error: result.stderr };
  }
  const match = result.stdout.match(/(?:^|,)([0-9]{1,3})%(?:,|$)/m);
  return {
    available: true,
    brightness: match
      ? Math.max(0, Math.min(100, Number.parseInt(match[1], 10)))
      : null,
  };
}

function readBatteryState({
  powerSupplyRoot = DEFAULT_POWER_SUPPLY_ROOT,
  readdirSync = fs.readdirSync,
  readFileSync = fs.readFileSync,
} = {}) {
  let entries;
  try {
    entries = readdirSync(powerSupplyRoot, { withFileTypes: true });
  } catch (error) {
    return {
      available: false,
      present: false,
      percentage: null,
      state: null,
      error: boundedError(error.message || error),
    };
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const base = `${powerSupplyRoot}/${entry.name}`;
    let type;
    try {
      type = String(readFileSync(`${base}/type`, "utf8")).trim();
    } catch {
      continue;
    }
    if (type !== "Battery") continue;
    let percentage = null;
    let state = null;
    try {
      const value = Number.parseInt(
        String(readFileSync(`${base}/capacity`, "utf8")).trim(),
        10,
      );
      if (Number.isFinite(value))
        percentage = Math.max(0, Math.min(100, value));
    } catch {
      /* capacity is optional on unusual supplies */
    }
    try {
      state = String(readFileSync(`${base}/status`, "utf8")).trim() || null;
    } catch {
      /* status is optional */
    }
    return { available: true, present: true, percentage, state };
  }
  return {
    available: true,
    present: false,
    percentage: null,
    state: null,
  };
}

function emptySystemControlState(capabilities) {
  return {
    nativeShell: capabilities.nativeShell,
    wifi: { available: capabilities.wifi, enabled: null, connection: null },
    bluetooth: {
      available: capabilities.bluetooth,
      present: false,
      enabled: null,
      controller: null,
    },
    audio: { available: capabilities.audio, volume: null, muted: null },
    display: { available: capabilities.display, brightness: null },
    cec: { available: Boolean(capabilities.cec) },
    battery: {
      available: capabilities.battery,
      present: false,
      percentage: null,
      state: null,
    },
    reason: capabilities.reason,
  };
}

async function getSystemControlState(options = {}) {
  const tools = options.tools || resolveSystemControlTools(options.existsSync);
  const capabilities = getSystemControlCapabilities({ ...options, tools });
  const state = emptySystemControlState(capabilities);
  if (!capabilities.nativeShell) return state;
  const [wifi, bluetooth, audio, display] = await Promise.all([
    readWifiState(tools.nmcli, options.execFileImpl),
    readBluetoothState(tools.bluetoothctl, options.execFileImpl),
    readAudioState(tools.wpctl, options.execFileImpl),
    readDisplayState(tools.brightnessctl, options.execFileImpl),
  ]);
  return {
    nativeShell: true,
    wifi,
    bluetooth,
    audio,
    display,
    cec: { available: capabilities.cec },
    battery: readBatteryState(options),
  };
}

function formatSystemControlsReadyMarker(state) {
  if (!state?.nativeShell) return null;
  const capability = (section) =>
    section?.available === true ? "ready" : "missing";
  return [
    "ECHO_SYSTEM_CONTROLS_READY",
    "provider=linux-native",
    "bridge=ready",
    `wifi=${capability(state.wifi)}`,
    `bluetooth=${capability(state.bluetooth)}`,
    `audio=${capability(state.audio)}`,
    `display=${capability(state.display)}`,
    `battery=${state.battery?.present === true ? "present" : "absent"}`,
  ].join(" ");
}

function requireBoolean(value) {
  if (typeof value !== "boolean")
    throw new TypeError("enabled must be boolean");
  return value;
}

function requirePercentage(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("percentage must be a finite number");
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function nativeTool(options, name) {
  const tools = options.tools || resolveSystemControlTools(options.existsSync);
  const capabilities = getSystemControlCapabilities({ ...options, tools });
  if (!capabilities.nativeShell) {
    return { error: capabilities.reason, executable: null, tools };
  }
  if (!tools[name]) {
    return { error: `${name} is unavailable`, executable: null, tools };
  }
  return { error: null, executable: tools[name], tools };
}

async function setWifiEnabled(enabled, options = {}) {
  const value = requireBoolean(enabled);
  const selected = nativeTool(options, "nmcli");
  if (!selected.executable) return { ok: false, error: selected.error };
  const result = await runTool(
    selected.executable,
    ["radio", "wifi", value ? "on" : "off"],
    options.execFileImpl,
  );
  return result.ok
    ? {
        ok: true,
        wifi: await readWifiState(selected.executable, options.execFileImpl),
      }
    : { ok: false, error: result.stderr };
}

async function setBluetoothEnabled(enabled, options = {}) {
  const value = requireBoolean(enabled);
  const selected = nativeTool(options, "bluetoothctl");
  if (!selected.executable) return { ok: false, error: selected.error };
  const result = await runTool(
    selected.executable,
    ["power", value ? "on" : "off"],
    options.execFileImpl,
  );
  return result.ok
    ? {
        ok: true,
        bluetooth: await readBluetoothState(
          selected.executable,
          options.execFileImpl,
        ),
      }
    : { ok: false, error: result.stderr };
}

async function setAudioVolume(percentage, options = {}) {
  const value = requirePercentage(percentage);
  const selected = nativeTool(options, "wpctl");
  if (!selected.executable) return { ok: false, error: selected.error };
  const result = await runTool(
    selected.executable,
    ["set-volume", "@DEFAULT_AUDIO_SINK@", `${value}%`],
    options.execFileImpl,
  );
  if (!result.ok) return { ok: false, error: result.stderr };
  const audio = await readAudioState(selected.executable, options.execFileImpl);
  if (!audio.available || audio.volume == null || Math.abs(audio.volume - value) > 1) {
    return { ok: false, error: "音频设备未应用音量，请检查输出设备", audio };
  }
  return { ok: true, audio };
}

async function setDisplayBrightness(percentage, options = {}) {
  const value = requirePercentage(percentage);
  const selected = nativeTool(options, "brightnessctl");
  if (!selected.executable) return { ok: false, error: selected.error };
  const result = await runTool(
    selected.executable,
    ["-q", "set", `${value}%`],
    options.execFileImpl,
  );
  return result.ok
    ? {
        ok: true,
        display: await readDisplayState(
          selected.executable,
          options.execFileImpl,
        ),
      }
    : { ok: false, error: result.stderr };
}

function parseWpctlAudioSinks(stdout) {
  const sinks = [];
  let inAudio = false;
  let inSinks = false;
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (/^(Audio|Video|Settings)\b/i.test(trimmed)) {
      inAudio = /^Audio\b/i.test(trimmed);
      inSinks = false;
      continue;
    }
    if (!inAudio) continue;
    if (/^[├└│─\s]*Sinks:/i.test(rawLine)) {
      inSinks = true;
      continue;
    }
    if (inSinks && /^[├└│─\s]*(?:Sink endpoints|Sources|Source endpoints|Filters|Streams):/i.test(rawLine)) {
      inSinks = false;
      continue;
    }
    if (!inSinks) continue;
    const cleanedLine = rawLine.replace(/\s+\[vol:[^\]]*\]\s*$/i, "");
    const match = cleanedLine.match(/^\s*[│|\s]*(\*?)\s*(\d+)\.\s+(.+?)\s*$/);
    if (!match) continue;
    const id = Number.parseInt(match[2], 10);
    const name = match[3].trim();
    if (Number.isInteger(id) && id > 0 && name) {
      sinks.push({ id, name, isDefault: match[1] === "*" });
    }
  }
  return sinks;
}

async function listAudioSinks(options = {}) {
  const selected = nativeTool(options, "wpctl");
  if (!selected.executable) {
    return { ok: false, sinks: [], error: selected.error };
  }
  const result = await runTool(selected.executable, ["status"], options.execFileImpl);
  if (!result.ok) {
    return { ok: false, sinks: [], error: result.stderr };
  }
  return { ok: true, sinks: parseWpctlAudioSinks(result.stdout) };
}

async function setDefaultAudioSink(sinkId, options = {}) {
  if (!Number.isInteger(sinkId) || sinkId <= 0 || sinkId > 999999) {
    return { ok: false, error: "invalid audio sink id" };
  }
  const selected = nativeTool(options, "wpctl");
  if (!selected.executable) return { ok: false, error: selected.error };
  const result = await runTool(
    selected.executable,
    ["set-default", String(sinkId)],
    options.execFileImpl,
  );
  if (!result.ok) return { ok: false, error: result.stderr };
  return { ok: true, sinkId };
}

async function sendCecAction(action, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(CEC_COMMANDS, action)) {
    return { ok: false, error: `unsupported CEC action: ${String(action)}` };
  }
  const selected = nativeTool(options, "cecClient");
  if (!selected.executable) return { ok: false, error: selected.error };
  const cecCommand = CEC_COMMANDS[action];
  const execFileImpl = options.execFileImpl || execFile;
  return new Promise((resolve) => {
    const child = execFileImpl(
      selected.executable,
      ["-s", "-d", "1"],
      { timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024 },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, action, command: cecCommand, stdout: String(stdout || "") });
          return;
        }
        resolve({
          ok: false,
          action,
          error: boundedError(stderr || error.message || error),
        });
      },
    );
    if (child && child.stdin && typeof child.stdin.end === "function") {
      child.stdin.end(`${cecCommand}\n`);
    }
  });
}

module.exports = {
  CEC_COMMANDS,
  TOOL_CANDIDATES,
  formatSystemControlsReadyMarker,
  getSystemControlCapabilities,
  getSystemControlState,
  listAudioSinks,
  parseNmcliTerseLine,
  parseWpctlAudioSinks,
  readBatteryState,
  resolveSystemControlTools,
  sendCecAction,
  setAudioVolume,
  setBluetoothEnabled,
  setDefaultAudioSink,
  setDisplayBrightness,
  setWifiEnabled,
};
