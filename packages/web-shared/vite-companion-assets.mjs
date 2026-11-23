import fs from "node:fs";
import path from "node:path";

const ALLOWED_ASSET_RE = /^\/companion-assets\/([a-z0-9_-]+\.(?:png|webp|gif|js))(?:\?.*)?$/i;

const MIME_TYPES = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".js": "application/javascript; charset=utf-8",
};

function attachAssetMiddleware(middlewares, assetsDir) {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url || "";
    const match = ALLOWED_ASSET_RE.exec(rawUrl);
    if (!match) return next();
    const filename = match[1];
    const resolved = path.resolve(assetsDir, filename);
    if (!resolved.startsWith(path.resolve(assetsDir) + path.sep)) {
      res.statusCode = 403;
      res.end("Forbidden");
      return;
    }
    if (!fs.existsSync(resolved)) return next();
    const ext = path.extname(filename).toLowerCase();
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=3600");
    fs.createReadStream(resolved).pipe(res);
  });
}

export function createCompanionAssetsPlugin({ assetsDir }) {
  let outDir = "";
  let isBuild = false;

  return {
    name: "echo-companion-assets",
    configResolved(config) {
      isBuild = config.command === "build";
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      attachAssetMiddleware(server.middlewares, assetsDir);
    },
    configurePreviewServer(server) {
      attachAssetMiddleware(server.middlewares, assetsDir);
    },
    closeBundle() {
      if (!isBuild || !outDir || !fs.existsSync(assetsDir)) return;
      const targetDir = path.join(outDir, "companion-assets");
      fs.mkdirSync(targetDir, { recursive: true });
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!/\.(png|webp|gif)$/i.test(entry.name)) continue;
        fs.copyFileSync(
          path.join(assetsDir, entry.name),
          path.join(targetDir, entry.name),
        );
      }
    },
  };
}
