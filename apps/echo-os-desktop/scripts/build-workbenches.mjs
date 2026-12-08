import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { build } from "vite";

import { createLayeredAliasPlugin } from "../../../packages/web-shared/vite-layered-alias.mjs";
import { manualChunks } from "./chunk-policy.mjs";

const frontendDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repositoryDir = path.resolve(frontendDir, "../..");
const sourceDir = path.join(frontendDir, "src");
const sharedSourceDir = path.resolve(repositoryDir, "packages/web-shared/src");

const DEFAULT_OPTIONAL_WORKBENCHES = ["design", "narrative_studio", "community"];
const ALL_WORKBENCHES = [
  "design",
  "narrative_studio",
  "intelligence",
  "community",
];

function resolveWorkbenchTargets(argv) {
  const skip =
    argv.includes("--skip") ||
    process.env.ECHO_SKIP_OPTIONAL_WORKBENCHES === "1";
  if (skip) {
    return { skip: true, targets: [], ifMissing: false };
  }

  const all = argv.includes("--all");
  const ifMissing =
    argv.includes("--if-missing") ||
    process.env.ECHO_WORKBENCH_BUILD_MODE === "if-missing";

  const onlyArg = argv.find((arg) => arg.startsWith("--only="));
  if (onlyArg) {
    const requested = onlyArg
      .slice("--only=".length)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const unknown = requested.filter((item) => !ALL_WORKBENCHES.includes(item));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown workbench application(s): ${unknown.join(", ")}. Expected one of: ${ALL_WORKBENCHES.join(", ")}`,
      );
    }
    return { skip: false, targets: requested, ifMissing };
  }

  return {
    skip: false,
    targets: all ? ALL_WORKBENCHES : DEFAULT_OPTIONAL_WORKBENCHES,
    ifMissing,
  };
}

const { skip, targets, ifMissing } = resolveWorkbenchTargets(
  process.argv.slice(2),
);

if (skip) {
  console.log(
    "[build-workbenches] Skipped optional workbench packages (ECHO_SKIP_OPTIONAL_WORKBENCHES=1 / --skip).",
  );
  process.exit(0);
}

const mermaidRealPath = path.join(
  frontendDir,
  "node_modules/mermaid/dist/mermaid.esm.min.mjs",
);

let builtCount = 0;
let skippedCount = 0;

for (const application of targets) {
  const outDir = path.join(
    repositoryDir,
    "extensions/workbench-apps",
    application,
    "dist",
  );
  if (ifMissing && fs.existsSync(path.join(outDir, "index.html"))) {
    skippedCount += 1;
    continue;
  }

  const applicationRoot = path.join(frontendDir, "workbenches", application);
  await build({
    configFile: false,
    root: applicationRoot,
    base: "./",
    plugins: [
      createLayeredAliasPlugin({
        appSrcDir: sourceDir,
        sharedSrcDir: sharedSourceDir,
        mermaidRealPath,
      }),
      react(),
    ],
    css: { postcss: path.join(frontendDir, "postcss.config.js") },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: process.env.ECHO_SOURCEMAP === "1" ? "hidden" : false,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: { manualChunks },
      },
    },
  });
  builtCount += 1;
}

console.log(
  `[build-workbenches] built ${builtCount}, skipped ${skippedCount} (targets: ${targets.join(", ")}).`,
);
