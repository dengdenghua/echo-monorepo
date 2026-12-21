import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createNativeOverlayHost } = require("./native-overlay.cjs");

test("createNativeOverlayHost sets env vars, spawns sidecar on win32, and cleans up on stop", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-native-overlay-host-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const env = {};
  const spawned = [];
  let killed = false;

  const host = createNativeOverlayHost({
    directory: dir,
    pythonCommand: "C:\\Python312\\python.exe",
    runtimeRoot: dir,
    platform: "win32",
    env,
    spawnFn(cmd, args, opts) {
      spawned.push({ cmd, args, opts });
      return {
        unref() {},
        once() {},
        kill() {
          killed = true;
        },
      };
    },
  });

  host.start();
  assert.equal(host.running, true);
  assert.equal(env.ECHO_AUTOMATION_FEEDBACK_FILE, host.file);
  assert.equal(env.ECHO_AUTOMATION_FEEDBACK_SESSION, host.session);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].cmd, "C:\\Python312\\python.exe");
  assert.deepEqual(spawned[0].args, [
    "-m",
    "runtime.execution.suckers.computer_native_overlay",
    "--file",
    host.file,
    "--session",
    host.session,
  ]);

  fs.writeFileSync(host.file, "{}", "utf8");
  host.stop();
  assert.equal(host.running, false);
  assert.equal(killed, true);
  assert.equal(env.ECHO_AUTOMATION_FEEDBACK_FILE, undefined);
  assert.equal(env.ECHO_AUTOMATION_FEEDBACK_SESSION, undefined);
  assert.equal(fs.existsSync(host.file), false);
});

test("createNativeOverlayHost gracefully allocates env without spawning when non-win32 or missing python", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-native-overlay-skip-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const env = {};
  let spawned = false;
  const host = createNativeOverlayHost({
    directory: dir,
    platform: "linux",
    env,
    spawnFn() {
      spawned = true;
      return {};
    },
  });

  host.start();
  assert.equal(spawned, false);
  assert.equal(env.ECHO_AUTOMATION_FEEDBACK_FILE, host.file);
  host.stop();
});
