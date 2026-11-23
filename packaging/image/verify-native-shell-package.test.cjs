"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const SHELL_APP_DIR = fs.existsSync(
  path.join(REPO_ROOT, "apps", "echo-os-desktop"),
)
  ? path.join(REPO_ROOT, "apps", "echo-os-desktop")
  : path.join(REPO_ROOT, "frontend");
const asar = require(
  require.resolve("@electron/asar", {
    paths: [path.join(REPO_ROOT, "apps", "echo-os-desktop"), REPO_ROOT],
  }),
);
const {
  verifyNativeShellPackage,
} = require("./verify-native-shell-package.cjs");

function fakeElf(machine = 62) {
  const header = Buffer.alloc(64);
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]).copy(header);
  header[4] = 2;
  header[5] = 1;
  header.writeUInt16LE(machine, 18);
  return header;
}

async function fixture({
  staleMain = false,
  testFile = false,
  sharedTestFile = false,
  nativeAddon = false,
  missingResource = null,
  staleResource = null,
  missingSharedResource = null,
  staleSharedResource = null,
} = {}) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "echo-native-shell-test-"),
  );
  const packageRoot = path.join(root, "linux-unpacked");
  const resources = path.join(packageRoot, "resources");
  const asarSource = path.join(root, "asar-source");
  fs.mkdirSync(path.join(resources, "liquid-glass"), { recursive: true });
  fs.mkdirSync(path.join(asarSource, "dist"), { recursive: true });
  fs.mkdirSync(path.join(asarSource, "electron"), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "echo-os-desktop"), fakeElf());
  fs.chmodSync(path.join(packageRoot, "echo-os-desktop"), 0o755);
  fs.writeFileSync(
    path.join(resources, "liquid-glass", "wallpaper-echo.jpg"),
    "jpeg\n",
  );
  fs.writeFileSync(
    path.join(resources, "native-shell-profile.json"),
    '{ "schema": "echo.native_shell_profile.v1" }\n',
  );
  fs.writeFileSync(
    path.join(asarSource, "dist", "index.html"),
    "<!doctype html>\n",
  );
  fs.cpSync(
    path.join(SHELL_APP_DIR, "electron"),
    path.join(asarSource, "electron"),
    {
      recursive: true,
      filter: (source) =>
        !/(?:\.test\.cjs|\.node-test\.cjs|\.test\.mjs)$/.test(source),
    },
  );
  const electronSharedDir = path.join(REPO_ROOT, "packages", "electron-shared");
  const stagedSharedDir = path.join(
    asarSource,
    "node_modules",
    "@echo",
    "electron-shared",
  );
  if (fs.existsSync(electronSharedDir)) {
    fs.cpSync(electronSharedDir, stagedSharedDir, {
      recursive: true,
      filter: (source) =>
        !/(?:\.test\.cjs|\.node-test\.cjs|\.test\.mjs)$/.test(source),
    });
  }
  if (staleMain)
    fs.writeFileSync(path.join(asarSource, "electron", "main.cjs"), "stale\n");
  if (missingResource)
    fs.unlinkSync(path.join(asarSource, "electron", missingResource));
  if (staleResource) {
    fs.writeFileSync(
      path.join(asarSource, "electron", staleResource),
      "stale\n",
    );
  }
  if (missingSharedResource) {
    fs.unlinkSync(path.join(stagedSharedDir, missingSharedResource));
  }
  if (staleSharedResource) {
    fs.writeFileSync(path.join(stagedSharedDir, staleSharedResource), "stale\n");
  }
  if (testFile) {
    fs.writeFileSync(path.join(asarSource, "electron", "leak.test.cjs"), "\n");
  }
  if (sharedTestFile) {
    fs.writeFileSync(path.join(stagedSharedDir, "leak.test.mjs"), "\n");
  }
  if (nativeAddon) {
    fs.mkdirSync(path.join(asarSource, "native"), { recursive: true });
    fs.writeFileSync(path.join(asarSource, "native", "host.node"), "binary\n");
  }
  const sourcePackage = JSON.parse(
    fs.readFileSync(path.join(SHELL_APP_DIR, "package.json"), "utf8"),
  );
  fs.writeFileSync(
    path.join(asarSource, "package.json"),
    JSON.stringify({
      name: sourcePackage.name,
      version: sourcePackage.version,
      main: "electron/main.cjs",
    }),
  );
  await asar.createPackage(asarSource, path.join(resources, "app.asar"));
  return { packageRoot, root };
}

async function rejectsMutation(options, mutate) {
  const created = await fixture(options);
  try {
    mutate?.(created.packageRoot);
    assert.throws(
      () => verifyNativeShellPackage(created.packageRoot),
      /verification failed/,
    );
  } finally {
    fs.rmSync(created.root, { recursive: true, force: true });
  }
}

async function run() {
  const valid = await fixture();
  try {
    const result = verifyNativeShellPackage(valid.packageRoot);
    assert.equal(result.schema, "echo.native_shell_package.v1");
    assert.equal(result.architecture, "x86_64");
  } finally {
    fs.rmSync(valid.root, { recursive: true, force: true });
  }

  await rejectsMutation({}, (packageRoot) =>
    fs.writeFileSync(
      path.join(packageRoot, "resources", "app-update.yml"),
      "provider: github\n",
    ),
  );
  await rejectsMutation({ staleMain: true });
  await rejectsMutation({ testFile: true });
  await rejectsMutation({ sharedTestFile: true });
  await rejectsMutation({ nativeAddon: true });
  for (const missingResource of [
    "work-desktop.html",
    "work-desktop-preload.cjs",
    "work-computer.html",
    "preload.cjs",
    "shell-profile.cjs",
  ])
    await rejectsMutation({ missingResource });
  await rejectsMutation({ staleResource: "work-openbox.theme" });
  await rejectsMutation({ missingSharedResource: "backend-process-state.cjs" });
  await rejectsMutation({ staleSharedResource: "desktop-companion.cjs" });
  await rejectsMutation({}, (packageRoot) =>
    fs.writeFileSync(path.join(packageRoot, "echo-os-desktop"), fakeElf(183)),
  );
  await rejectsMutation({}, (packageRoot) =>
    fs.writeFileSync(
      path.join(packageRoot, "resources", "native-shell-profile.json"),
      '{ "schema": "wrong" }\n',
    ),
  );
  console.log("Echo native shell package verifier tests passed");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
