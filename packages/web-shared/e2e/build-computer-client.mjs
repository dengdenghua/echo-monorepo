// Build just the shared product client. Emit the bundle on stdout so the
// caller doesn't need to serve a test directory or leave a dist tree behind.
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  plugins: [createLayeredAliasPlugin({ appSrcDir, sharedSrcDir })],
  build: {
    write: false,
    lib: {
      entry: fileURLToPath(new URL("./computer-client.ts", import.meta.url)),
      name: "EchoTrial",
      formats: ["iife"],
    },
  },
});
const chunks = [output].flat().flatMap((o) => o.output);
if (chunks.length !== 1 || !chunks[0].isEntry)
  throw new Error("unexpected_client_build");
process.stdout.write(chunks[0].code);
