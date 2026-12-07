import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "../../../packages/electron-shared/echo-shell-host.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, "..");
const MONOREPO_ROOT = path.resolve(APP_ROOT, "..", "..");
const WORKSPACE_ROOT = path.resolve(MONOREPO_ROOT, "..");
const pkg = JSON.parse(
  fs.readFileSync(path.join(APP_ROOT, "package.json"), "utf8"),
);

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const devUrlArg = args.find((a) => a.startsWith("--url="));
const devUrl = devUrlArg ? devUrlArg.slice("--url=".length) : "";

const result = await launchEchoShellApp({
  appName: "Echo AI",
  appVersion: pkg.version || "0.2.0",
  distDir: path.join(APP_ROOT, "dist"),
  devUrl,
  smoke,
  searchRoots: [MONOREPO_ROOT, WORKSPACE_ROOT],
});

if (smoke) {
  console.log(JSON.stringify(result, null, 2));
}
