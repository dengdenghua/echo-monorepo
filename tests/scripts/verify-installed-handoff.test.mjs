import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { bindSession, parseHandoffOptions, verifyActiveAssets } from "../../scripts/verify-installed-handoff.mjs";
import desktop from "../../packages/electron-shared/desktop-assets.cjs";

const base = "http://127.0.0.1:58004";
const session = { ok: true, user: { actor_id: "local:owner" }, access_token: "synthetic-test" };
const state = () => ({ running: () => true, requests: 0 });

test("require a single trusted digest and explicit local input/output paths", () => {
  const good = ["--app", "ai", "--installer", "C:\\qa\\Echo AI.exe", "--sha256", "A".repeat(64), "--out", "C:\\qa\\result.json"];
  assert.equal(parseHandoffOptions(good).sha256, "a".repeat(64));
  for (const [index, value] of [[1, "unknown"], [3, "C:\\qa\\..\\app.exe"], [3, "\\\\server\\app.exe"],
    [3, "C:\\qa\\app.exe:stream.exe"], [5, "a".repeat(63)], [7, "relative.json"], [7, "D:\\bin.exe"]]) {
    const bad = [...good];
    bad[index] = value;
    assert.throws(() => parseHandoffOptions(bad));
  }
  assert.throws(() => parseHandoffOptions([...good, "--app", "os"]));
});

test("only the launched loopback origin and an owner session are accepted", () => {
  for (const url of ["https://example.invalid", "http://localhost:8000", base + "/?redirect=", base + "0", base + "@example.invalid"]) {
    assert.throws(() => bindSession(url, session, state()));
  }
  for (const update of [{ ok: false }, { user: { actor_id: "local:other" } }, { access_token: "" }]) {
    assert.throws(() => bindSession(base, { ...session, ...update }, state()));
  }
});

test("reject escaped, off-origin, unrelated and post-shutdown requests before network I/O", async () => {
  const s = state();
  let sent = 0;
  const call = bindSession(base, session, s, () => { ++sent; });
  for (const route of ["//example.invalid", "/api/threads/../users", "/api/threads%2fsecrets",
    "/api/logout", "/api/threads?key=value", "/api/threads/x\\..\\other", "/api/threads//new"]) {
    await assert.rejects(call("GET", route), /Unexpected API route/);
  }
  s.running = () => false;
  await assert.rejects(call("GET", "/api/threads"), /unavailable/);
  assert.equal(sent, 0);
  assert.equal(s.requests, 0);
});

test("two requests preserve separate authorization and multipart boundary handling", async () => {
  const s = state();
  const calls = [];
  const responses = async (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ ok: true });
  };
  const sender = bindSession(base, session, s, responses);
  const receiver = bindSession(base, { ...session, access_token: "synthetic-second" }, s, responses);
  const form = new FormData();
  form.append("files", new Blob(["{}"]), "items.json");
  await sender("POST", "/api/threads/id/uploads", 200, form);
  await receiver("POST", "/api/comparison-handoffs/pairing", 200, {});
  assert.equal(calls[0].body, form);
  assert.equal(calls[0].headers["Content-Type"], undefined);
  assert.equal(calls[1].headers["Content-Type"], "application/json");
  assert.equal(calls[1].body, "{}");
  assert.equal(calls[0].headers.Authorization, "Bearer synthetic-test");
  assert.equal(calls[1].headers.Authorization, "Bearer synthetic-second");
  assert.ok(calls.every(c => c.redirect === "error" && c.url.startsWith(base + "/api/")));
  assert.equal(s.requests, 2);
});

test("unexpected status reports only numeric fields without response or path content", async () => {
  const request = bindSession(base, session, state(), async () => new Response("sensitive", { status: 500 }));
  await assert.rejects(request("GET", "/api/threads/private"), { message: "Request 1 expected 200, got 500" });
});

test("positive and negative asset checks exercise a real profile-local HTTP server", async t => {
  const parent = fs.realpathSync.native(os.tmpdir());
  const work = fs.mkdtempSync(path.join(parent, "echo-handoff-unit-"));
  const dist = path.join(work, "ui");
  const assets = path.join(dist, "assets");
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), "<html></html>");
  fs.writeFileSync(path.join(assets, "active.js"), "current script");
  const server = await desktop.startDesktopAssets({ distDir: dist, userDataDir: path.join(work, "profile") });
  t.after(async () => {
    await server.close();
    assert.equal(path.dirname(work), parent);
    assert.equal(fs.realpathSync.native(work), work);
    fs.rmSync(work, { recursive: true });
  });
  await verifyActiveAssets(server, dist, "stale.js");
  fs.writeFileSync(path.join(assets, "stale.js"), "stale");
  await assert.rejects(verifyActiveAssets(server, dist, "stale.js"), /Legacy script visible/);
});
