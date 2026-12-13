import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startDesktopAssets } from "./desktop-assets.cjs";

const html = '<html><head><script src="./assets/app.js"></script></head></html>';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-static-test-"));
  const distDir = path.join(root, "dist");
  const userDataDir = path.join(root, "profile");
  fs.mkdirSync(path.join(distDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(distDir, "index.html"), html);
  fs.writeFileSync(path.join(distDir, "assets/app.js"), "hello");
  fs.writeFileSync(path.join(distDir, "assets/font.woff2"), "font");
  const servers = [];
  t.after(async () => {
    for (const server of servers) await server.close();
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  });
  return {
    root, distDir, userDataDir,
    async start(excludePort) {
      const server = await startDesktopAssets({ distDir, userDataDir, excludePort });
      servers.push(server);
      return server;
    },
  };
}

// Keep traversal attempts intact instead of letting the URL constructor
// silently normalize them before they reach the server.
function request(origin, target, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(origin, { path: target, agent: false, ...options }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (data) => { body += data; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("serves the compiled entry, SPA routes, assets and fonts only on its loopback authority", async (t) => {
  const { start } = fixture(t);
  const { origin } = await start();
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const root = await request(origin, "/");
  assert.equal(root.status, 200);
  assert.ok(root.body.includes('<head><meta name="echo-desktop" content="managed">'));
  assert.equal((await request(origin, "/index.html")).body, root.body);
  assert.equal(root.headers["cache-control"], "no-store");
  assert.equal(root.headers["x-content-type-options"], "nosniff");
  assert.equal(root.headers["content-security-policy"], "frame-ancestors 'none'");
  assert.equal(root.headers["referrer-policy"], "no-referrer");
  assert.equal(root.headers["access-control-allow-origin"], undefined);
  const deep = await request(origin, "/workspace/thread/a?key=123");
  assert.equal(deep.status, 200);
  assert.equal(deep.body, root.body);
  assert.match(deep.body, /<base href="\/">/);
  const code = await request(origin, "/assets/app.js?v=2");
  assert.match(code.headers["content-type"], /javascript/);
  assert.equal(code.body, "hello");
  const font = await request(origin, "/assets/font.woff2", { method: "HEAD" });
  assert.equal(font.status, 200);
  assert.equal(font.body, "");
  assert.equal(font.headers["content-type"], "font/woff2");
  assert.equal(font.headers["content-length"], "4");
  for (const host of ["127.0.0.1", "localhost:" + new URL(origin).port, "example.invalid"]) {
    assert.equal((await request(origin, "/", { headers: { Host: host } })).status, 403);
  }
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
    assert.equal((await request(origin, "/", { method })).status, 405);
  }
});

test("blocks path traversal, NTFS aliases, backend URLs, directory listings and non-assets", async (t) => {
  const { root, distDir, start } = fixture(t);
  fs.writeFileSync(path.join(root, "outside.js"), "private");
  for (const name of ["config.yaml", ".env", "assets/private.json", "assets/app.js.map", "assets/x.html"]) {
    fs.writeFileSync(path.join(distDir, name), "private");
  }
  fs.linkSync(path.join(root, "outside.js"), path.join(distDir, "assets/hard.js"));
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "external.js"), "private");
  fs.symlinkSync(outside, path.join(distDir, "assets/link"), process.platform === "win32" ? "junction" : "dir");
  const { origin } = await start();
  for (const target of [
    "/.env", "/config.yaml", "/assets", "/assets/", "/api/threads", "/readyz", "/v1/models",
    "/assets/../index.html", "/%2e%2e/outside.js", "//assets/app.js", "/assets/%2fapp.js",
    "/assets/%252e%252e/app.js", "/%zz", "/assets/%00app.js", "/assets/..%5capp.js",
    "/assets/app.js%3a$DATA", "/assets/CON.js", "/assets/app.js.", "/assets/app.js%20",
    "/assets/private.json", "/assets/app.js.map", "/assets/x.html", "/assets/hard.js",
    "/assets/link/external.js", "/unknown.js", "/missing.png", "/workspace/unknown.map",
  ]) {
    const res = await request(origin, target);
    assert.equal(res.status, 404, target);
    assert.equal(res.body, "", target);
  }
});

test("workbench routes get the marked shell while child packages stay on the gateway", async (t) => {
  const { start, distDir } = fixture(t);
  const resources = [
    ["assets/workbench-2j8abc.js", "text/javascript"],
    ["assets/workbench-2j8abc.css", "text/css"],
    ["assets/inter-latin-400.woff", "font/woff"],
    ["assets/KaTeX_Main-Regular.ttf", "font/ttf"],
    ["companion-assets/droplet.png", "image/png"],
    ["brands/codebuddy.svg", "image/svg+xml"],
    ["images/echo-pet-final(1).jpg", "image/jpeg"],
    ["echo/thumbs/wallpaper-echo-thumb.webp", "image/webp"],
    ["tv/echo-cove.webp", "image/webp"],
    ["favicon.ico", "image/x-icon"],
    ["manifest.webmanifest", "application/manifest+json"],
  ];
  for (const [name] of resources) {
    const file = path.join(distDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "asset");
  }
  const { origin } = await start();
  for (const [name, mime] of resources) {
    const res = await request(origin, "/" + name);
    assert.equal(res.status, 200, name);
    assert.equal(res.headers["content-type"].split(";")[0], mime);
    assert.equal(res.body, "asset");
  }
  const shell = await request(origin, "/workspace/apps/notes");
  assert.ok(shell.body.includes('<meta name="echo-desktop" content="managed">'));
  assert.equal(fs.readFileSync(path.join(distDir, "index.html"), "utf8"), html);
  for (const route of ["/api/workbench-packages/demo/manifest", "/api/plugins/demo/page"]) {
    assert.equal((await request(origin, route)).status, 404);
  }
});

test("reuses the profile origin but never trusts an occupied or excluded port", async (t) => {
  const { start } = fixture(t);
  const first = await start();
  const port = Number(new URL(first.origin).port);
  await first.close();
  await first.close();
  const second = await start();
  assert.equal(second.origin, first.origin);
  await second.close();
  const blocker = net.createServer((socket) => {
    socket.destroy();
    assert.fail("The remembered port must never be probed with an HTTP request");
  });
  blocker.listen(port, "127.0.0.1");
  await once(blocker, "listening");
  try {
    const third = await start();
    assert.notEqual(third.origin, first.origin);
    assert.equal((await request(third.origin, "/")).status, 200);
    await third.close();
    const fourth = await start(new URL(third.origin).port);
    assert.notEqual(fourth.origin, third.origin);
    assert.notEqual(fourth.origin, first.origin);
    await fourth.close();
    const last = await start();
    assert.equal(last.origin, fourth.origin);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test("rejects linked profile records and a missing desktop entry before listening", async (t) => {
  const { start, root, distDir, userDataDir } = fixture(t);
  fs.mkdirSync(userDataDir);
  const outside = path.join(root, "outside");
  fs.writeFileSync(outside, "12345");
  fs.linkSync(outside, path.join(userDataDir, "desktop-assets-port"));
  await assert.rejects(start(), /Unsafe desktop asset port/);
  assert.equal(fs.readFileSync(outside, "utf8"), "12345");
  fs.unlinkSync(path.join(distDir, "index.html"));
  await assert.rejects(start(), /unsafe desktop index/);
});
