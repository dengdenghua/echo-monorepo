import { build } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { manualChunks } from "./chunk-policy.mjs";
import { createLayeredAliasPlugin } from "../../../packages/web-shared/vite-layered-alias.mjs";

const frontendDir = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const repositoryDir = path.resolve(frontendDir, "../..");
const sourceDir = path.join(frontendDir, "src");
const sharedSourceDir = path.resolve(repositoryDir, "packages/web-shared/src");

const applications = [
  "paper-trading",
  "design",
  "narrative_studio",
  "self_evolution",
  "intelligence",
  "community",
];

const mermaidRealPath = path.join(
  frontendDir,
  "node_modules/mermaid/dist/mermaid.esm.min.mjs",
);

for (const application of applications) {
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
      outDir: path.join(
        repositoryDir,
        "extensions/workbench-apps",
        application,
        "dist",
      ),
      emptyOutDir: true,
      sourcemap: process.env.ECHO_SOURCEMAP === "1" ? "hidden" : false,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: { manualChunks },
      },
    },
  });
}
