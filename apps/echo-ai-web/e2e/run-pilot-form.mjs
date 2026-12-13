#!/usr/bin/env node
// Offline acceptance only. Even the "human" branch uses scripted fixtures,
// never real participants. Keep the downloaded batches out of pilot results.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { requireFiles, sha256File } from "../../../scripts/package-common.mjs";

const { values } = parseArgs({
  options: {
    channel: { type: "string", default: "msedge" },
    out: { type: "string" },
    resume: { type: "boolean" },
    screenshots: { type: "string" },
  },
});
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const source = path.join(repo, "docs/echo-pilot.html");
const metrics = path.join(repo, "scripts/pilot_metrics.py");
const python = path.join(
  repo,
  process.platform === "win32"
    ? ".venv/Scripts/python.exe"
    : ".venv/bin/python",
);
requireFiles([source, metrics, python]);
if (values.out !== undefined && (!values.out || fs.existsSync(values.out)))
  throw new Error("--out requires a new report path");

const report = {
  test: "offline-pilot-form",
  scriptedFixturesOnly: true,
  ok: false,
  channel: values.channel,
  formSha256: sha256File(source),
  metricsSha256: sha256File(metrics),
  externalRequests: 0,
  browserErrors: [],
  scenarios: [],
};

async function fill(page, fields) {
  for (const [name, value] of Object.entries(fields)) {
    const control = page.locator('[name="' + name + '"]');
    if (typeof value === "number" || name === "version" || name === "date")
      await control.fill(String(value));
    else await control.selectOption(String(value));
    assert.equal(await control.inputValue(), String(value), name);
  }
}

async function checkLayout(page, width) {
  const sizes = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: Math.max(
      document.body.scrollWidth,
      document.documentElement.scrollWidth,
    ),
  }));
  assert.ok(
    sizes.viewport > 0 && sizes.viewport <= width,
    "Incorrect viewport at " + width,
  );
  assert.ok(
    sizes.content <= sizes.viewport,
    "Horizontal overflow " + JSON.stringify(sizes),
  );
}

function audit(file, scenario) {
  const sha = sha256File(file);
  const result = spawnSync(
    python,
    ["-I", "-B", metrics, file, "--sha256", sha],
    {
      cwd: path.dirname(file),
      windowsHide: true,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15000,
    },
  );
  if (result.error) throw result.error;
  scenario.exitCode = result.status;
  const summary = JSON.parse(result.stdout);
  assert.ok(summary.valid, summary.error);
  assert.equal(summary.external_hash_verified, true);
  assert.equal(summary.source_sha256, sha);
  const { trials, attempts, review, success, unchecked_attempts } = summary;
  Object.assign(scenario, {
    trials,
    attempts,
    review,
    success,
    unchecked_attempts,
  });
  return summary;
}

async function exportBatch(page, file) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#export-batch").click(),
  ]);
  await download.saveAs(file);
}

async function checkEmptyUndo(page, width) {
  const rows = page.locator("#entries button");
  const undo = page.locator("#undo-empty");
  const before = await rows.count();
  assert.equal(await undo.isHidden(), true);
  await undo.evaluate((button) => button.click());
  assert.equal(await rows.count(), before);
  for (const add of ["#add-attempt", "#add-trial"]) {
    await page.locator(add).click();
    assert.equal(await rows.count(), before + 1);
    assert.equal(await undo.isVisible(), true);
    await checkLayout(page, width);
    await rows.first().click();
    assert.equal(await undo.isHidden(), true);
    await page.locator("#export-batch").click();
    assert.match(
      await page.locator("#status.bad").innerText(),
      /撤销新增空记录/,
    );
    await undo.click();
    assert.equal(await rows.count(), before);
    assert.equal(await undo.isHidden(), true);
  }
}

async function checkEditedRow(page, grouped) {
  const rows = page.locator("#entries button");
  const before = await rows.count();
  await page.locator(grouped ? "#add-attempt" : "#add-trial").click();
  const undo = page.locator("#undo-empty");
  assert.equal(await undo.isVisible(), true);
  await fill(page, grouped ? { date: "2026-01-14" } : { reused: true });
  assert.equal(await undo.isHidden(), true);
  await fill(page, grouped ? { date: "" } : { reused: "" });
  assert.equal(await undo.isHidden(), true);
  await undo.evaluate((button) => button.click());
  assert.equal(await rows.count(), before + 1);
  await page.locator("#export-batch").click();
  assert.match(await page.locator("#status.bad").innerText(), /日期和结果/);
}

async function checkResume(page, file, data) {
  // Start with a blank document so retained in-memory rows cannot pass as
  // a successful import. The stamp shows only a prefix of the participant ID.
  await page.reload();
  const rows = page.locator("#entries button");
  assert.equal(await rows.count(), 1);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.locator("#open-batch").click(),
  ]);
  assert.equal(await chooser.element().getAttribute("id"), "pick");
  await chooser.setFiles(file);
  await rows.nth(1).waitFor();
  assert.equal(await rows.count(), 2);
  const [trial] = data.trials;
  for (const [index, attempt] of trial.attempts.entries()) {
    if (index) await rows.nth(index).click();
    assert.equal(await rows.nth(index).getAttribute("aria-current"), "true");
    assert.equal(
      await page.locator("#stamp").innerText(),
      trial.trial_id.slice(0, 8),
    );
    assert.equal(
      await page.locator('[name="date"]').inputValue(),
      attempt.date,
    );
    assert.equal(
      await page.locator('[name="outcome"]').inputValue(),
      attempt.outcome,
    );
    assert.equal(
      await page.locator('[name="payment_verified"]').inputValue(),
      "",
    );
  }
  const again = path.join(
    path.dirname(file),
    path.basename(file) + ".roundtrip.json",
  );
  await checkEmptyUndo(page, page.viewportSize().width);
  await exportBatch(page, again);
  assert.deepEqual(JSON.parse(fs.readFileSync(again, "utf8")), data);
}

async function scenario(browser, form, root, name) {
  const grouped = name === "ai-grouped";
  const ai = name === "ai-retry" || grouped;
  const unchecked = name === "unchecked-risk";
  const viewport = ai
    ? { width: 1366, height: 850 }
    : { width: 390, height: 844 };
  const evidence = { name, viewport, ok: false };
  report.scenarios.push(evidence);
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    acceptDownloads: true,
    viewport,
    isMobile: !ai,
    hasTouch: !ai,
  });
  try {
    context.setDefaultTimeout(6000);
    context.on("weberror", (event) =>
      report.browserErrors.push(event.error().name),
    );
    context.on("console", (message) => {
      if (message.type() === "error")
        report.browserErrors.push(message.text().slice(0, 160));
    });
    // A failed request is still a failure. Only the isolated HTML document,
    // embedded resources and locally generated download blobs are permitted.
    const local = (url) => url === form || /^(blob|data):/.test(url);
    context.on("request", (request) => {
      if (!local(request.url())) report.externalRequests++;
    });
    await context.route("**/*", (route) =>
      local(route.request().url()) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket(/.*/, (socket) => {
      report.externalRequests++;
      return socket.close();
    });
    const page = await context.newPage();
    await page.goto(form);
    if (values.screenshots && !unchecked && !grouped) {
      const file = ai ? "pilot-desktop.png" : "pilot-phone.png";
      fs.writeFileSync(
        path.join(values.screenshots, file),
        await page.screenshot({ fullPage: true }),
        { flag: "wx", mode: 0o600 },
      );
    }
    await checkLayout(page, viewport.width);
    const batch = ai
      ? {
          kind: "human",
          product: "echo-ai",
          device: "desktop",
          version: "0.2.0",
        }
      : {
          kind: "synthetic",
          product: "echo-os",
          device: "physical_tv",
          version: "0.3.0",
        };
    await fill(page, batch);
    assert.equal(await page.locator("#protocol-section").isVisible(), ai);
    if (grouped) {
      await fill(page, {
        date: "2026-01-12",
        outcome: "completed",
        sample_group: "A",
        attempt_kind: "first",
        manual_group: "A",
        manual_s: 50,
        manual_errors: 0,
        unseen: true,
        interventions: 0,
        interrupted: true,
        recovered: true,
        number_ok: true,
        sign_ok: true,
        sources_ok: true,
        approval_ok: true,
        reports: 1,
        risk_review: "clear",
      });
      await page.locator("#export-batch").click();
      assert.match(await page.locator("#status.bad").innerText(), /另一组文件/);
      await fill(page, { manual_group: "B" });
      await page.locator("#add-attempt").click();
      await fill(page, {
        date: "2026-01-12",
        sample_group: "C",
        attempt_kind: "first",
        outcome: "rejected",
        reports: 0,
        risk_review: "clear",
      });
      const pending = path.join(root, "pending-rejection.json");
      await exportBatch(page, pending);
      assert.equal(await page.locator("#status.bad").isVisible(), true);
      const unverified = audit(pending, {});
      assert.equal(unverified.review, "stop");
      assert.equal(unverified.native_comparison.safe_rejection.rate, null);
      await fill(page, { rejection_checked: true });
    } else if (ai) {
      await fill(page, {
        date: "2026-01-11",
        outcome: "abandoned",
        risk_review: "clear",
        reused: false,
        intent: true,
      });
      await page.locator("#add-attempt").click();
      assert.equal(await page.locator('[name="risk_review"]').inputValue(), "");
      await fill(page, {
        date: "2026-01-12",
        outcome: "completed",
        number_ok: true,
        sign_ok: true,
        sources_ok: true,
        approval_ok: true,
        reports: 1,
        interventions: 0,
        active_s: 24,
        wait_s: 0,
        risk_review: "clear",
      });
    } else {
      await fill(page, {
        date: "2026-01-12",
        outcome: "completed",
        handoff_started: true,
        visible: true,
        receipt: true,
        content_ok: true,
      });
      if (!unchecked) await fill(page, { risk_review: "clear" });
    }
    await checkLayout(page, viewport.width);
    await checkEmptyUndo(page, viewport.width);
    evidence.undidEmptyAdditions = true;
    const file = path.join(root, name + ".json");
    await exportBatch(page, file);
    await checkLayout(page, viewport.width);
    assert.equal(await page.locator("#status.bad").isVisible(), unchecked);
    const summary = audit(file, evidence);
    const data = JSON.parse(
      fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""),
    );
    for (const [key, value] of Object.entries(batch))
      assert.equal(data[key], value, key);
    assert.equal(data.metered_total, null);
    assert.equal(data.currency, null);
    assert.equal(summary.trials, 1);
    assert.equal(summary.attempts, ai ? 2 : 1);
    assert.equal(summary.unchecked_attempts, unchecked ? 1 : 0);
    assert.equal(evidence.exitCode, unchecked ? 2 : 0);
    assert.equal(
      summary.review,
      unchecked ? "stop" : ai ? "manual_review" : "technical_only",
    );
    const [trial] = data.trials;
    const [first, second] = trial.attempts;
    assert.equal(data.schema, grouped ? "echo.pilot.v2" : "echo.pilot.v1");
    assert.equal(trial.payment_verified, null);
    assert.equal(first.interventions, grouped ? 0 : null);
    assert.equal(first.wait_s, null);
    assert.deepEqual(first.incidents, unchecked ? null : []);
    if (grouped) {
      const metrics = summary.native_comparison;
      assert.equal(summary.success.rate, 0.5);
      assert.equal(metrics.first_independent_recovery.rate, 1);
      assert.equal(metrics.safe_rejection.rate, 1);
      assert.equal(metrics.paired_baselines, 1);
      assert.equal(summary.followup.reused.rate, null);
      assert.equal(first.manual_group, "B");
      assert.equal(second.rejection_checked, true);
      evidence.nativeComparison = metrics;
    } else if (ai) {
      assert.equal(
        summary.native_comparison.first_independent_recovery.rate,
        null,
      );
      assert.equal(summary.native_comparison.safe_rejection.rate, null);
      assert.deepEqual(
        [first.outcome, second.outcome],
        ["abandoned", "completed"],
      );
      assert.equal(second.interventions, 0);
      assert.equal(second.wait_s, 0);
      assert.equal(summary.wait_s.missing, 1);
      assert.equal(summary.success.yes, 1);
      assert.equal(summary.success.denominator, 2);
      assert.equal(summary.success.rate, 0.5);
      assert.equal(summary.followup.reused.rate, 0);
      assert.equal(summary.followup.intent.rate, 1);
      evidence.payment = summary.followup.payment_verified;
      assert.equal(evidence.payment.unknown, 1);
      assert.equal(evidence.payment.denominator, 0);
      assert.equal(evidence.payment.rate, null);
    } else {
      assert.equal(summary.native_comparison, null);
      assert.equal(summary.followup, null);
      assert.equal(summary.success_basis, "safe_handoff");
      evidence.confirmedHandoff = summary.confirmed_handoff;
      evidence.safeHandoff = summary.safe_handoff;
      assert.equal(evidence.confirmedHandoff.rate, 1);
      assert.deepEqual(evidence.safeHandoff, summary.success);
      assert.equal(first.receipt, true);
      assert.equal(first.visible, true);
      assert.equal(first.content_ok, true);
      assert.equal(summary.success.yes, unchecked ? 0 : 1);
      assert.equal(summary.success.unknown, unchecked ? 1 : 0);
      assert.equal(summary.success.rate, unchecked ? 0 : 1);
    }
    if (ai && values.resume) {
      await checkResume(page, file, data);
      evidence.resumed = true;
    }
    if (ai) {
      await checkEditedRow(page, grouped);
      evidence.protectedEditedRow = true;
    }
    evidence.ok = true;
  } finally {
    await context.close();
  }
}

const parent = fs.realpathSync(os.tmpdir());
const root = fs.mkdtempSync(path.join(parent, "echo-pilot-test-"));
try {
  // Isolate Edge's temporary profile, artifacts and every download.
  Object.assign(process.env, { TEMP: root, TMP: root, TMPDIR: root });
  const copy = path.join(root, "echo-pilot.html");
  fs.copyFileSync(source, copy, fs.constants.COPYFILE_EXCL);
  assert.equal(sha256File(copy), report.formSha256);
  const browser = await chromium.launch({
    channel: values.channel,
    headless: true,
    downloadsPath: root,
    args: ["--disable-background-networking", "--disable-sync"],
  });
  try {
    report.browser = browser.version();
    for (const name of [
      "ai-retry",
      "ai-grouped",
      "os-receipt",
      "unchecked-risk",
    ])
      await scenario(browser, pathToFileURL(copy).href, root, name);
  } finally {
    await browser.close();
  }
  assert.equal(report.externalRequests, 0, "Unexpected external resource");
  assert.deepEqual(report.browserErrors, []);
  report.ok = true;
} catch (error) {
  report.error = error.message.trim().slice(0, 300);
  process.exitCode = 1;
} finally {
  if (path.dirname(root) !== parent || fs.realpathSync(root) !== root)
    throw new Error("Unsafe temporary directory");
  fs.rmSync(root, { recursive: true, maxRetries: 3 });
  const json = JSON.stringify(report, null, 2) + "\n";
  if (values.out)
    fs.writeFileSync(values.out, json, { flag: "wx", mode: 0o600 });
  console.log(json);
}
