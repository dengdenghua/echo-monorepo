// From the repo root, with the Python venv and Playwright Chromium installed:
// pnpm.cmd --filter @echo/os-desktop exec playwright test e2e/tv-handoff --workers=1 --reporter=list
// Set ECHO_E2E_BROWSER_CHANNEL=msedge to use an installed Edge binary instead.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { build, type Plugin } from "vite";
import { createLayeredAliasPlugin } from "../../../../packages/web-shared/vite-layered-alias.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "../..");
const repo = resolve(app, "../..");
const api = "/api/appliance/tv-os";
type Session = { origin: string; name: string; value: string };

test.use({
  channel: process.env.ECHO_E2E_BROWSER_CHANNEL || undefined,
  trace: "off",
  screenshot: "off",
  video: "off",
});

// Only bundle the two production endpoints and their inbox in memory. Do not
// pick up local Vite overrides, an existing server, or a developer's .env.
async function bundleClient() {
  const built = await build({
    root: app,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: "error",
    plugins: [createLayeredAliasPlugin({
      appSrcDir: resolve(app, "src"),
      sharedSrcDir: resolve(repo, "packages/web-shared/src"),
      mermaidRealPath: "",
    }) as Plugin],
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.VITE_BACKEND_BASE_URL": '""',
    },
    resolve: { dedupe: ["react", "react-dom"] },
    build: {
      write: false,
      target: "esnext",
      lib: { entry: resolve(here, "client.tsx"), formats: ["iife"], name: "EchoHandoff" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const output = Array.isArray(built) ? built[0] : built;
  if (!output || !("output" in output)) throw new Error("Expected a one-shot client bundle");
  const chunk = output.output.find((item) => item.type === "chunk" && item.isEntry);
  if (chunk?.type !== "chunk") throw new Error("Missing TV handoff client bundle");
  return chunk.code;
}

async function withServer(run: (session: Session) => Promise<void>) {
  const python = resolve(repo, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const child = spawn(python, ["-I", "-B", "-u", resolve(here, "server.py")], {
    cwd: here,
    windowsHide: true,
    env: { PATH, SystemRoot, TEMP, TMP },
  });
  let errors = "";
  child.stderr.on("data", (data) => { errors += data; });
  child.on("error", (error) => { errors += error.message; });
  const closed = new Promise<number | null>((done) => child.once("close", done));
  const lines = createInterface({ input: child.stdout });
  try {
    const line = await lines[Symbol.asyncIterator]().next();
    if (line.done) throw new Error(`TV server failed to start: ${errors}`);
    await run(JSON.parse(line.value));
  } finally {
    lines.close();
    child.stdin.end();
    const timeout = setTimeout(() => child.kill(), 8000);
    const code = await closed;
    clearTimeout(timeout);
    if (code !== 0) throw new Error(`TV server exited with ${code}: ${errors}`);
  }
}

async function openClient(context: BrowserContext, session: Session, source: string) {
  const { name, value, origin } = session;
  await context.addCookies([{ name, value, url: origin, httpOnly: true, sameSite: "Strict" }]);
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  await page.goto(origin);
  await page.addScriptTag({ content: source });
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeVisible();
  return page;
}

async function deliver(page: Page, name: string) {
  const response = page.waitForResponse("**" + api + "/handoffs");
  await page.getByRole("button", { name, exact: true }).click();
  const sent = await response;
  expect(sent.status()).toBe(200);
  expect(sent.request().postData()).not.toContain("private desktop");
  const { command } = await sent.json();
  expect(command.type).toBe("workspace.handoff");
  return command;
}

test("independent desktop and TV clients confirm queued and live handoffs", async ({ browser }) => {
  test.setTimeout(90_000);
  const source = await bundleClient();
  await withServer(async (session) => {
    const sender = await browser.newContext({ serviceWorkers: "block" });
    const receiver = await browser.newContext({ serviceWorkers: "block" });
    try {
      const desktop = await openClient(sender, session, source);
      const tv = await openClient(receiver, session, source);
      const receipts: string[] = [];
      const checks: string[] = [];
      let polls = 0;
      tv.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (path === api + "/commands/pending") polls++;
        if (request.method() === "POST" && path.endsWith("/receipt")) receipts.push(path);
      });
      desktop.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() === "GET" && path.endsWith("/receipt")) checks.push(path);
      });

      // First send before connecting the TV. Same origin, isolated storage.
      const thread = await deliver(desktop, "Send thread");
      await expect(desktop.locator("#states")).toHaveText("queued");
      await expect(desktop.locator("li")).toContainText("private desktop draft");
      await expect(tv.locator("li")).toHaveCount(0);
      const handoffId = await desktop.locator("li").getAttribute("data-id");
      expect(thread.payload).toEqual({ handoffId, title: "设计评审", threadId: "design-1" });

      const stream = tv.waitForResponse("**" + api + "/events");
      const pending = tv.waitForResponse("**" + api + "/commands/pending?*");
      await tv.getByRole("button", { name: "Connect", exact: true }).click();
      expect((await stream).headers()["content-type"]).toContain("text/event-stream");
      expect((await (await pending).json()).commands).toEqual([thread]);
      await expect(tv.locator("li")).toHaveAttribute("data-id", handoffId!);
      await expect(tv.locator("li")).not.toContainText("private desktop");
      await expect(desktop.locator("#states")).toHaveText("queued,received", { timeout: 10_000 });
      expect(polls).toBe(1);

      // A second delivery must arrive via the existing live SSE connection,
      // without a fallback poll and without executing the prompt.
      const prompt = await deliver(desktop, "Send prompt");
      await expect(tv.locator("li")).toHaveCount(2);
      await expect(tv.locator("li").first()).toContainText("整理下一步");
      await expect(tv.locator("li").first()).toHaveAttribute("data-id", prompt.payload.handoffId);
      await expect(desktop.locator("#states")).toHaveText("queued,received", { timeout: 10_000 });
      expect(polls).toBe(1);
      await expect(tv.locator("#actions")).toHaveText("0");
      const expected = [thread, prompt].map(({ id }) => `${api}/commands/${id}/receipt`);
      expect(receipts).toEqual(expected);
      expect([...new Set(checks)]).toEqual(expected);
      const remaining = await receiver.request.get(session.origin + api + "/commands/pending");
      expect((await remaining.json()).commands).toEqual([]);
    } finally {
      await Promise.all([sender.close(), receiver.close()]);
    }
  });
});
