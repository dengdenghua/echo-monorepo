// Keep each Vite build in its own process to bound memory use.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptsDir, "../../..");
const builder = fileURLToPath(
  new URL("./build-local-workbench.mjs", import.meta.url),
);

const DEFAULT_OPTIONAL_WORKBENCHES = [
  "projects",
  "design",
  "narrative_studio",
  "community",
];
const ALL_WORKBENCHES = [
  "projects",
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

let builtCount = 0;
let skippedCount = 0;

for (const id of targets) {
  const entryHtml = path.join(
    repoRoot,
    "extensions/workbench-apps",
    id,
    "dist/index.html",
  );
  if (ifMissing && fs.existsSync(entryHtml)) {
    skippedCount += 1;
    continue;
  }
  execFileSync(process.execPath, [builder, id], {
    stdio: "inherit",
    windowsHide: true,
  });
  builtCount += 1;
}

console.log(
  `[build-workbenches] built ${builtCount}, skipped ${skippedCount} (targets: ${targets.join(", ")}).`,
);
