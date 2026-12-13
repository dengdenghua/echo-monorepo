"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const HOST = "127.0.0.1";
const TYPES = new Map(Object.entries({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
}));
const STATIC_DIRS = new Set([
  "assets", "fonts", "images", "icons", "brands", "companion-assets",
  "echo", "tv", "logo-candidates",
]);
const BACKEND = new Set(["api", "v1", "media", "readyz", "livez"]);
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/i;

// Validate the raw request target before URL normalization can discard dot
// segments. No escaped separators, NTFS streams, hidden or short DOS names.
function resolveAsset(root, target) {
  const raw = target.split("?", 1)[0];
  if (!raw.startsWith("/") || /\/\/|%(?:2f|5c)/i.test(raw)) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (/[\\%:*?"<>|#~\x00-\x1f\x7f]/.test(decoded)) return null;
  const names = decoded.slice(1).replace(/\/$/, "").split("/");
  if (decoded === "/") names[0] = "index.html";
  if (names.some((name) => !name || name.startsWith(".") || /[. ]$/.test(name) || DEVICE.test(name))) {
    return null;
  }
  const first = names[0];
  if (BACKEND.has(first.toLowerCase())) return null;
  const ext = path.extname(names.at(-1)).toLowerCase();
  if (!ext) {
    if (STATIC_DIRS.has(first)) return null;
    return { file: path.join(root, "index.html"), type: TYPES.get(".html") };
  }
  if ((decoded !== "/" && decoded.endsWith("/")) || !TYPES.has(ext)) return null;
  if (names.length > 1 && !STATIC_DIRS.has(first)) return null;
  if (ext === ".html" && decoded !== "/index.html" && decoded !== "/") return null;
  if (ext === ".webmanifest" && decoded !== "/manifest.webmanifest") return null;
  if ([".js", ".mjs", ".css", ".wasm"].includes(ext) &&
      first !== "assets" && !/^\/(?:main|app|index)(?:-[\w-]+)?\.[a-z]+$/.test(decoded)) {
    return null;
  }
  return { file: path.join(root, ...names), type: TYPES.get(ext) };
}

function safeFile(root, file) {
  let cursor = root;
  for (const name of path.relative(root, file).split(path.sep)) {
    if (!name || name === "..") return false;
    cursor = path.join(cursor, name);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return false;
    if (cursor === file ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()) return false;
  }
  return path.relative(file, fs.realpathSync.native(file)) === "";
}

function serve(req, res, root, authority) {
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  const reject = (status) => res.writeHead(status).end();
  if (!authority || req.headers.host !== authority || req.headersDistinct.host?.length !== 1) {
    return reject(403);
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return reject(405);
  }
  try {
    const asset = resolveAsset(root, req.url);
    if (!asset || !safeFile(root, asset.file)) return reject(404);
    // Echo OS builds use relative URLs. A deep SPA navigation must resolve
    // scripts and styles against the same root as /index.html.
    if (asset.type === TYPES.get(".html")) {
      const html = fs.readFileSync(asset.file, "utf8");
      const marker = '<meta name="echo-desktop" content="managed">';
      const base = /<base\b/i.test(html) ? "" : '<base href="/">';
      const body = html.replace(/<head\b[^>]*>/i, "$&" + marker + base);
      res.writeHead(200, { "Content-Type": asset.type, "Content-Length": Buffer.byteLength(body) });
      return res.end(req.method === "HEAD" ? undefined : body);
    }
    res.setHeader("Content-Type", asset.type);
    res.setHeader("Content-Length", fs.statSync(asset.file).size);
    if (req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(asset.file);
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  } catch {
    if (res.headersSent) res.destroy();
    else reject(404);
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({ host: HOST, port, exclusive: true });
  });
}

async function startDesktopAssets({ distDir, userDataDir, excludePort }) {
  if (!distDir || !userDataDir) throw new Error("Missing desktop asset or profile directory");
  const root = fs.realpathSync.native(distDir);
  if (fs.lstatSync(distDir).isSymbolicLink() || !safeFile(root, path.join(root, "index.html"))) {
    throw new Error("Missing or unsafe desktop index.html");
  }
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  const profile = fs.realpathSync.native(userDataDir);
  const state = path.join(profile, "desktop-assets-port");
  const previous = fs.lstatSync(state, { throwIfNoEntry: false });
  let preferred = 0;
  if (previous) {
    if (!previous.isFile() || previous.nlink !== 1 || previous.isSymbolicLink()) {
      throw new Error("Unsafe desktop asset port record");
    }
    const saved = previous.size <= 8 ? fs.readFileSync(state, "utf8").trim() : "";
    const candidate = Number(saved);
    if (/^\d{4,5}$/.test(saved) && candidate >= 1024 && candidate <= 65535 &&
        candidate !== Number(excludePort)) preferred = candidate;
  }

  let authority;
  const server = http.createServer((req, res) => serve(req, res, root, authority));
  let closing;
  const close = () => {
    closing ??= new Promise((resolve, reject) => {
      if (!server.listening) return resolve();
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    return closing;
  };
  try {
    // Persist a hint only. Never trust any responder on the remembered port.
    let port;
    if (preferred) {
      try {
        port = await listen(server, preferred);
      } catch (error) {
        if (!["EADDRINUSE", "EACCES", "EPERM"].includes(error.code)) throw error;
      }
    }
    for (let attempt = 0; !port && attempt < 8; attempt++) {
      port = await listen(server, 0);
      if (port === Number(excludePort)) {
        await new Promise((resolve) => server.close(resolve));
        port = undefined;
      }
    }
    if (!port) throw new Error("No available desktop asset port");
    if (port !== preferred) {
      const temp = path.join(profile, `.desktop-port-${randomUUID()}`);
      fs.writeFileSync(temp, String(port), { flag: "wx", mode: 0o600 });
      try {
        fs.renameSync(temp, state);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    }
    authority = `${HOST}:${port}`;
    server.unref();
    return { origin: `http://${authority}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { startDesktopAssets };
