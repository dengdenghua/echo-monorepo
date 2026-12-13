#!/usr/bin/env node
// Opt-in comparison pilot. Actual uploads, browser clicks and downloads on
// loopback. Uses synthetic records and a disposable authenticated runtime.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import {
  base,
  digest,
  freePort,
  host,
  privateEnv,
  start,
} from "./local-inference.mjs";
import { withSession } from "./local-session.mjs";

const app = fileURLToPath(new URL("../", import.meta.url));
const repo = path.resolve(app, "../..");
const { values } = parseArgs({
  options: {
    dist: { type: "string", default: path.join(app, "dist") },
    "os-dist": { type: "string" },
    trial: { type: "string" },
    "web-receiver": { type: "boolean" },
    runtime: { type: "string" },
    python: {
      type: "string",
      default: path.join(
        repo,
        process.platform === "win32"
          ? ".venv/Scripts/python.exe"
          : ".venv/bin/python",
      ),
    },
    out: { type: "string" },
    channel: { type: "string" },
    screens: { type: "string" },
  },
});
if (!values.out) throw new Error("Supply --out with an unused JSON path");
const trial = values.trial && fs.realpathSync(values.trial);
if (values["web-receiver"] && !trial)
  throw new Error("Use --web-receiver with --trial");
if (trial) {
  if (
    values.runtime ||
    values["os-dist"] ||
    fs.existsSync(path.join(trial, "trial-data"))
  )
    throw new Error(
      "Use --trial with a fresh extraction of a trusted local trial",
    );
  values.runtime = path.join(trial, "packages");
  values["os-dist"] = path.join(trial, "receiver");
}
const dist = fs.realpathSync(trial ? path.join(trial, "web") : values.dist);
const python = path.resolve(values.python);
const source = [
  ["warehouse.json", { shipped: 322, returned: 9 }],
  ["dispatch.json", { shipped: 359, returned: 6 }],
].map(([name, body]) => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(body)),
}));
const result = {
  ok: false,
  started: new Date().toISOString(),
  entrySha256: digest(fs.readFileSync(path.join(dist, "index.html"))),
  scriptSha256: digest(fs.readFileSync(fileURLToPath(import.meta.url))),
  sample: source.map((f) => ({ name: f.name, sha256: digest(f.buffer) })),
  restarts: [],
  checks: [],
};
const mark = (label) => {
  result.stage = label;
  console.log(label);
};
const record = (page, row) =>
  page.locator('[data-testid="comparison-record"][data-id="' + row.id + '"]');
const control = (view, label) => view.getByTestId("comparison-" + label);
const timeout = 12000;
async function open(page) {
  const modal = page.getByTestId("file-comparison-dialog");
  if (!(await modal.isVisible())) {
    await page.getByTestId("chat-tools-trigger").first().click({ timeout });
    await page.getByTestId("chat-compare-files").click({ timeout });
  }
  await expect(modal).toBeVisible({ timeout });
  await expect(control(page, "upload")).toBeEnabled({ timeout });
}
async function post(page, kind, button) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith("/" + kind) &&
        r.request().method() === "POST",
      { timeout },
    ),
    button.click({ timeout }),
  ]);
  assert.equal(response.status(), 200, kind);
  return { path: new URL(response.url()).pathname, row: await response.json() };
}
async function verify(page, row, status, reverse = false) {
  const item = record(page, row);
  await expect(item).toHaveAttribute("data-status", status, { timeout });
  for (const [i, side] of ["left", "right"].entries()) {
    const input = source[reverse ? 1 - i : i];
    await expect(control(item, side + "-value")).toHaveText(
      String(JSON.parse(input.buffer).shipped),
    );
    await expect(control(item, side + "-sha256")).toHaveText(
      digest(input.buffer),
    );
  }
  await expect(control(item, "difference")).toHaveText(reverse ? "37" : "-37");
  await expect(control(item, "fingerprint")).toHaveText(row.fingerprint);
  await expect(control(item, "download")).toHaveCount(
    status === "approved" ? 1 : 0,
  );
  await expect(control(item, "approve")).toHaveCount(
    status === "pending" ? 1 : 0,
  );
  await expect(control(item, "reject")).toHaveCount(
    status === "pending" ? 1 : 0,
  );
}
async function download(page, row) {
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    control(record(page, row), "download").click({ timeout }),
  ]);
  assert.equal(file.suggestedFilename(), "comparison-" + row.id + ".md");
  const bytes = fs.readFileSync(await file.path());
  assert.equal(digest(bytes), row.report_sha256);
  for (const line of [
    "Approved fingerprint = " + row.fingerprint,
    "Field = shipped",
    "Review = " + row.id,
    "A = warehouse.json",
    "B = dispatch.json",
    "A - B = -37",
    "Value = 322",
    "Value = 359",
    ...result.sample.map((s) => "SHA-256 = " + s.sha256),
  ]) {
    assert.ok(
      bytes
        .toString()
        .split("\n")
        .includes("    " + line),
      line,
    );
  }
  return digest(bytes);
}
async function screen(page, name) {
  const dialog = page.getByTestId("file-comparison-dialog");
  const overflow = await dialog.evaluate(
    (el) => el.scrollWidth - el.clientWidth,
  );
  assert.ok(overflow <= 1, "Dialog overflows horizontally");
  if (values.screens)
    await page.screenshot({
      path: path.join(values.screens, name + ".png"),
      animations: "disabled",
    });
}
async function hidden(get, url) {
  const response = await get(url);
  assert.equal(response.status(), 404);
}
async function run(root) {
  const env = privateEnv(root);
  const port = await freePort();
  const privateTrial = path.join(root, "trial");
  if (trial) {
    // Always operate on a disposable copy, even when a trial is interrupted.
    const entry = fs.readFileSync(path.join(trial, "preview.py"));
    assert.equal(
      digest(entry),
      digest(
        fs.readFileSync(path.join(repo, "scripts/comparison_trial/preview.py")),
      ),
    );
    result.trialEntrySha256 = digest(entry);
    fs.mkdirSync(privateTrial);
    for (const name of ["web", "receiver", "packages", "preview.py"])
      fs.cpSync(path.join(trial, name), path.join(privateTrial, name), {
        recursive: true,
      });
  }
  const config = path.join(root, "config.yaml");
  fs.writeFileSync(
    config,
    JSON.stringify({
      planner: { type: "static" },
      oct: { enabled: false },
      execution: { member_engine: "echo", background_model_calls: false },
      journal_file: "auto",
      tentacle: { enabled: false },
      local_auth: {
        enabled: true,
        allow_any_username: false,
        allowed_usernames: ["owner", "visitor"],
        admin_usernames: ["owner"],
        default_tenant_id: "probe",
        jwt_secret: randomBytes(32).toString("base64url") + "Q8v!",
      },
    }),
    { mode: 0o600 },
  );
  env.PYTHONPATH = values.runtime
    ? fs.realpathSync(values.runtime)
    : path.join(repo, "packages/echo-runtime");
  if (values.runtime) {
    const entry = path.join(env.PYTHONPATH, "runtime/__main__.py");
    result.runtimeEntrySha256 = digest(fs.readFileSync(entry));
    env.ECHO_WEBUI_DIST = dist;
  }
  env.GATEWAY_PORT = String(port);
  process.env.ECHO_INTERNAL_GATEWAY_BASE_URL =
    env.ECHO_INTERNAL_GATEWAY_BASE_URL = base(port);
  let backend, web, browser, route, id, draft, approved, rejected;
  async function launch() {
    if (backend) result.restarts.push(await backend.stop(true));
    backend = start(
      python,
      trial
        ? [
            "--trial-entry",
            path.join(privateTrial, "preview.py"),
            "--port",
            String(port),
          ]
        : ["serve", "--config", config, "--host", host, "--port", String(port)],
      root,
      env,
      true,
    );
    await backend.ready(base(port) + "/api/health");
  }
  try {
    mark("launch");
    await launch();
    // The production browser entry normalizes numeric loopback to localhost.
    // Compare the complete receiver link against the canonical origin.
    let origin = values["web-receiver"]
      ? "http://localhost:" + port + "/ui"
      : base(port) + "/ui";
    if (!values.runtime) {
      const webPort = await freePort();
      web = await preview({
        root: app,
        envFile: false,
        build: { outDir: dist },
        preview: { host, port: webPort, strictPort: true, open: false },
      });
      origin = "http://localhost:" + webPort;
    }
    result.servedBy = trial
      ? "trial"
      : values.runtime
        ? "runtime"
        : "vite-preview";
    browser = await chromium.launch({
      channel: values.channel,
      headless: true,
    });
    result.browser = browser.version();
    const session = (actor, action) =>
      withSession(
        browser,
        origin,
        actor,
        "new",
        async (page, get) => {
          page.setDefaultTimeout(timeout);
          try {
            await action(page, get);
          } catch (e) {
            if (values.screens)
              await page
                .screenshot({ path: path.join(values.screens, "failure.png") })
                .catch(() => {});
            throw e;
          }
        },
        "zh-CN",
      );
    const resume = async (page, useMenu = false) => {
      const link = page.getByRole("link", {
        name: /(文件核对|File comparison) · shipped/,
      });
      await expect(link).toBeVisible({ timeout });
      assert.ok((await link.getAttribute("href")).includes("/realtime/" + id));
      await page
        .locator("[data-sonner-toast]")
        .first()
        .waitFor({ state: "hidden", timeout });
      await link.click({ timeout });
      await page.waitForURL((url) => url.hash.includes("/realtime/" + id), {
        timeout,
      });
      if (useMenu) await open(page);
      else await control(page, "resume").click();
    };
    const reportUrl = (row) => route + "/" + row.id + "/report";
    mark("upload");
    await session("owner", async (page, get) => {
      await open(page);
      await control(page, "upload").setInputFiles(source);
      await expect(control(page, "left")).toHaveValue(/warehouse\.json$/, {
        timeout,
      });
      await expect(control(page, "right")).toHaveValue(/dispatch\.json$/, {
        timeout,
      });
      await control(page, "field").fill("shipped");
      mark("compare");
      const created = await post(page, "comparisons", control(page, "create"));
      route = created.path;
      id = route.split("/").at(-2);
      assert.ok(id && id !== "new");
      result.threadSha256 = digest(id);
      draft = created.row;
      await page.waitForURL((url) => url.hash.includes("/realtime/" + id), {
        timeout,
      });
      await expect(control(page, "resume")).toBeAttached({ timeout });
      await verify(page, draft, "pending");
      assert.equal((await get(route)).status(), 200);
      await hidden(get, reportUrl(draft));
      await screen(page, "pending");
      result.checks.push(
        "two uploads, exact source hashes, signed difference, pending withheld",
      );
    });
    mark("resume-pending");
    await launch();
    await session("owner", async (page, get) => {
      await resume(page);
      await verify(page, draft, "pending");
      result.checks.push("pending restored via sidebar");
      mark("reverse");
      // The upload list can be newest-first. Restore the reviewed order first.
      if ((await control(page, "left").inputValue()).endsWith("/dispatch.json"))
        await control(page, "swap").click();
      await expect(control(page, "left")).toHaveValue(/warehouse\.json$/);
      await expect(control(page, "right")).toHaveValue(/dispatch\.json$/);
      await control(page, "swap").click();
      await control(page, "field").fill("shipped");
      const other = (await post(page, "comparisons", control(page, "create")))
        .row;
      await verify(page, other, "pending", true);
      assert.notEqual(other.fingerprint, draft.fingerprint);
      mark("reject");
      rejected = (
        await post(page, "decision", control(record(page, other), "reject"))
      ).row;
      await verify(page, other, "rejected", true);
      await hidden(get, reportUrl(rejected));
      result.checks.push("reversed sign, reject without report");
      mark("approve");
      approved = (
        await post(page, "decision", control(record(page, draft), "approve"))
      ).row;
      await verify(page, draft, "approved");
      mark("download");
      result.reportSha256 = await download(page, approved);
      result.checks.push(
        "approval bound to both sources, downloaded bytes verified",
      );
    });
    mark("resume-final");
    await launch();
    await session("owner", async (page, get) => {
      await resume(page, true);
      await verify(page, draft, "approved");
      await verify(page, rejected, "rejected", true);
      await expect(control(page, "record")).toHaveCount(2);
      await page.setViewportSize({ width: 390, height: 844 });
      await screen(page, "mobile");
      assert.equal(await download(page, approved), result.reportSha256);
      await hidden(get, reportUrl(rejected));
      result.checks.push(
        "approved and rejected restored via sidebar, same report downloaded at 390px",
      );
      if (values["os-dist"]) {
        const { exerciseHandoff } = await import("./comparison-handoff.mjs");
        result.handoff = await exerciseHandoff({
          dist: fs.realpathSync(values["os-dist"]),
          receiver: trial ? base(port) + "/receiver" : undefined,
          webReceiver: !!values["web-receiver"],
          screens: values.screens,
          browser,
          origin,
          page,
          get,
          approved,
          record: record(page, approved),
          post,
          restart: launch,
          mark,
        });
        result.checks.push(
          values["web-receiver"]
            ? "web entry, independent login, offline send, restart, manual receipt, logout and account switch"
            : "offline receiver, backend restart, exact OS report, explicit receipt observed on AI",
        );
      }
    });
    mark("account-isolation");
    await session("visitor", async (_page, get) => {
      await hidden(get, route);
      await hidden(get, reportUrl(approved));
      result.checks.push("different account cannot retrieve list or report");
    });
    mark("done");
  } catch (error) {
    // Only log source locations and exception types, never runtime output.
    const frames = backend
      ?.tail()
      .split("\n")
      .flatMap((line) => {
        const match = line.match(
          /File "[^"]*[/\\]([\w.]+\.py)", line (\d+), in (\w+)/,
        );
        if (match) return [match.slice(1).join(" ")];
        return line.match(/^[\w.]+(?:Error|Exception)(?=:)/)?.[0] ?? [];
      });
    if (frames?.length) console.error(frames.slice(-9));
    throw error;
  } finally {
    const stopped = await Promise.allSettled([
      browser?.close(),
      web?.close(),
      backend?.stop(),
    ]);
    for (const item of stopped)
      if (item.status === "rejected") throw item.reason;
  }
}
const parent = fs.realpathSync(os.tmpdir());
const output = fs.openSync(values.out, "wx", 0o600);
try {
  const root = fs.mkdtempSync(path.join(parent, "echo-comparison-"));
  try {
    await run(root);
  } finally {
    if (path.dirname(root) !== parent || fs.realpathSync(root) !== root)
      throw new Error("Unexpected test root");
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  }
  result.ok = true;
} catch (error) {
  result.error = error.name;
  console.error(error);
  process.exitCode = 1;
} finally {
  result.finished = new Date().toISOString();
  fs.writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  fs.closeSync(output);
}
