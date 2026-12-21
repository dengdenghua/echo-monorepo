// Run with node packages/web-shared/e2e/check-report-recovery.mjs ai|os.
// Real workspace route and composer, with an isolated disposable thread.
// Both HTTP and WebSocket traffic for the backend terminate in this test.
import assert from "node:assert/strict";
import { createServer as netServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";

const target = process.argv[2];
if (!["ai", "os"].includes(target)) throw new Error("expected_ai_or_os");
const app = target === "ai" ? "echo-ai-web" : "echo-os-desktop";
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const root = path.join(repo, "apps", app);
const thread = "test-review-recovery-bridge";
const original =
  "https://example.test/ 调研对照表中城市和人口栏。用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「research_notes」文件夹。" +
  "生成 Markdown 核对清单，并用 VS Code 预览核对。先展示核对结果，等我回复「确认生成文件」再写入。" +
  "允许在此工作区加密暂存已核验文件 30 分钟，重启后重新确认。";
const approval = "确认生成文件 #0123456789abcdef";
const time = new Date().toISOString();

function turn(i, text, reply, status = "completed", senderActorId) {
  const base = { createdAt: time, status: "completed" };
  return {
    id: "turn-" + i,
    threadId: thread,
    status,
    startedAt: time,
    completedAt: time,
    error: null,
    items: [
      { ...base, id: "h-" + i, type: "userMessage", text, senderActorId },
      ...(reply
        ? [{ ...base, id: "a-" + i, type: "agentMessage", messageKind: "answer", text: reply }]
        : []),
    ],
  };
}

const agent = {
  name: "general",
  agent_id: "general",
  display_name: "Echo",
  active: true,
  description: "Test",
  enabled: true,
};

function snapshot(p) {
  switch (p) {
    case "/api/auth/status":
      return { enabled: false, configured: true };
    case "/api/appliance/auth/status":
      return { authRequired: true, authenticated: true, role: "member" };
    case "/readyz":
    case "/livez":
      return { ok: true, status: "ready", ready: true };
    case "/api/personal-apps":
      return { apps: [] };
    case "/api/auth/providers":
      return { providers: [], owner_setup_required: false };
    case "/api/engines":
      return { engines: [], default: "echo" };
    case "/api/agent-market/cloud/installed":
      return { installed: [], plugins: [], packages: [] };
    case "/api/agents":
      return [agent];
    case "/api/agents/general":
    case "/api/agents/eve":
      return agent;
    case "/api/agent-modes":
      return { modes: [{ name: "develop", enabled: true, label: "通用" }] };
    case "/api/tool-effects":
      return { receipts: [] };
    case "/api/tasks":
      return { tasks: [], active: [], completed: [] };
    case "/api/config/opencode/status":
      return { available: false, reason_code: "not_installed" };
    case "/api/threads/" + thread:
      return {
        thread_id: thread,
        title: "Test",
        updated_at: time,
        metadata: {},
        values: { messages: [] },
      };
  }
  if (/^\/api\/(?:appliance|coder|account|cowork|collab)\//.test(p)) return null;
  if (p.endsWith("models"))
    return {
      models: [{ name: "test-model", display_name: "Local", provider: "echo", available: true }],
    };
  if (
    /\/(?:agents|skills|plugins|projects|files|tools|threads|organizations|members|groups|history|roles|teams)(?:\/list|\/search)?$/.test(
      p,
    )
  )
    return [];
  return {};
}

async function check(browser, base, variant) {
  const ctx = await browser.newContext({
    viewport: { width: 1320, height: 840 },
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  const writes = [],
    errors = [];
  const turns = [
    turn(1, original, "请选择表格。", "completed", variant === "other" ? "other-user" : undefined),
    turn(2, "继续调研，选表「城市」", "已核对。"),
    turn(3, approval, "", variant === "cancelled" ? "cancelled" : "interrupted"),
  ];
  try {
    await ctx.routeWebSocket(/.*/, (ws) => {
      ws.onMessage((s) => {
        if (typeof s !== "string" || !s.startsWith("{")) return;
        const { id, method, params } = JSON.parse(s);
        if (!method) return;
        if (method === "turn/start" || method === "turn/steer") writes.push(params);
        if (id == null) return;
        let result = {};
        if (method === "thread/resume")
          result = { thread: { id: thread }, turns, hasMore: false, nextEventSequence: 0 };
        if (method === "thread/events") result = { events: [], nextSequence: 0 };
        if (method === "thread/list") result = { threads: [], data: [] };
        ws.send(JSON.stringify({ id, jsonrpc: "2.0", result }));
      });
    });
    await ctx.route(/.*/, (route) => {
      const url = new URL(route.request().url());
      if (/^\/(?:api|v1|readyz|livez)(?:\/|$)/.test(url.pathname)) {
        const json = snapshot(url.pathname);
        return route.fulfill({
          status: json === null ? 404 : 200,
          json: json ?? { detail: "Not in fixture" },
        });
      }
      if (url.origin !== base || route.request().method() !== "GET") return route.abort();
      return route.continue();
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(
      ({ thread, engine }) => {
        if (location.hostname !== "localhost") return;
        localStorage.setItem("echo_locale", "zh-CN");
        localStorage.setItem("echo:execution-engine:local:" + thread, engine);
        document.cookie = "locale=zh-CN; path=/";
      },
      { thread, engine: variant === "engine" ? "opencode" : "echo" },
    );
    await page.goto(
      base + "/#/workspace/realtime/" + thread + "?agent=general&presentation=workbench",
      { waitUntil: "domcontentloaded", timeout: 60000 },
    );
    const field = page.getByTestId("chat-composer").locator("textarea:visible").first();
    const restore = page.locator("button[data-report-restart]");
    await field.waitFor({ timeout: 55000 });
    if (variant === "other") {
      await expect(page.getByText(/上次的授权不会再次发送/)).toBeVisible();
      await expect(restore).toHaveCount(0);
    } else if (variant === "engine") {
      await restore.click();
      await expect(page.getByText(/请先切换到 Echo/)).toBeVisible();
      await expect(field).toHaveValue("");
    } else {
      await restore.waitFor();
      await field.fill("unfinished draft");
      await restore.click();
      await expect(page.getByText(/已有草稿，未覆盖/)).toBeVisible();
      await expect(field).toHaveValue("unfinished draft");
      await field.fill("");
      await restore.evaluate((element) => element.click());
      await expect(field).toHaveValue("");
      await restore.click();
      await expect(field).toHaveValue(original);
      await restore.click();
      await expect(field).toHaveValue(original);
      assert.equal(writes.length, 0);
      // The user's Enter should now submit exactly the question, never the grant.
      await field.press("Enter");
      await expect.poll(() => writes.length).toEqual(1);
      assert.ok(JSON.stringify(writes[0]).includes(original));
      assert.ok(!JSON.stringify(writes[0]).includes(approval));
    }
    assert.equal(writes.length, ["interrupted", "cancelled"].includes(variant) ? 1 : 0);
    assert.deepEqual(errors, []);
    console.log(target, variant, "passed");
  } finally {
    await ctx.close();
  }
}

// Do not attach to a developer server or an existing browser profile.
const port = await new Promise((resolve, reject) => {
  const server = netServer();
  server.on("error", reject).listen(0, "localhost", () => {
    const selected = server.address().port;
    server.close(() => resolve(selected));
  });
});
const vite = await createServer({
  root,
  envFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "isolate-report-recovery",
      enforce: "post",
      config(config) {
        // A request that races page teardown can miss Playwright's handler.
        // Never forward it to a running desktop service, even on localhost.
        if (config.server) delete config.server.proxy;
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (!/^\/(?:api|v1|readyz|livez)(?:[/?]|$)/.test(req.url ?? "")) return next();
          res.writeHead(204);
          res.end();
        });
      },
    },
  ],
  cacheDir:
    process.env.ECHO_RECOVERY_VITE_CACHE || path.join(root, "node_modules/.vite-report-recovery"),
  server: { host: "localhost", port, hmr: false, open: false, strictPort: true, watch: null },
});
let browser;
try {
  assert.equal(vite.config.server.proxy, undefined);
  await vite.listen();
  const channel = process.argv[3];
  if (channel && !["msedge", "chrome"].includes(channel))
    throw new Error("expected_browser_channel");
  browser = await chromium.launch({
    channel,
    headless: true,
    args: ["--disable-gpu", "--disable-background-networking"],
  });
  for (const variant of ["interrupted", "cancelled", "other", "engine"]) {
    await check(browser, "http://localhost:" + port, variant);
  }
} finally {
  await browser?.close();
  await vite.close();
}
