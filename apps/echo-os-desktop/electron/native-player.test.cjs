/** Echo OS native mpv player bridge tests; no real media binary is launched. */
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const {
  buildMpvArgs,
  createNativePlayerController,
  getNativePlayerCapabilities,
  resolveMpvBinary,
  validateMediaTarget,
} = require("./native-player.cjs");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log("  ✓", name);
}

(async () => {
  await test("discovers mpv from ECHO_MPV_PATH override cleanly", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-mpv-"));
    const fakeBin = path.join(tmp, "mpv.exe");
    fs.writeFileSync(fakeBin, "stub");
    const found = resolveMpvBinary({
      platform: "win32",
      env: { ECHO_MPV_PATH: fakeBin, PATH: "" },
    });
    assert.strictEqual(found, fakeBin);

    const caps = getNativePlayerCapabilities({
      platform: "win32",
      env: { ECHO_MPV_PATH: fakeBin, PATH: "" },
    });
    assert.strictEqual(caps.available, true);
    assert.strictEqual(caps.backend, "mpv");
    assert.strictEqual(caps.features.hdrPassthrough, true);
  });

  await test("validates media targets and rejects flag injection / unsafe schemes", async () => {
    assert.strictEqual(
      validateMediaTarget("http://127.0.0.1:8000/api/stream.mkv"),
      "http://127.0.0.1:8000/api/stream.mkv",
    );
    assert.strictEqual(validateMediaTarget("D:\\Movies\\demo.mkv"), "D:\\Movies\\demo.mkv");
    assert.throws(() => validateMediaTarget("--fs=no"), /start with '-'/);
    assert.throws(() => validateMediaTarget("javascript:alert(1)"), /unsupported media scheme/);
    assert.throws(() => validateMediaTarget("http://a/b\r\n--eval"), /control characters/);
  });

  await test("builds bounded mpv arguments with hardware decode, HDR, audio passthrough and subtitles", async () => {
    const args = buildMpvArgs(
      {
        title: "Dune\nPart Two",
        url: "http://localhost:8000/api/dune.mkv",
        startSeconds: 184.9,
        audioPassthrough: true,
        hdrPassthrough: true,
        subtitleUrls: ["http://localhost:8000/api/sub.ass"],
      },
      "/tmp/echo-mpv.sock",
    );
    assert(args.includes("--fs"));
    assert(args.includes("--hwdec=auto-safe"));
    assert(args.includes("--force-media-title=Dune Part Two"));
    assert(args.includes("--start=184"));
    assert(args.includes("--audio-spdif=ac3,eac3,dts-hd,truehd"));
    assert(args.includes("--target-colorspace-hint=yes"));
    assert(args.includes("--sub-file=http://localhost:8000/api/sub.ass"));
    assert(args.includes("--input-ipc-server=/tmp/echo-mpv.sock"));
    assert.strictEqual(args[args.length - 2], "--");
    assert.strictEqual(args[args.length - 1], "http://localhost:8000/api/dune.mkv");
  });

  await test("returns clear unavailable error when mpv is missing and spawns cleanly when mocked", async () => {
    const missingCtrl = createNativePlayerController({
      platform: "linux",
      env: { PATH: "" },
      existsSync: () => false,
    });
    assert.strictEqual(missingCtrl.getCapabilities().available, false);
    const failed = missingCtrl.launch({ url: "http://localhost/video.mp4" });
    assert.strictEqual(failed.ok, false);
    assert(/mpv/.test(failed.error));

    const spawns = [];
    let killed = false;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-mpv-run-"));
    const fakeBin = path.join(tmp, "mpv");
    fs.writeFileSync(fakeBin, "stub");
    const ctrl = createNativePlayerController({
      platform: "linux",
      env: { ECHO_MPV_PATH: fakeBin },
      spawnImpl: (bin, args, opts) => {
        spawns.push({ bin, args, opts });
        const proc = new EventEmitter();
        proc.pid = 43210;
        proc.kill = () => {
          killed = true;
        };
        return proc;
      },
    });
    const started = ctrl.launch({
      mediaId: "m1",
      title: "Sintel",
      url: "http://127.0.0.1:8000/sintel.mp4",
    });
    assert.strictEqual(started.ok, true);
    assert.strictEqual(started.pid, 43210);
    assert.strictEqual(spawns[0].opts.shell, false);
    assert.strictEqual(ctrl.isRunning(), true);
    const stopped = ctrl.stop();
    assert.strictEqual(stopped.stopped, true);
    assert.strictEqual(killed, true);
    assert.strictEqual(ctrl.isRunning(), false);
  });

  await test("enforces loopback-only httpHeaders, polls IPC status & captures video screenshots", async () => {
    const withHeaders = buildMpvArgs({
      url: "http://127.0.0.1:8000/api/appliance/cinema/open-stream/sintel",
      httpHeaders: { Authorization: "Bearer demo.jwt.token" },
    });
    assert(withHeaders.includes("--http-header-fields=Authorization: Bearer demo.jwt.token"));

    assert.throws(
      () =>
        buildMpvArgs({
          url: "https://example.com/movie.mkv",
          httpHeaders: { Authorization: "Bearer leak" },
        }),
      /loopback streams/,
    );

    const fakeShotBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    let activeProc = null;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-mpv-ipc-"));
    const fakeBin = path.join(tmp, "mpv");
    fs.writeFileSync(fakeBin, "stub");

    const fakeNet = {
      createConnection: () => {
        const sock = new EventEmitter();
        sock.setTimeout = () => {};
        sock.destroy = () => {};
        sock.write = (raw, cb) => {
          const msg = JSON.parse(String(raw).trim());
          const cmd = msg.command || [];
          let reply = { request_id: msg.request_id, error: "success", data: null };
          if (cmd[0] === "get_property" && cmd[1] === "time-pos") {
            reply.data = 42.5;
          } else if (cmd[0] === "get_property" && cmd[1] === "duration") {
            reply.data = 300;
          } else if (cmd[0] === "get_property" && cmd[1] === "pause") {
            reply.data = false;
          } else if (cmd[0] === "screenshot-to-file") {
            fs.writeFileSync(cmd[1], fakeShotBytes);
          }
          setImmediate(() => {
            sock.emit("data", Buffer.from(`${JSON.stringify(reply)}\n`));
            if (cb) cb();
          });
        };
        setImmediate(() => sock.emit("connect"));
        return sock;
      },
    };

    const ctrl = createNativePlayerController({
      platform: "linux",
      env: { ECHO_MPV_PATH: fakeBin },
      enableStatusPolling: false,
      netImpl: fakeNet,
      spawnImpl: () => {
        activeProc = new EventEmitter();
        activeProc.pid = 777;
        activeProc.kill = () => {};
        return activeProc;
      },
    });

    ctrl.launch({ mediaId: "m-ipc", url: "http://127.0.0.1:8000/demo.mp4" });
    const st = await ctrl.getStatus();
    assert.strictEqual(st.running, true);
    assert.strictEqual(st.position, 42.5);
    assert.strictEqual(st.duration, 300);

    const audioCmd = await ctrl.command("cycle_audio");
    assert.strictEqual(audioCmd.ok, true);
    const delayCmd = await ctrl.command("sub_delay_delta", 0.5);
    assert.strictEqual(delayCmd.ok, true);

    const shot = await ctrl.screenshot();
    assert.strictEqual(shot.ok, true);
    assert(shot.dataUrl.startsWith("data:image/jpeg;base64,"));

    activeProc.emit("exit", 0);
    const afterExit = await ctrl.getStatus();
    assert.strictEqual(afterExit.running, false);
    assert.strictEqual(afterExit.position, 42.5);
  });

  console.log(`\nEcho OS native mpv player tests: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
