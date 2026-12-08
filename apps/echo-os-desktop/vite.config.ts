/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import net from "node:net";
import { devSettings, devInstancePlugin } from "./scripts/dev-instance.mjs";
// @ts-expect-error untyped mjs helper in workspace package
import { createLayeredAliasPlugin } from "../../packages/web-shared/vite-layered-alias.mjs";
// @ts-expect-error untyped mjs helper in workspace package
import { createCompanionAssetsPlugin } from "../../packages/web-shared/vite-companion-assets.mjs";

const devInstance = devSettings(
  fileURLToPath(new URL("../..", import.meta.url)),
  "os",
);

import {
  rejectDefeatedCodeSplitting,
  rejectOversizedJavaScriptChunk,
} from "./scripts/build-warning-policy.mjs";
import {
  manualChunks as sharedManualChunks,
  packageNameFromNodeModule,
} from "./scripts/chunk-policy.mjs";

const MAX_JS_CHUNK_KIB = 900;

// The jsdom suite contains a few long lived, interaction-heavy appliance
// fixtures. Letting Vitest fan out to every host core makes those fixtures
// compete for timers and event-loop capacity, which turns otherwise isolated
// tests into order-sensitive timeouts. Keep a conservative default while
// allowing a CI/reference machine to tune it explicitly.
const configuredTestWorkers = Number.parseInt(
  process.env.ECHO_VITEST_MAX_WORKERS || "4",
  10,
);
const testMaxWorkers = Number.isFinite(configuredTestWorkers)
  ? Math.max(1, configuredTestWorkers)
  : 4;

const require = createRequire(import.meta.url);
const vitePackage = require("vite/package.json");

const gatewayTarget =
  process.env.ECHO_INTERNAL_GATEWAY_BASE_URL ||
  `http://127.0.0.1:${devInstance.ports.backend}`;

// While the dev backend is down or still booting, answer like the appliance's
// nginx does (deploy/provision/base/echo-nginx.conf: 502/504 -> 503
// appliance_starting with Retry-After). The desktop then shows
// "系统服务正在启动" and reconnects by itself instead of a dead-end
// "暂时无法连接系统服务" followed by the lock screen.
function answerBackendStarting(proxy: any) {
  proxy.on("error", (_err: unknown, _req: unknown, res: any) => {
    if (!res || typeof res.writeHead !== "function" || res.headersSent) return;
    res.writeHead(503, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Retry-After": "3",
    });
    res.end(
      JSON.stringify({
        detail: {
          code: "appliance_starting",
          message: "ECHO OS 正在启动，请稍后重试",
        },
      }),
    );
  });
}

const proxyConfig = {
  "/api/files/stream": {
    target: gatewayTarget,
    configure: answerBackendStarting,
    // Keep the browser's same-origin Host so the appliance trust middleware
    // can validate the request against the visible Echo OS origin.
    changeOrigin: false,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    on: {
      proxyReq: (proxyReq: any) => {
        proxyReq.setHeader("Connection", "keep-alive");
        proxyReq.setHeader("Cache-Control", "no-cache");
      },
    },
  },
  "/api/preview/stream": {
    target: gatewayTarget,
    configure: answerBackendStarting,
    changeOrigin: false,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    on: {
      proxyReq: (proxyReq: any) => {
        proxyReq.setHeader("Connection", "keep-alive");
        proxyReq.setHeader("Cache-Control", "no-cache");
      },
    },
  },
  "/api": {
    target: gatewayTarget,
    configure: answerBackendStarting,
    changeOrigin: false,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    ws: true,
    on: {
      proxyReq: (proxyReq: any, req: any, _res: any) => {
        if (req.headers.accept?.includes("text/event-stream")) {
          proxyReq.setHeader("Connection", "keep-alive");
          proxyReq.setHeader("Cache-Control", "no-cache");
        }
      },
      proxyRes: (proxyRes: any, req: any, _res: any) => {
        if (
          req.headers.accept?.includes("text/event-stream") ||
          (proxyRes.headers["content-type"] || "").includes("text/event-stream")
        ) {
          proxyRes.headers["cache-control"] = "no-cache";
          proxyRes.headers["x-accel-buffering"] = "no";
        }
      },
      error: (_err: any, _req: any, res: any) => {
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "proxy_error" }));
        }
      },
    },
  },
  "/v1": {
    target: gatewayTarget,
    changeOrigin: true,
    ws: true,
  },
  "/.well-known": {
    target: gatewayTarget,
    changeOrigin: true,
  },
  "/.a2a": {
    target: gatewayTarget,
    changeOrigin: true,
  },
};

function buildTracePlugin() {
  const tracePath = path.resolve("vite-transform-trace.log");
  return {
    name: "echo-build-trace",
    buildStart() {
      fs.writeFileSync(tracePath, "");
    },
    transform(_code: string, id: string) {
      fs.appendFileSync(tracePath, `${id}\n`);
      return null;
    },
  };
}

function chunkSizeGatePlugin() {
  return {
    name: "echo-chunk-size-gate",
    generateBundle(_options: unknown, bundle: Record<string, any>) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        rejectOversizedJavaScriptChunk(
          output.fileName,
          Buffer.byteLength(output.code, "utf8"),
          MAX_JS_CHUNK_KIB,
        );
      }
    },
  };
}

const WALLPAPER_DEV_CACHE_VALUE =
  "public, max-age=3600, stale-while-revalidate=86400";

function wallpaperDevCachePlugin() {
  return {
    name: "echo-wallpaper-dev-cache",
    configureServer(server: {
      httpServer?: any;
      config?: { server?: { host?: string | boolean } };
      middlewares: {
        use: (
          fn: (
            req: { method?: string; url?: string },
            res: {
              setHeader: (name: string, value: string | string[]) => unknown;
              writeHead: (...args: any[]) => unknown;
            },
            next: () => void,
          ) => void,
        ) => void;
      };
    }) {
      // Bind a loopback-only ::1 companion socket so Windows `localhost` requests
      // do not stall 2s waiting on an unreachable IPv6 loopback before 127.0.0.1.
      const httpServer = server.httpServer;
      if (
        httpServer &&
        (server.config?.server?.host === "127.0.0.1" ||
          server.config?.server?.host === undefined)
      ) {
        httpServer.once("listening", () => {
          const addr = httpServer.address?.();
          if (!addr || typeof addr === "string" || !addr.port) return;
          const v6Server = net.createServer((sock) => {
            httpServer.emit("connection", sock);
          });
          v6Server.on("error", () => {
            // IPv6 disabled or ::1 port already bound; keep IPv4 listener only.
          });
          v6Server.listen(addr.port, "::1");
          httpServer.once("close", () => {
            v6Server.close();
          });
        });
      }

      server.middlewares.use((req, res, next) => {
        if (
          (req.method === "GET" || req.method === "HEAD") &&
          req.url &&
          /^\/(echo|tv\/wallpapers|images\/browser-wallpapers)\/[^?]*\.(webp|jpg|jpeg|png)(\?.*)?$/i.test(
            req.url,
          )
        ) {
          const origSetHeader = res.setHeader.bind(res);
          const origWriteHead = res.writeHead.bind(res);
          res.setHeader = ((name: string, value: string | string[]) => {
            if (name.toLowerCase() === "cache-control") {
              return origSetHeader(name, WALLPAPER_DEV_CACHE_VALUE);
            }
            return origSetHeader(name, value);
          }) as typeof res.setHeader;
          res.writeHead = ((statusCode: number, ...rest: any[]) => {
            origSetHeader("Cache-Control", WALLPAPER_DEV_CACHE_VALUE);
            const maybeHeaders = rest[rest.length - 1];
            if (maybeHeaders && typeof maybeHeaders === "object") {
              for (const k of Object.keys(maybeHeaders)) {
                if (k.toLowerCase() === "cache-control") {
                  maybeHeaders[k] = WALLPAPER_DEV_CACHE_VALUE;
                }
              }
            }
            return origWriteHead(statusCode, ...rest);
          }) as typeof res.writeHead;
          origSetHeader("Cache-Control", WALLPAPER_DEV_CACHE_VALUE);
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  define: {
    __VITE_VERSION__: JSON.stringify(vitePackage.version),
    // About this device shows the release it was built from.
    __ECHO_OS_VERSION__: JSON.stringify(require("./package.json").version),
  },
  plugins: [
    createLayeredAliasPlugin({
      appSrcDir: fileURLToPath(new URL("./src", import.meta.url)),
      sharedSrcDir: fileURLToPath(
        new URL("../../packages/web-shared/src", import.meta.url),
      ),
      mermaidRealPath: fileURLToPath(
        new URL(
          "./node_modules/mermaid/dist/mermaid.core.mjs",
          import.meta.url,
        ),
      ),
    }),
    devInstancePlugin("os"),
    createCompanionAssetsPlugin({
      assetsDir: fileURLToPath(
        new URL("../../packages/electron-shared/companion-assets", import.meta.url),
      ),
    }),
    ...(process.env.ECHO_BUILD_TRACE === "1" ? [buildTracePlugin()] : []),
    wallpaperDevCachePlugin(),
    chunkSizeGatePlugin(),
    react(),
  ],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
    ],
  },
  server: {
    port: devInstance.ports.frontend,
    host: process.env.ECHO_DEV_HOST || "127.0.0.1",
    fs: {
      allow: ["../.."],
      deny: ["**/data/**", "**/.echo-*/**", "**/.env*", "**/.git/**"],
    },
    proxy: proxyConfig,
  },
  preview: {
    port: devInstance.ports.frontend,
    host: process.env.ECHO_DEV_HOST || "127.0.0.1",
    proxy: proxyConfig,
  },
  build: {
    target: "es2022",
    cssTarget: "chrome120",
    outDir: "dist",
    sourcemap: process.env.ECHO_SOURCEMAP === "1" ? "hidden" : false,
    reportCompressedSize: true,
    // Heavy editors/diagram engines stay lazy and package-split below. Keep
    // this as a real regression gate: raising it can silently collapse those
    // dynamic boundaries back into multi-megabyte parse units.
    chunkSizeWarningLimit: MAX_JS_CHUNK_KIB,
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        rejectDefeatedCodeSplitting(warning.code, warning.message);
        defaultHandler(warning);
      },
      output: {
        manualChunks(id) {
          const sharedChunk = sharedManualChunks(id);
          if (sharedChunk) return sharedChunk;
          const normalized = id.replace(/\\/g, "/");
          const pkg = packageNameFromNodeModule(id);
          if (normalized.includes("node_modules/@xyflow/")) {
            return "xyflow";
          }
          if (
            pkg === "lucide-react" ||
            pkg === "class-variance-authority" ||
            pkg === "clsx" ||
            pkg === "tailwind-merge"
          ) {
            return "ui-foundation";
          }
          return pkg === "katex" ? "katex" : undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["../../packages/web-shared/src/test/setup.ts"],
    // Electron tests execute with Node's test runner (and some require
    // native-only globals), so running a bare `vitest` command must not try to
    // collect them as jsdom suites. Keep the exclusion here as the source of
    // truth instead of relying on every package script to repeat it.
    exclude: [
      "node_modules/**",
      "dist/**",
      "e2e/**",
      "electron/**/*.test.cjs",
      "electron/**/*.node-test.cjs",
      "scripts/**/*.test.mjs",
    ],
    maxWorkers: testMaxWorkers,
  },
});
