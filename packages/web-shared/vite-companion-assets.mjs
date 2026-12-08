import fs from "node:fs";
import path from "node:path";

const ALLOWED_ASSET_RE = /^\/companion-assets\/([a-z0-9_-]+\.(?:png|webp|gif|js))(?:\?.*)?$/i;
const BRAND_ASSET_RE = /^\/brands\/[^/?#]+\.(?:png|svg|webp|ico)(?:\?.*)?$/i;
const BRAND_CACHE_VALUE = "public, max-age=3600";

const MIME_TYPES = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".js": "application/javascript; charset=utf-8",
};

function attachAssetMiddleware(middlewares, assetsDir) {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url || "";
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      BRAND_ASSET_RE.test(rawUrl)
    ) {
      const origSetHeader = res.setHeader.bind(res);
      const origWriteHead = res.writeHead.bind(res);
      res.setHeader = (name, value) => {
        if (String(name).toLowerCase() === "cache-control") {
          return origSetHeader(name, BRAND_CACHE_VALUE);
        }
        return origSetHeader(name, value);
      };
      res.writeHead = (statusCode, ...rest) => {
        origSetHeader("Cache-Control", BRAND_CACHE_VALUE);
        const maybeHeaders = rest[rest.length - 1];
        if (maybeHeaders && typeof maybeHeaders === "object") {
          for (const key of Object.keys(maybeHeaders)) {
            if (key.toLowerCase() === "cache-control") {
              maybeHeaders[key] = BRAND_CACHE_VALUE;
            }
          }
        }
        return origWriteHead(statusCode, ...rest);
      };
      origSetHeader("Cache-Control", BRAND_CACHE_VALUE);
      return next();
    }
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
