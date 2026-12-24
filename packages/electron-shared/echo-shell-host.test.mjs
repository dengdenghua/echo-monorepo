import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  applyWindowsDwmStyling,
  buildShellCapabilityPosture,
  buildVoicePillWindowOptions,
  collectLinuxCapabilityTelemetry,
  compareSemver,
  createClipboardManager,
  createEchoAutoUpdater,
  createEchoBrowserController,
  createLanKvmBridge,
  createLanKvmInputInjector,
  createLocalTimeMachine,
  createNotificationLedger,
  createWindowsSystemFallback,
  discoverLocalApps,
  extractDocumentText,
  getLocalLanAddresses,
  isAllowedLanHost,
  isDesktopOwnerSender,
  isSensitiveClipboardText,
  listLocalDesktopItems,
  loadNativeSystemModules,
  normalizeWindowControlAction,
  openPathWithinHome,
  probeBackendHealth,
  probeNativeMediaTooling,
  readLocalFilePreview,
  revealPathWithinHome,
  searchLocalFiles,
  trashDirectDesktopItem,
} from "./echo-shell-host.mjs";

test("listLocalDesktopItems lists files & dirs safely and ignores missing directory", (t) => {
  assert.deepEqual(listLocalDesktopItems(path.join(os.tmpdir(), "nonexistent-desktop-dir-123")), []);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-desktop-items-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(tmpDir, "notes.md"), "hello echo", "utf8");
  fs.mkdirSync(path.join(tmpDir, "Projects"));
  fs.writeFileSync(path.join(tmpDir, ".hidden"), "ignore", "utf8");

  const items = listLocalDesktopItems(tmpDir);
  const names = items.map((i) => i.name).sort();
  assert.deepEqual(names, ["Projects", "notes.md"]);
  const fileEntry = items.find((i) => i.name === "notes.md");
  assert.equal(fileEntry.kind, "file");
  assert.equal(fileEntry.sizeBytes, 10);
});

test("openPathWithinHome rejects paths outside homeDir without launching shell", async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "echo-home-guard-"));
  const outsideFile = path.join(os.tmpdir(), "outside-echo-guard.txt");
  fs.writeFileSync(outsideFile, "x", "utf8");
  t.after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  });

  const res = await openPathWithinHome(outsideFile, tmpHome);
  assert.equal(res.ok, false);
  assert.equal(res.error, "invalid_or_out_of_scope_path");
});

test("probeBackendHealth checks the public Echo runtime identity and readiness", async (t) => {
  let payload = { status: "ok", runtime: { name: "echo-ai-runtime" } };
  const srv = http.createServer((req, res) => {
    if (req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  t.after(() => new Promise((r) => srv.close(r)));

  const ok = await probeBackendHealth(`http://127.0.0.1:${port}`);
  assert.equal(ok.running, true);
  assert.equal(ok.healthy, true);
  assert.equal(ok.statusCode, 200);
  payload.status = "degraded";
  assert.equal((await probeBackendHealth(ok.baseURL)).healthy, false);
  payload = { status: "ok", runtime: { name: "another-server" } };
  assert.equal((await probeBackendHealth(ok.baseURL)).healthy, false);

  const down = await probeBackendHealth("http://127.0.0.1:1");
  assert.equal(down.running, false);
  assert.equal(down.healthy, false);
});

test("discoverLocalApps parses mock shortcuts cleanly and notificationLedger tracks entries", (t) => {
  const tmpApps = fs.mkdtempSync(path.join(os.tmpdir(), "echo-apps-scan-"));
  t.after(() => fs.rmSync(tmpApps, { recursive: true, force: true }));

  if (process.platform === "win32") {
    fs.writeFileSync(path.join(tmpApps, "Echo Notes.lnk"), "", "utf8");
    fs.writeFileSync(path.join(tmpApps, "Uninstall Something.lnk"), "", "utf8");
  } else {
    fs.writeFileSync(path.join(tmpApps, "echo-notes.desktop"), "[Desktop Entry]\nName=Echo Notes\n", "utf8");
    fs.writeFileSync(path.join(tmpApps, "hidden.desktop"), "[Desktop Entry]\nNoDisplay=true\nName=Hidden\n", "utf8");
  }

  const found = discoverLocalApps({ searchDirs: [tmpApps] });
  assert.equal(found.length, 1);
  assert.equal(found[0].name, "Echo Notes");

  const ledger = createNotificationLedger();
  const n1 = ledger.add({ title: "Hi", body: "Ready" });
  assert.equal(ledger.list().length, 1);
  assert.equal(ledger.list()[0].title, "Hi");
  assert.deepEqual(ledger.close(n1.id), { ok: true });
  assert.equal(ledger.list().length, 0);
  ledger.add({ title: "A" });
  ledger.add({ title: "B" });
  assert.deepEqual(ledger.clear(), { ok: true });
  assert.equal(ledger.list().length, 0);
});

test("loadNativeSystemModules loads pure-Node OS hardware, action, update, and player bridges", () => {
  const mods = loadNativeSystemModules();
  assert.ok(mods.systemControls && typeof mods.systemControls.getSystemControlState === "function");
  assert.ok(mods.systemActions && typeof mods.systemActions.getSystemActionCapabilities === "function");
  assert.ok(mods.systemUpdate && typeof mods.systemUpdate.getSystemUpdateCapabilities === "function");
  assert.ok(mods.nativePlayer && typeof mods.nativePlayer.createNativePlayerController === "function");
});

test("createEchoBrowserController discovers lean chrome binary and validates URLs", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-browser-ctrl-"));
  const binDir = path.join(tmpRoot, "dist", "lean-browser", "Chrome-bin");
  fs.mkdirSync(binDir, { recursive: true });
  const fakeChrome = path.join(binDir, process.platform === "win32" ? "chrome.exe" : "chrome");
  fs.writeFileSync(fakeChrome, "stub", "utf8");
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const ctrl = createEchoBrowserController({
    workspaceRoot: tmpRoot,
    userDataDir: tmpRoot,
    pipeName: "\\\\.\\pipe\\ego-unit-test",
  });
  const status = ctrl.getStatus();
  assert.equal(status.available, true);
  assert.equal(status.executable, fakeChrome);
  assert.equal(status.running, false);
  assert.equal(status.pipeName, "\\\\.\\pipe\\ego-unit-test");

  const rejected = ctrl.launch({ url: "file:///C:/Windows/win.ini" });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error, "disallowed_protocol");
});

test("createClipboardManager deduplicates history, filters secrets, and auto-syncs", async () => {
  let clipValue = "first copied note";
  const synced = [];
  const mgr = createClipboardManager({
    maxItems: 5,
    readImpl: async () => clipValue,
    onSync: async (text) => synced.push(text),
  });

  assert.equal(isSensitiveClipboardText("sk-proj-1234567890abcdef"), true);
  assert.equal(mgr.record("sk-proj-1234567890abcdef").reason, "sensitive_filtered");

  const r1 = await mgr.pollOnce();
  assert.equal(r1.recorded, true);
  assert.deepEqual(synced, ["first copied note"]);

  // Identical poll does not re-trigger sync
  const r2 = await mgr.pollOnce();
  assert.equal(r2.recorded, false);
  assert.equal(synced.length, 1);

  clipValue = "second note";
  await mgr.pollOnce();
  assert.deepEqual(synced, ["first copied note", "second note"]);
  assert.equal(mgr.getHistory().length, 2);
  assert.equal(mgr.getHistory()[0].text, "second note");

  const autoState = mgr.setAutoSync(true);
  assert.equal(autoState.autoSync, true);
  mgr.stop();
  assert.equal(mgr.getState().autoSync, false);
});

test("searchLocalFiles matches nested files while skipping ignored directories", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-search-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.mkdirSync(path.join(root, "docs", "nested"), { recursive: true });
  fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(root, "docs", "nested", "Q4-Budget-Plan.md"), "ok", "utf8");
  fs.writeFileSync(path.join(root, "node_modules", "pkg", "Q4-Budget-Plan.md"), "skip", "utf8");

  const hits = searchLocalFiles("budget", { roots: [root], limit: 10 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "Q4-Budget-Plan.md");
  assert.equal(hits[0].folder, "nested");

  // Cached hit ignores newly created file until refresh=true
  fs.writeFileSync(path.join(root, "docs", "nested", "New-Budget-Notes.md"), "ok", "utf8");
  assert.equal(searchLocalFiles("budget", { roots: [root], limit: 10 }).length, 1);
  assert.equal(searchLocalFiles("budget", { roots: [root], limit: 10, refresh: true }).length, 2);
});

test("createWindowsSystemFallback parses Wi-Fi, BT, battery, brightness, mute, audio sinks and DWM styling", async () => {
  const fakeExec = (exe, args, _opts, cb) => {
    const cmd = String(args);
    if (exe === "netsh") {
      return cb(null, "    SSID                   : EchoOffice5G\r\n    State                  : connected\r\n", "");
    }
    if (exe === "powershell.exe" && cmd.includes("Win32_Battery")) {
      return cb(null, JSON.stringify({ battery: { EstimatedChargeRemaining: 88, BatteryStatus: 2 }, brightness: 65, btCount: 1 }), "");
    }
    if (exe === "powershell.exe" && cmd.includes("SetMute($true)")) {
      return cb(null, JSON.stringify({ volume: 72, muted: true }), "");
    }
    if (exe === "powershell.exe" && cmd.includes("EchoWinAudio")) {
      return cb(null, JSON.stringify({ volume: 72, muted: false }), "");
    }
    if (exe === "powershell.exe" && cmd.includes("Win32_SoundDevice")) {
      return cb(null, JSON.stringify([{ Name: "Realtek Audio", Status: "OK" }, { Name: "Echo Buds", Status: "OK" }]), "");
    }
    if (exe === "powershell.exe" && cmd.includes("DwmSetWindowAttribute")) {
      return cb(null, JSON.stringify({ appliedCount: 1 }), "");
    }
    cb(null, "", "");
  };
  const winSys = createWindowsSystemFallback({ platform: "win32", execFileImpl: fakeExec });
  const state = await winSys.getControlState();
  assert.equal(state.nativeShell, true);
  assert.equal(state.wifi.enabled, true);
  assert.equal(state.wifi.connection, "EchoOffice5G");
  assert.equal(state.bluetooth.available, true);
  assert.equal(state.bluetooth.enabled, true);
  assert.equal(state.battery.percentage, 88);
  assert.equal(state.display.brightness, 65);
  assert.equal(state.audio.available, true);
  assert.equal(state.audio.volume, 72);
  assert.equal(state.audio.muted, false);

  const muteRes = await winSys.setAudioMuted(true);
  assert.equal(muteRes.ok, true);
  assert.equal(muteRes.audio.muted, true);

  const sinksRes = await winSys.listAudioSinks();
  assert.equal(sinksRes.ok, true);
  assert.equal(sinksRes.sinks.length, 2);
  assert.equal(sinksRes.sinks[0].name, "Realtek Audio");
  assert.equal(sinksRes.sinks[0].isDefault, true);
  assert.equal(sinksRes.sinks[1].isDefault, false);

  const switched = await winSys.setDefaultAudioSink(2);
  assert.equal(switched.ok, true);
  assert.equal(switched.sink.name, "Echo Buds");
  assert.equal(switched.sinks[1].isDefault, true);
  assert.equal(switched.sinks[0].isDefault, false);

  const missingSink = await winSys.setDefaultAudioSink(99);
  assert.equal(missingSink.ok, false);
  assert.equal(missingSink.error, "audio_sink_not_found");

  const brightRes = await winSys.setDisplayBrightness(120);
  assert.equal(brightRes.ok, true);
  assert.equal(brightRes.display.brightness, 100);

  const volRes = await winSys.setAudioVolume(150);
  assert.equal(volRes.ok, true);
  assert.equal(volRes.audio.volume, 100);

  const badVol = await winSys.setAudioVolume(Number.NaN);
  assert.equal(badVol.ok, false);

  const badAction = await winSys.runAction("shutdown");
  assert.equal(badAction.ok, false);

  const dwmRes = await applyWindowsDwmStyling("echo_shell", {
    platform: "win32",
    backdrop: "mica",
    execFileImpl: fakeExec,
  });
  assert.equal(dwmRes.ok, true);
  assert.equal(dwmRes.appliedCount, 1);
  assert.equal(dwmRes.backdrop, "mica");
});

test("searchLocalFiles indexes bounded text content and extracts snippet", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-fts-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(root, "invoice-notes.md"),
    "Travel expense summary: hotel receipt for RK3588 Summit is approved.",
    "utf8",
  );
  const hits = searchLocalFiles("rk3588 summit", { roots: [root], limit: 5 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "invoice-notes.md");
  assert.equal(hits[0].matchKind, "content");
  assert.match(hits[0].snippet, /RK3588 Summit/);
});

test("createLocalTimeMachine snapshots, restores modified files, and blocks out-of-home paths", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "echo-tm-home-"));
  const docsDir = path.join(home, "Documents");
  const snapRoot = path.join(home, ".tm");
  fs.mkdirSync(docsDir, { recursive: true });
  const targetFile = path.join(docsDir, "plan.txt");
  fs.writeFileSync(targetFile, "original v1", "utf8");
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const tm = createLocalTimeMachine({ homeDir: home, snapshotRoot: snapRoot });
  const outside = tm.createSnapshot(os.tmpdir());
  assert.equal(outside.ok, false);
  assert.equal(outside.error, "target_outside_home");

  const created = tm.createSnapshot(docsDir, "before AI edit");
  assert.equal(created.ok, true);
  assert.equal(created.snapshot.fileCount, 1);
  assert.equal(tm.listSnapshots(docsDir).length, 1);

  fs.writeFileSync(targetFile, "corrupted by test", "utf8");
  const restored = tm.restoreSnapshot(created.snapshot.id);
  assert.equal(restored.ok, true);
  assert.equal(restored.restoredFiles, 1);
  assert.equal(fs.readFileSync(targetFile, "utf8"), "original v1");

  assert.equal(tm.deleteSnapshot(created.snapshot.id).ok, true);
  assert.equal(tm.listSnapshots(docsDir).length, 0);
});

test("createLanKvmBridge enforces LAN host allowlist, token auth, and delivers events over loopback", async (t) => {
  assert.equal(isAllowedLanHost("192.168.1.42"), true);
  assert.equal(isAllowedLanHost("100.88.12.3"), true);
  assert.equal(isAllowedLanHost("8.8.8.8"), false);

  const received = [];
  const serverKvm = createLanKvmBridge({ onEvent: (evt) => received.push(evt) });
  const clientKvm = createLanKvmBridge();
  t.after(async () => {
    await serverKvm.stopServer();
  });

  const started = await serverKvm.startServer({ host: "127.0.0.1", port: 0, token: "secret-kvm-token" });
  assert.equal(started.ok, true);
  assert.ok(started.serverPort > 0);

  assert.equal(clientKvm.connectPeer({ host: "8.8.8.8", port: started.serverPort, token: "x" }).ok, false);
  assert.equal(
    clientKvm.connectPeer({ host: "127.0.0.1", port: started.serverPort, token: "wrong-token" }).ok,
    true,
  );
  const badSend = await clientKvm.sendEvent({ action: "key", key: "Enter" });
  assert.equal(badSend.ok, false);
  assert.equal(badSend.statusCode, 401);

  clientKvm.connectPeer({ host: "127.0.0.1", port: started.serverPort, token: "secret-kvm-token" });
  const ping = await clientKvm.pingPeer();
  assert.equal(ping.ok, true);
  assert.equal(ping.statusCode, 200);
  assert.match(started.pairingUri, /^echo-kvm:\/\/.+:\d+\?token=secret-kvm-token$/);
  assert.ok(Array.isArray(getLocalLanAddresses()) && getLocalLanAddresses().length >= 1);

  const okSend = await clientKvm.sendEvent({ action: "edit", command: "insert", text: "hi kvm" });
  assert.equal(okSend.ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].text, "hi kvm");
});

test("createLanKvmInputInjector builds safe commands across win32 and linux", async () => {
  const winCalls = [];
  const winInjector = createLanKvmInputInjector({
    platform: "win32",
    execFileImpl: (exe, args, opts, cb) => {
      winCalls.push({ exe, args, opts });
      cb(null, "", "");
    },
  });

  assert.equal((await winInjector.inject({ action: "move", nx: 0.5, ny: 0.25 })).ok, true);
  assert.equal((await winInjector.inject({ action: "click", button: "left", x: 100, y: 200 })).ok, true);
  assert.equal((await winInjector.inject({ action: "scroll", deltaY: -120 })).ok, true);
  assert.equal((await winInjector.inject({ action: "key", key: "Enter" })).ok, true);
  assert.equal((await winInjector.inject({ action: "key", key: "rm -rf" })).error, "disallowed_kvm_key");
  assert.equal((await winInjector.inject({ action: "edit", text: "Hello+Echo" })).ok, true);
  assert.equal((await winInjector.inject({ action: "unknown" })).error, "unsupported_input_action");
  assert.equal(winCalls.length, 5);
  assert.equal(winCalls[4].opts.env.ECHO_KVM_TEXT, "Hello+Echo");

  const linuxCalls = [];
  const linuxInjector = createLanKvmInputInjector({
    platform: "linux",
    execFileImpl: (exe, args, _opts, cb) => {
      linuxCalls.push({ exe, args });
      cb(null, "", "");
    },
  });
  assert.equal((await linuxInjector.inject({ action: "move", x: 320, y: 240 })).ok, true);
  assert.equal(linuxCalls[0].exe, "xdotool");
  assert.deepEqual(linuxCalls[0].args, ["mousemove", "320", "240"]);
});

function buildMinimalZipDocx(xmlContent) {
  const nameBuf = Buffer.from("word/document.xml", "utf8");
  const compressed = zlib.deflateRawSync(Buffer.from(xmlContent, "utf8"));
  // Local file header (30 + nameLen)
  const lf = Buffer.alloc(30 + nameBuf.length);
  lf.writeUInt32LE(0x04034b50, 0);
  lf.writeUInt16LE(20, 4);
  lf.writeUInt16LE(0, 6);
  lf.writeUInt16LE(8, 8); // deflate
  lf.writeUInt32LE(compressed.length, 18);
  lf.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(lf, 30);

  const cdOffset = lf.length + compressed.length;
  const cd = Buffer.alloc(46 + nameBuf.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(compressed.length, 20);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42); // localHeaderOffset
  nameBuf.copy(cd, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([lf, compressed, cd, eocd]);
}

test("extractDocumentText, searchLocalFiles, and readLocalFilePreview handle docx, pdf, images, and home boundary", (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "echo-ql-home-"));
  const outsideFile = path.join(os.tmpdir(), "outside-ql-secret.txt");
  fs.writeFileSync(outsideFile, "do not leak", "utf8");
  t.after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  });

  const docxPath = path.join(tmpHome, "QuarterlyReview.docx");
  const docxBuf = buildMinimalZipDocx(
    "<w:document><w:body><w:p><w:r><w:t>Echo OS Zero Electron Milestone &amp; KPI</w:t></w:r></w:p></w:body></w:document>",
  );
  fs.writeFileSync(docxPath, docxBuf);

  const pdfStream = zlib.deflateSync(Buffer.from("BT (Architecture Brief Q4) Tj ET", "latin1"));
  const pdfBuf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length " + pdfStream.length + " /Filter /FlateDecode >>\nstream\n", "latin1"),
    pdfStream,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
  const pdfPath = path.join(tmpHome, "Architecture.pdf");
  fs.writeFileSync(pdfPath, pdfBuf);

  const mdPath = path.join(tmpHome, "Notes.md");
  fs.writeFileSync(mdPath, "# QuickLook Notes\nLocal instant preview.", "utf8");

  const pngPath = path.join(tmpHome, "Pixel.png");
  fs.writeFileSync(pngPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  assert.match(extractDocumentText(docxPath), /Zero Electron Milestone & KPI/);
  assert.match(extractDocumentText(pdfPath), /Architecture Brief Q4/);

  const docxHits = searchLocalFiles("zero electron milestone", { roots: [tmpHome], refresh: true });
  assert.equal(docxHits.length, 1);
  assert.equal(docxHits[0].name, "QuarterlyReview.docx");
  assert.equal(docxHits[0].matchKind, "content");

  const pdfHits = searchLocalFiles("brief q4", { roots: [tmpHome], refresh: true });
  assert.equal(pdfHits.length, 1);
  assert.equal(pdfHits[0].name, "Architecture.pdf");

  const mdPreview = readLocalFilePreview(mdPath, { homeDir: tmpHome });
  assert.equal(mdPreview.ok, true);
  assert.equal(mdPreview.kind, "text");
  assert.match(mdPreview.text, /QuickLook Notes/);

  const imgPreview = readLocalFilePreview(pngPath, { homeDir: tmpHome });
  assert.equal(imgPreview.ok, true);
  assert.equal(imgPreview.kind, "image");
  assert.match(imgPreview.dataUrl, /^data:image\/png;base64,/);

  const blocked = readLocalFilePreview(outsideFile, { homeDir: tmpHome });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, "invalid_or_out_of_scope_path");
});

test("createEchoBrowserController lists live tabs, snapshots, and records Teach-by-Demo steps", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-browser-demo-"));
  const binDir = path.join(tmpRoot, "dist", "lean-browser", "Chrome-bin");
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, process.platform === "win32" ? "chrome.exe" : "chrome"), "stub", "utf8");
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const ctrl = createEchoBrowserController({
    workspaceRoot: tmpRoot,
    userDataDir: tmpRoot,
    pipeName: "\\\\.\\pipe\\ego-demo-unit",
    allowExternalPipe: true,
    rpcImpl: async (_pipe, method) => {
      if (method === "listTaskSpaces") {
        return { taskSpaces: [{ taskSpaceId: 7, name: "user-default", ownership: "user" }] };
      }
      if (method === "listTabs") {
        return { tabs: [{ tabId: 11, targetId: "T-11", title: "Echo Dashboard", url: "https://echo.local/dash", active: true }] };
      }
      if (method === "snapshot") {
        return { title: "Echo Dashboard", elements: [{ mark: 1, role: "button", name: "Submit" }] };
      }
      return {};
    },
  });

  const live = await ctrl.listLiveTabs();
  assert.equal(live.ok, true);
  assert.equal(live.tabs.length, 1);
  assert.equal(live.tabs[0].targetId, "T-11");
  assert.equal(live.tabs[0].taskSpaceId, 7);

  const snap = await ctrl.captureInteractiveSnapshot({ taskSpaceId: 7 });
  assert.equal(snap.ok, true);
  assert.equal(snap.snapshot.elements[0].name, "Submit");

  const rec = ctrl.startRecording({ name: "报销单自动填报" });
  assert.equal(rec.ok, true);
  ctrl.recordStep({ type: "navigate", label: "打开财务页", url: "https://echo.local/expense" });
  ctrl.recordStep({ type: "click", label: "提交报销", selector: "#submit" });
  const stopped = ctrl.stopRecording();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.workflow.stepCount, 2);
  assert.match(stopped.workflow.replayPrompt, /报销单自动填报/);
  assert.equal(ctrl.listRecordings().recordings.length, 1);
});

test("collectLinuxCapabilityTelemetry reports display backend, KWin socket, and session tools", () => {
  const t1 = collectLinuxCapabilityTelemetry({
    env: { DISPLAY: ":0", XDG_RUNTIME_DIR: "/run/user/1000" },
    existsSync: (p) =>
      p.replace(/\\/g, "/") === "/run/user/1000/echo-os/kwin-window-bridge.sock" ||
      p === "/usr/bin/loginctl",
  });
  assert.equal(t1.displayBackend, "x11");
  assert.equal(t1.kwinBridgePresent, true);
  assert.equal(t1.loginctlPresent, true);
  assert.equal(t1.systemctlPresent, false);

  const t2 = collectLinuxCapabilityTelemetry({
    env: { WAYLAND_DISPLAY: "wayland-0" },
    existsSync: () => false,
    getuid: () => 1001,
  });
  assert.equal(t2.displayBackend, "wayland");
  assert.equal(t2.kwinBridgePresent, false);
});

test("revealPathWithinHome and trashDirectDesktopItem enforce strict home/desktop boundaries", async (t) => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "echo-desktop-guard-"));
  const tmpDesktop = path.join(tmpHome, "Desktop");
  const nestedDir = path.join(tmpDesktop, "folder");
  const outsideFile = path.join(os.tmpdir(), "echo-outside-file.txt");
  fs.mkdirSync(nestedDir, { recursive: true });
  fs.writeFileSync(outsideFile, "x", "utf8");
  fs.writeFileSync(path.join(nestedDir, "nested.txt"), "y", "utf8");
  t.after(() => {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  });

  const revealOutside = await revealPathWithinHome(outsideFile, tmpHome);
  assert.equal(revealOutside.ok, false);
  assert.equal(revealOutside.error, "invalid_or_out_of_scope_path");

  const revealMissing = await revealPathWithinHome(path.join(tmpHome, "missing.txt"), tmpHome);
  assert.equal(revealMissing.ok, false);

  const trashNested = await trashDirectDesktopItem(
    path.join(nestedDir, "nested.txt"),
    tmpDesktop,
  );
  assert.equal(trashNested.ok, false);
  assert.match(trashNested.error, /direct items/i);

  const trashMissing = await trashDirectDesktopItem(
    path.join(tmpDesktop, "missing.txt"),
    tmpDesktop,
  );
  assert.equal(trashMissing.ok, false);
  assert.match(trashMissing.error, /no longer exists/i);
});

test("owner IPC accepts the packaged main window and rejects other senders and dev origins", () => {
  // Matches echo-sdk's ipc.invoke dispatch. Renderer arguments are separate.
  const win = { id: 7, webContents: {} };
  const event = { sender: win.webContents, windowId: 7 };
  assert.equal(isDesktopOwnerSender(event, win, {}), true);
  assert.equal(isDesktopOwnerSender(event, null, {}), false);
  assert.equal(isDesktopOwnerSender(null, win, {}), false);
  assert.equal(isDesktopOwnerSender({ ...event, sender: {} }, win, {}), false);
  assert.equal(isDesktopOwnerSender({ ...event, windowId: 8 }, win, {}), false);
  assert.equal(isDesktopOwnerSender(event, win, { devUrl: "http://localhost:3000" }), false);
  assert.equal(isDesktopOwnerSender(event, win, { allowDevOrigin: "*" }), false);
  assert.equal(isDesktopOwnerSender(event, win, { extraArgs: ["--allow-dev-origin=file"] }), false);
  const frame = { url: "app://app/index.html" };
  win.webContents.mainFrame = frame;
  assert.equal(isDesktopOwnerSender(event, win, {}), false);
  assert.equal(isDesktopOwnerSender({ ...event, senderFrame: { ...frame } }, win, {}), false);
  assert.equal(isDesktopOwnerSender({ ...event, senderFrame: frame }, win, {}), true);
  frame.url = "https://example.org";
  assert.equal(isDesktopOwnerSender({ ...event, senderFrame: frame }, win, {}), false);
  const rendererOrigin = "http://127.0.0.1:45821";
  frame.url = rendererOrigin + "/index.html";
  assert.equal(isDesktopOwnerSender({ ...event, senderFrame: frame }, win, { rendererOrigin }), true);
  for (const url of ["app://app/", rendererOrigin + ".example/", "http://127.0.0.1:45822/"]) {
    frame.url = url;
    assert.equal(isDesktopOwnerSender({ ...event, senderFrame: frame }, win, { rendererOrigin }), false);
  }
});

test("echo-shell-host registers complete Echo AI zero-Electron IPC parity channels", () => {
  const src = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "echo-shell-host.mjs"),
    "utf8",
  );
  for (const ch of [
    "auth:desktopOwnerLogin",
    "backend:restart",
    "backend:ensureOptionalDeps",
    "desktop:revealItem",
    "desktop:trashItem",
    "desktop:getAutomationPermissions",
    "desktop:openAutomationPermission",
    "desktopCompanion:setTVHomeRegion",
    "pet:start",
    "pet:stop",
    "pet:sendEvent",
    "pet:sendRaw",
    "window:setDeviceBounds",
    "window:openDevTools",
    "app:check-for-update",
    "app:install-update",
    "updates:checkAppUpdate",
    "updates:getAppUpdateState",
    "bridge:setActiveTab",
  ]) {
    assert.ok(src.includes(`"${ch}"`), `Missing IPC channel in echo-shell-host.mjs: ${ch}`);
  }
});

test("compareSemver and createEchoAutoUpdater verify feeds and compare versions without Electron", async (t) => {
  assert.equal(compareSemver("0.3.1", "0.3.0"), 1);
  assert.equal(compareSemver("0.3.0", "0.3.0"), 0);
  assert.equal(compareSemver("v0.2.9", "0.3.0"), -1);

  const unconfigured = createEchoAutoUpdater({ appVersion: "0.3.0" });
  const r0 = await unconfigured.checkForUpdates();
  assert.equal(r0.ok, false);
  assert.equal(r0.reason, "not_configured");

  const insecure = createEchoAutoUpdater({
    appVersion: "0.3.0",
    feedUrl: "http://example.com/update.json",
  });
  const r1 = await insecure.checkForUpdates();
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, "insecure_feed_url");

  let nextVersion = "0.4.0";
  const events = [];
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        version: nextVersion,
        url: "https://downloads.echo.local/Echo-AI-0.4.0.zip",
        sha256: "abc123",
        releaseNotes: "Zero-Electron auto updater",
      }),
    );
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  t.after(() => new Promise((r) => srv.close(r)));

  const updater = createEchoAutoUpdater({
    appName: "Echo AI",
    appVersion: "0.3.0",
    feedUrl: `http://127.0.0.1:${port}/update.json`,
    onEvent: (ch, payload) => events.push({ ch, payload }),
  });
  const r2 = await updater.checkForUpdates();
  assert.equal(r2.ok, true);
  assert.equal(r2.available, true);
  assert.equal(r2.state, "available");
  assert.equal(events.length, 1);
  assert.equal(events[0].payload.version, "0.4.0");

  nextVersion = "0.3.0";
  const r3 = await updater.checkForUpdates();
  assert.equal(r3.ok, true);
  assert.equal(r3.available, false);
  assert.equal(r3.state, "up-to-date");

  const inst = await updater.installUpdate();
  assert.equal(inst.ok, false);
  assert.equal(inst.reason, "no_downloaded_update");
});

test("createClipboardManager.clearHistory and buildShellCapabilityPosture report clean native posture", () => {
  const clip = createClipboardManager();
  clip.record("hello clipboard", "local");
  assert.equal(clip.getHistory().length, 1);
  const cleared = clip.clearHistory();
  assert.deepEqual(cleared, { ok: true, cleared: 1 });
  assert.equal(clip.getHistory().length, 0);
  assert.equal(clip.getState().lastHash, "");

  const posture = buildShellCapabilityPosture({
    platform: "win32",
    arch: "x64",
    nativeShell: true,
    clipboardState: { autoSync: true, count: 3 },
    kvmState: { serverRunning: true },
    trayActive: true,
    hasEchoBrowserPipe: true,
  });
  assert.equal(posture.runtime, "echo-shell");
  assert.equal(posture.clipboardAutoSync, true);
  assert.equal(posture.clipboardCount, 3);
  assert.equal(posture.kvmActive, true);
  assert.equal(posture.timeMachineReady, true);
  assert.equal(posture.trayActive, true);
  assert.equal(posture.browserPipeReady, true);
  assert.equal(posture.globalSpotlightReady, true);
});

test("buildVoicePillWindowOptions and echo-shell-host expose global always-on-top voice pill IPC & hotkey", () => {
  const opts = buildVoicePillWindowOptions("Echo AI", {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
  });
  assert.equal(opts.title, "Echo AI Live Voice");
  assert.equal(opts.frame, false);
  assert.equal(opts.transparent, true);
  assert.equal(opts.skipTaskbar, true);
  assert.equal(opts.alwaysOnTop, true);
  assert.equal(opts.resizable, false);
  assert.equal(opts.x, Math.round((1920 - opts.width) / 2));
  assert.equal(opts.y, 1080 - opts.height - 32);

  const src = fs.readFileSync(
    path.join(
      path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
      "echo-shell-host.mjs",
    ),
    "utf8",
  );
  for (const token of [
    '"shell:openVoicePill"',
    '"shell:closeVoicePill"',
    '"shell:toggleVoicePill"',
    '"shell:getVoicePillState"',
    '"shell:focusMainWindow"',
    '"shell:open-voice-pill"',
    '"shell:focus-main-window"',
    '"Alt+V"',
    '"#/voice-pill"',
  ]) {
    assert.ok(src.includes(token), `Missing voice pill wiring in echo-shell-host.mjs: ${token}`);
  }
});

test("probeNativeMediaTooling does not claim hwDecode/HDR/passthrough solely from mpv presence", () => {
  const onlyMpv = probeNativeMediaTooling({
    whichFn: (name) => (name === "mpv" ? "/usr/bin/mpv" : null),
    probeHwDecodeFn: () => [],
  });
  assert.equal(onlyMpv.mpvAvailable, true);
  assert.equal(onlyMpv.hwDecodeCapable, false);
  assert.deepEqual(onlyMpv.hwDecodeBackends, []);
  assert.equal(onlyMpv.hdrPassthroughSupported, false);
  assert.equal(onlyMpv.audioPassthroughSupported, false);

  const verified = probeNativeMediaTooling({
    whichFn: (name) => (name === "mpv" || name === "ffmpeg" ? `/usr/bin/${name}` : null),
    probeHwDecodeFn: () => ["rkmpp"],
    probeHdrFn: () => true,
    probeAudioPassthroughFn: () => true,
  });
  assert.equal(verified.hwDecodeCapable, true);
  assert.deepEqual(verified.hwDecodeBackends, ["rkmpp"]);
  assert.equal(verified.hdrPassthroughSupported, true);
  assert.equal(verified.audioPassthroughSupported, true);
});
