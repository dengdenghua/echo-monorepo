/// <reference types="vitest" />
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import { createHash } from "node:crypto";
import { fileURLToPath } from "url";
import { createRequire } from "module";
import type { ClientRequest, IncomingMessage, ServerResponse } from "node:http";
import path from "path";
import fs from "fs";
import { devSettings, devInstancePlugin } from "./scripts/dev-instance.mjs";
// @ts-expect-error untyped mjs helper in workspace package
import { createLayeredAliasPlugin } from "../../packages/web-shared/vite-layered-alias.mjs";
// @ts-expect-error untyped mjs helper in workspace package
import { createCompanionAssetsPlugin } from "../../packages/web-shared/vite-companion-assets.mjs";

const devInstance = devSettings(
  fileURLToPath(new URL("../..", import.meta.url)),
  "ai",
);

const configuredTestWorkers = Number.parseInt(
  process.env.ECHO_VITEST_MAX_WORKERS || (process.platform === "win32" ? "2" : "4"),
  10,
);
const testMaxWorkers = Number.isFinite(configuredTestWorkers)
  ? Math.max(1, configuredTestWorkers)
  : 4;

import { WEB_BUILD_DEDUPLICATED_PET_ASSETS } from "./config/public-asset-dedup";

const require = createRequire(import.meta.url);
const vitePackage = require("vite/package.json");

function sha256File(filename: string): string {
  return createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
}

function omitDuplicatePetAssetsFromWebBuild(): Plugin {
  let rootDir = "";
  let outputDir = "";

  return {
    name: "echo-omit-duplicate-pet-authoring-assets",
    apply: "build",
    configResolved(config) {
      rootDir = config.root;
      outputDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const asset of WEB_BUILD_DEDUPLICATED_PET_ASSETS) {
        const publicSource = path.resolve(rootDir, "public", asset.publicPath);
        const canonicalSource = path.resolve(rootDir, asset.canonicalPath);
        if (!fs.existsSync(publicSource) || !fs.existsSync(canonicalSource)) {
          continue;
        }
        if (
          fs.statSync(publicSource).size !==
            fs.statSync(canonicalSource).size ||
          sha256File(publicSource) !== sha256File(canonicalSource)
        ) {
          throw new Error(
            `Pet asset copies diverged; keep the web copy until its loading contract is explicit: ${asset.publicPath}`,
          );
        }
        fs.rmSync(path.resolve(outputDir, asset.publicPath), { force: true });
      }
    },
  };
}

const gatewayTarget =
  process.env.ECHO_INTERNAL_GATEWAY_BASE_URL ||
  `http://127.0.0.1:${devInstance.ports.backend}`;

function packageNameFromNodeModule(id: string): string | null {
  const normalized = id.replace(/\\/g, "/");
  const marker = "/node_modules/";
  const markerIndex = normalized.lastIndexOf(marker);
  if (markerIndex < 0) return null;
  const rest = normalized.slice(markerIndex + marker.length);
  const parts = rest.split("/");
  if (parts[0]?.startsWith("@")) {
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return parts[0] || null;
}

const proxyConfig = {
  "/api/files/stream": {
    target: gatewayTarget,
    changeOrigin: true,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    on: {
      proxyReq: (proxyReq: ClientRequest) => {
        proxyReq.setHeader("Connection", "keep-alive");
        proxyReq.setHeader("Cache-Control", "no-cache");
      },
    },
  },
  "/api/preview/stream": {
    target: gatewayTarget,
    changeOrigin: true,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    on: {
      proxyReq: (proxyReq: ClientRequest) => {
        proxyReq.setHeader("Connection", "keep-alive");
        proxyReq.setHeader("Cache-Control", "no-cache");
      },
    },
  },
  "/api": {
    target: gatewayTarget,
    changeOrigin: true,
    secure: false,
    timeout: 0,
    proxyTimeout: 0,
    ws: true,
    on: {
      proxyReq: (
        proxyReq: ClientRequest,
        req: IncomingMessage,
        _res: ServerResponse,
      ) => {
        if (req.headers.accept?.includes("text/event-stream")) {
          proxyReq.setHeader("Connection", "keep-alive");
          proxyReq.setHeader("Cache-Control", "no-cache");
        }
      },
      proxyRes: (
        proxyRes: IncomingMessage,
        req: IncomingMessage,
        _res: ServerResponse,
      ) => {
        if (
          req.headers.accept?.includes("text/event-stream") ||
          (proxyRes.headers["content-type"] || "").includes("text/event-stream")
        ) {
          proxyRes.headers["cache-control"] = "no-cache";
          proxyRes.headers["x-accel-buffering"] = "no";
        }
      },
      error: (_err: Error, _req: IncomingMessage, res: ServerResponse) => {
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
  // Keep aligned with electron/desktop-protocol.cjs BACKEND_ROUTE_PREFIXES;
  // the bootstrap overlay polls /readyz same-origin relative in dev too.
  "/readyz": {
    target: gatewayTarget,
    changeOrigin: true,
  },
  "/livez": {
    target: gatewayTarget,
    changeOrigin: true,
  },
  "/media": {
    target: gatewayTarget,
    changeOrigin: true,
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

export default defineConfig({
  // The desktop serves a fixed echo-app://app origin. Nested routes must
  // resolve assets from that origin, including after a full-page reload.
  base: "/",
  define: {
    __VITE_VERSION__: JSON.stringify(vitePackage.version),
  },
  plugins: [
    createLayeredAliasPlugin({
      appSrcDir: fileURLToPath(new URL("./src", import.meta.url)),
      sharedSrcDir: fileURLToPath(
        new URL("../../packages/web-shared/src", import.meta.url),
      ),
      mermaidRealPath: fileURLToPath(
        new URL(
          "./node_modules/mermaid/dist/mermaid.esm.min.mjs",
          import.meta.url,
        ),
      ),
    }),
    devInstancePlugin("ai"),
    omitDuplicatePetAssetsFromWebBuild(),
    createCompanionAssetsPlugin({
      assetsDir: fileURLToPath(
        new URL("../../packages/electron-shared/companion-assets", import.meta.url),
      ),
    }),
    ...(process.env.ECHO_BUILD_TRACE === "1" ? [buildTracePlugin()] : []),
    react(),
    // Build-size audit capability. Gated behind an env var so ordinary
    // `pnpm build` output is unaffected. Run a report with:
    //   ECHO_VISUALIZER=1 pnpm build
    // and open `dist/stats.html` (or `--report` for rollup console output).
    ...(process.env.ECHO_VISUALIZER === "1"
      ? [
          visualizer({
            filename: "dist/stats.html",
            gzipSize: true,
            brotliSize: true,
          }),
        ]
      : []),
  ],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "@tanstack/react-query",
      "@codemirror/state",
      "@codemirror/view",
    ],
  },
  server: {
    // PORT is honoured so a supervisor that assigns a free port (the IDE
    // preview pane) can run alongside a dev server already holding 3310.
    // FRONTEND_PORT stays the explicit override and wins.
    port: devInstance.ports.frontend,
    // This server proxies privileged backend APIs. Network exposure must
    // be an explicit deployment choice, even when the backend is loopback.
    host: process.env.FRONTEND_HOST || "127.0.0.1",
    fs: { allow: ["../.."] },
    proxy: proxyConfig,
  },
  preview: {
    port: devInstance.ports.frontend,
    host: process.env.FRONTEND_HOST || "127.0.0.1",
    proxy: proxyConfig,
  },
  build: {
    outDir: "dist",
    target: ["es2022", "chrome120"],
    sourcemap: process.env.ECHO_SOURCEMAP === "1" ? "hidden" : false,
    reportCompressedSize: true,
    // Most heavy engines are split below 800 KB. Mermaid's
    // architectureDiagram implementation is a single upstream lazy chunk
    // (~1.35 MB minified, ~350 KB gzip), so keep the warning threshold just
    // above that known on-demand boundary while still catching larger chunks.
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        // Rollup otherwise emits hundreds of sub-kilobyte shared chunks for
        // icons and small helpers. Merge safe automatic fragments while the
        // explicit heavy-engine boundaries below remain intact.
        experimentalMinChunkSize: 4_000,
        manualChunks(id) {
          // Vite's preload helper is imported by the entry and every dynamic
          // boundary. Without a stable home Rollup can attach it to a large
          // lazy feature chunk, which then makes that feature an accidental
          // entry preload (Markdown, CodeMirror and Mermaid have all been
          // observed here). Keep the tiny runtime independent.
          if (id === "\0vite/preload-helper.js") {
            return "vite-runtime";
          }

          const normalized = id.replace(/\\/g, "/");
          const pkg = packageNameFromNodeModule(id);

          if (pkg === "zod") {
            return "vendor-zod";
          }
          if (pkg === "ai" || pkg?.startsWith("@ai-sdk/")) {
            return "vendor-ai-sdk";
          }
          if (normalized.includes("/packages/web-shared/src/components/workspace/chat-input-box/")) {
            return "workspace-composer";
          }

          if (
            id.includes("node_modules/react-dom") ||
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-router-dom")
          ) {
            return "react-vendor";
          }
          if (id.includes("node_modules/@radix-ui/")) {
            return "ui-radix";
          }
          // These tiny, shell-wide UI dependencies otherwise become dozens
          // of shared icon/helper chunks across lazy routes. Keeping them in
          // one modest foundation chunk also prevents a dynamic renderer's
          // manual chunk from claiming shared class-name helpers and turning
          // itself into an entry dependency.
          if (
            pkg === "lucide-react" ||
            pkg === "class-variance-authority" ||
            pkg === "clsx" ||
            pkg === "tailwind-merge"
          ) {
            return "ui-foundation";
          }

          if (id.includes("node_modules/@tanstack/")) {
            return "query-virtual";
          }
          if (pkg === "lodash-es") {
            return "lodash-es";
          }
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    // 488 files run in parallel on CI; a whole test can legitimately take
    // longer than the 5s default when workers contend for CPU. A gate that
    // fails at random teaches everyone to ignore red, so leave headroom.
    testTimeout: 15_000,
    maxWorkers: testMaxWorkers,
    // Streamdown imports KaTeX CSS. Keep it in Vite's transform pipeline
    // instead of asking Node's ESM loader to execute the stylesheet.
    // CodeMirror must also use Vite's singleton resolution in component tests.
    server: { deps: { inline: ["streamdown", /codemirror/] } },
    globals: true,
    setupFiles: ["../../packages/web-shared/src/test/setup.ts"],
    include: [
      "src/**/*.{test,spec}.{ts,tsx}",
      "../../packages/web-shared/src/**/*.{test,spec}.{ts,tsx}",
      "vite.config.test.ts",
    ],
    exclude: [
      "node_modules/**",
      "dist/**",
      "release/**",
      "e2e/**",
      "src/**/_tmp_*.test.{ts,tsx}",
    ],
    projects: [
      { extends: true, test: { name: "app" } },
      // The Electron main-process modules (electron/*.cjs) run in Node, so
      // their tests get a plain Node environment without jsdom or the DOM
      // setup file above.
      {
        test: {
          name: "electron",
          maxWorkers: testMaxWorkers,
          environment: "node",
          include: [
            "electron/**/*.test.mjs",
            "../../packages/electron-shared/**/*.test.mjs",
          ],
          exclude: [
            // node:test suites run in the root test:electron-shared command.
            "../../packages/electron-shared/desktop-assets.test.mjs",
            "../../packages/electron-shared/echo-shell-host.test.mjs",
            "../../packages/electron-shared/echo-shell-launcher.test.mjs",
            "../../packages/electron-shared/native-overlay.test.mjs",
            "../../packages/electron-shared/zero-config-bootstrap.test.mjs",
          ],
          testTimeout: 15_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      // Ratchet thresholds — set slightly below current levels to prevent
      // regression while allowing incremental improvement over time.
      // Goal: ratchet up until we reach 80/75/80/80.
      // Current actual (2026-08-03): lines 51.03 / branches 48.59 /
      // functions 38.29 / statements 50.01.
      thresholds: {
        lines: 51,
        branches: 48,
        functions: 38,
        statements: 50,
      },
    },
  },
});
