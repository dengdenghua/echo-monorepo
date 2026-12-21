// Compile only the selected app's shared input box, entirely in memory.
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";
import { createLayeredAliasPlugin } from "../vite-layered-alias.mjs";

const target = process.argv[2];
if (!["ai", "os"].includes(target)) throw new Error("expected_ai_or_os");
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const app = target === "ai" ? "echo-ai-web" : "echo-os-desktop";
const appSrcDir = path.join(repo, "apps", app, "src");
const sharedSrcDir = path.join(repo, "packages/web-shared/src");

const output = await build({
  root: path.dirname(appSrcDir),
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: "error",
  plugins: [createLayeredAliasPlugin({ appSrcDir, sharedSrcDir }), react()],
  resolve: {
    dedupe: ["react", "react-dom", "react-router-dom", "@tanstack/react-query"],
  },
  build: {
    write: false,
    target: "chrome120",
    cssCodeSplit: false,
    rollupOptions: {
      input: fileURLToPath(
        new URL(
          process.argv[3] === "choices"
            ? "./computer-choices.tsx"
            : "./computer-composer.tsx",
          import.meta.url,
        ),
      ),
      output: { inlineDynamicImports: true },
    },
  },
});
const chunks = [output].flat().flatMap((o) => o.output);
const entry = chunks.filter((c) => c.type === "chunk");
const styles = chunks.filter(
  (c) => c.type === "asset" && c.fileName.endsWith(".css"),
);
if (entry.length !== 1 || !entry[0].isEntry || styles.length !== 1)
  throw new Error("unexpected_composer_build");
process.stdout.write(
  JSON.stringify({ "app.js": entry[0].code, "app.css": styles[0].source }),
);
