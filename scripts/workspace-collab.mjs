// Usage: pnpm test:e2e:workspace [ai|os] [Playwright test options]
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "test-results", "workspace-collab");
const python = join(
  root,
  ".venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
const only = ["ai", "os"].includes(args[0]) ? args.shift() : null;
if (
  process.env.ECHO_E2E_REUSE_SERVER === "1" ||
  args.some((arg) => /^(-c|--config(?:=|$)|--output(?:=|$))/.test(arg))
) {
  throw new Error(
    "Workspace tests require fresh local servers, the full-stack config and isolated output.",
  );
}
if (!args.includes("--headed")) args.push("--headed");

// Keep development logins, external provider credentials and custom host
// routing out of these disposable full-stack instances.
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (
    /^(ECHO_|AWS_|CODEX_|CODEBUDDY_|ANTHROPIC_|OPENAI_|VITE_|PW_TEST_CONNECT_)/i.test(
      key,
    )
  ) {
    delete env[key];
  }
}
Object.assign(env, {
  PYTHON: python,
  PYTHONUTF8: "1",
  PYTHONPATH: [join(output, "deps"), process.env.PYTHONPATH]
    .filter(Boolean)
    .join(delimiter),
  ECHO_E2E_TEST_MATCH: "workspace-collab.spec.ts",
  ECHO_E2E_REUSE_SERVER: "0",
  ECHO_ENV: "development",
  GATEWAY_HOST: "127.0.0.1",
  AWS_EC2_METADATA_DISABLED: "true",
  NO_PROXY: "localhost,127.0.0.1,::1",
});
if (process.env.ECHO_E2E_BROWSER_CHANNEL) {
  env.ECHO_E2E_BROWSER_CHANNEL = process.env.ECHO_E2E_BROWSER_CHANNEL;
}

if (!args.includes("--list") && !args.includes("--help")) {
  const check = spawnSync(
    python,
    [
      "-c",
      "import boto3; from packaging.specifiers import SpecifierSet; raise SystemExit(boto3.__version__ not in SpecifierSet('>=1.35,<2'))",
    ],
    { cwd: root, env },
  );
  if (check.error) throw check.error;
  if (check.status !== 0) {
    throw new Error(
      "Install the test SDK first: uv pip install --target test-results/workspace-collab/deps -r scripts/requirements-workspace-e2e.txt",
    );
  }
}

for (const [app, folder, port] of [
  ["ai", "echo-ai-web", 13571],
  ["os", "echo-os-desktop", 13572],
]) {
  if (only && only !== app) continue;
  const cwd = join(root, "apps", folder);
  const state = join(output, app, "state");
  const cli = createRequire(join(cwd, "package.json")).resolve(
    "@playwright/test/cli",
  );
  console.log(`\nWorkspace collaboration · ${folder}`);
  const result = spawnSync(
    process.execPath,
    [
      cli,
      "test",
      "--config",
      "playwright.full.config.ts",
      "--output",
      join(output, app, "artifacts"),
      ...args,
    ],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...env,
        FRONTEND_PORT: String(port),
        GATEWAY_PORT: String(port + 5000),
        ECHO_TENTACLE_WS_PORT: String(port + 4000),
        ECHO_DEVICE_LINK_PORT: String(port + 4000),
        ECHO_E2E_STATE_ROOT: state,
        ECHO_CODEX_SOURCE_HOME: join(state, "codex-source-home"),
        ECHO_CODEX_EXECUTABLE: join(state, "offline", "codex"),
        ECHO_CODEBUDDY_BIN: join(state, "offline", "codebuddy"),
        AWS_CONFIG_FILE: join(state, "aws", "config"),
        AWS_SHARED_CREDENTIALS_FILE: join(state, "aws", "credentials"),
      },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  if (result.signal) break;
}
