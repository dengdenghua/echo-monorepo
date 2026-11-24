/** Echo OS native hardware-control boundary tests; no host controls are touched. */
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  CEC_COMMANDS,
  formatSystemControlsReadyMarker,
  getSystemControlCapabilities,
  getSystemControlState,
  listAudioSinks,
  parseNmcliTerseLine,
  parseWpctlAudioSinks,
  readBatteryState,
  sendCecAction,
  setAudioVolume,
  setBluetoothEnabled,
  setDefaultAudioSink,
  setDisplayBrightness,
  setWifiEnabled,
} = require("./system-controls.cjs");

const TOOLS = {
  nmcli: "/usr/bin/nmcli",
  bluetoothctl: "/usr/bin/bluetoothctl",
  wpctl: "/usr/bin/wpctl",
  brightnessctl: "/usr/bin/brightnessctl",
  cecClient: "/usr/bin/cec-client",
};

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log("  ✓", name);
}

function fakeExec(responses, calls) {
  return (file, args, options, callback) => {
    calls.push({ file, args, options });
    const key = `${path.basename(file)} ${args.join(" ")}`;
    const response = responses[key] || { stdout: "" };
    callback(
      response.error ? new Error(response.error) : null,
      response.stdout || "",
      response.stderr || "",
    );
  };
}

(async () => {
  await test("non-native sessions expose no host controls", async () => {
    const capabilities = getSystemControlCapabilities({
      platform: "linux",
      nativeShell: false,
      tools: TOOLS,
      existsSync: () => true,
    });
    assert.strictEqual(capabilities.nativeShell, false);
    assert.strictEqual(capabilities.wifi, false);
    assert.strictEqual(capabilities.audio, false);
  });

  await test("nmcli escaped fields are parsed without evaluating text", async () => {
    assert.deepStrictEqual(
      parseNmcliTerseLine("wifi:connected:Echo\\:Lab\\\\5G"),
      ["wifi", "connected", "Echo:Lab\\5G"],
    );
  });

  await test("live state comes from fixed Linux control commands", async () => {
    const calls = [];
    const execFileImpl = fakeExec(
      {
        "nmcli radio wifi": { stdout: "enabled\n" },
        "nmcli -t -f TYPE,STATE,CONNECTION device status": {
          stdout: "wifi:connected:Echo\\:Home\nethernet:connected:Wired\n",
        },
        "bluetoothctl show": {
          stdout: "Controller 00:11:22:33:44:55 Echo Radio\n\tPowered: yes\n",
        },
        "wpctl get-volume @DEFAULT_AUDIO_SINK@": {
          stdout: "Volume: 0.42 [MUTED]\n",
        },
        "brightnessctl -m info": {
          stdout: "intel_backlight,backlight,937,78%,1200\n",
        },
      },
      calls,
    );
    const state = await getSystemControlState({
      platform: "linux",
      nativeShell: true,
      tools: TOOLS,
      execFileImpl,
      powerSupplyRoot: "/missing-test-power-supply",
      existsSync: (candidate) => candidate !== "/missing-test-power-supply",
    });
    assert.strictEqual(state.wifi.enabled, true);
    assert.strictEqual(state.wifi.connection, "Echo:Home");
    assert.strictEqual(state.bluetooth.enabled, true);
    assert.strictEqual(state.audio.volume, 42);
    assert.strictEqual(state.audio.muted, true);
    assert.strictEqual(state.display.brightness, 78);
    assert.strictEqual(calls.length, 5);
  });

  await test("battery state is read from sysfs without a command shell", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-battery-test-"));
    const battery = path.join(root, "BAT0");
    fs.mkdirSync(battery);
    fs.writeFileSync(path.join(battery, "type"), "Battery\n");
    fs.writeFileSync(path.join(battery, "capacity"), "67\n");
    fs.writeFileSync(path.join(battery, "status"), "Discharging\n");
    assert.deepStrictEqual(readBatteryState({ powerSupplyRoot: root }), {
      available: true,
      present: true,
      percentage: 67,
      state: "Discharging",
    });
  });

  await test("mutations use only bounded fixed argument vectors", async () => {
    const calls = [];
    const execFileImpl = fakeExec(
      {
        "nmcli radio wifi off": { stdout: "" },
        "nmcli radio wifi": { stdout: "disabled\n" },
        "bluetoothctl power on": { stdout: "Changing power on succeeded\n" },
        "bluetoothctl show": { stdout: "\tPowered: yes\n" },
        "wpctl set-volume @DEFAULT_AUDIO_SINK@ 100%": { stdout: "" },
        "wpctl get-volume @DEFAULT_AUDIO_SINK@": { stdout: "Volume: 1.00\n" },
        "brightnessctl -q set 0%": { stdout: "" },
        "brightnessctl -m info": {
          stdout: "intel_backlight,backlight,0,0%,1200\n",
        },
      },
      calls,
    );
    const options = {
      platform: "linux",
      nativeShell: true,
      tools: TOOLS,
      execFileImpl,
    };
    assert.strictEqual((await setWifiEnabled(false, options)).ok, true);
    assert.strictEqual((await setBluetoothEnabled(true, options)).ok, true);
    assert.strictEqual((await setAudioVolume(120, options)).audio.volume, 100);
    assert.strictEqual(
      (await setDisplayBrightness(-10, options)).display.brightness,
      0,
    );
    assert.ok(calls.every((call) => call.options.timeout === 5_000));
    assert.deepStrictEqual(calls[0].args, ["radio", "wifi", "off"]);
    assert.deepStrictEqual(calls[4].args, [
      "set-volume",
      "@DEFAULT_AUDIO_SINK@",
      "100%",
    ]);
    assert.deepStrictEqual(calls[6].args, ["-q", "set", "0%"]);
  });

  await test("successful command with unchanged sink volume reports failure", async () => {
    const options = { platform: "linux", nativeShell: true, tools: TOOLS,
      execFileImpl: fakeExec({
        "wpctl set-volume @DEFAULT_AUDIO_SINK@ 90%": { stdout: "" },
        "wpctl get-volume @DEFAULT_AUDIO_SINK@": { stdout: "Volume: 1.00\n" },
      }, []),
    };
    const result = await setAudioVolume(90, options);
    assert.strictEqual(result.ok, false);
    assert.match(result.error, /未应用音量/);
  });

  await test("invalid renderer values are rejected before execution", async () => {
    let executed = false;
    const options = {
      platform: "linux",
      nativeShell: true,
      tools: TOOLS,
      execFileImpl: () => {
        executed = true;
      },
    };
    await assert.rejects(() => setWifiEnabled("off", options), /boolean/);
    await assert.rejects(
      () => setAudioVolume("0; shutdown", options),
      /number/,
    );
    assert.strictEqual(executed, false);
  });

  await test("cold-boot marker reports bridge capabilities without device data", async () => {
    assert.strictEqual(
      formatSystemControlsReadyMarker({
        nativeShell: true,
        wifi: { available: true, connection: "private-network-name" },
        bluetooth: { available: true, controller: "private-controller-name" },
        audio: { available: true },
        display: { available: true },
        battery: { available: true, present: false },
      }),
      "ECHO_SYSTEM_CONTROLS_READY provider=linux-native bridge=ready wifi=ready bluetooth=ready audio=ready display=ready battery=absent",
    );
    assert.strictEqual(
      formatSystemControlsReadyMarker({ nativeShell: false }),
      null,
    );
  });

  await test("parses PipeWire audio sinks, switches default sink, and dispatches whitelisted CEC commands", async () => {
    const wpctlSample = [
      "PipeWire 'pipewire-0' [1.0.0]",
      "Audio",
      " ├─ Devices:",
      " ├─ Sinks:",
      " │  *   46. Built-in Audio Analog Stereo         [vol: 0.42]",
      " │      52. HDMI / DisplayPort Soundbar         [vol: 0.80]",
      " ├─ Sink endpoints:",
      " └─ Sources:",
    ].join("\n");
    const parsed = parseWpctlAudioSinks(wpctlSample);
    assert.deepStrictEqual(parsed, [
      { id: 46, name: "Built-in Audio Analog Stereo", isDefault: true },
      { id: 52, name: "HDMI / DisplayPort Soundbar", isDefault: false },
    ]);

    const calls = [];
    const execFileImpl = fakeExec(
      {
        "wpctl status": { stdout: wpctlSample },
        "wpctl set-default 52": { stdout: "" },
        "cec-client -s -d 1": { stdout: "OK" },
      },
      calls,
    );
    const opts = {
      platform: "linux",
      nativeShell: true,
      tools: TOOLS,
      execFileImpl,
    };
    const listed = await listAudioSinks(opts);
    assert.strictEqual(listed.ok, true);
    assert.strictEqual(listed.sinks.length, 2);

    const switched = await setDefaultAudioSink(52, opts);
    assert.deepStrictEqual(switched, { ok: true, sinkId: 52 });
    const badSink = await setDefaultAudioSink(-1, opts);
    assert.strictEqual(badSink.ok, false);

    assert.strictEqual(CEC_COMMANDS.power_on, "on 0");
    const cecOk = await sendCecAction("power_on", opts);
    assert.strictEqual(cecOk.ok, true);
    assert.strictEqual(cecOk.command, "on 0");
    const cecBad = await sendCecAction("arbitrary; rm -rf /", opts);
    assert.strictEqual(cecBad.ok, false);
  });

  console.log(`\nEcho OS native hardware controls: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
