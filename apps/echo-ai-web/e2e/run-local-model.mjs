#!/usr/bin/env node
// Run explicitly with a trusted local llama-server and a fresh built Web client.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { withSession } from "./local-session.mjs";
import { requireFiles, sha256File } from "../../../scripts/package-common.mjs";
import {
  base,
  digest,
  evaluateCase,
  freePort,
  host,
  listen,
  localCases,
  observeModel,
  privateEnv,
  snapshotTurn,
  start,
} from "./local-inference.mjs";

const app = fileURLToPath(new URL("../", import.meta.url));
const repo = path.resolve(app, "../..");
const secret = () => randomBytes(32).toString("base64url") + "Q8v!";

async function checkAnswer(page, id, prompt, timeout, trial, calls, phase) {
  const messages = page.locator('[data-message-scroll-root="true"]');
  const deadline = Date.now() + timeout;
  let previous;
  while (Date.now() < deadline) {
    const response = await page.request.get(
      "/api/threads/" + encodeURIComponent(id) + "/state",
      { timeout: 8000 },
    );
    const status = response.status();
    const state = response.ok() ? await response.json() : null;
    await response.dispose();
    if (status === 401 || status === 403)
      throw new Error("State access rejected " + status);
    const [users, assistants, pending] = await Promise.all([
      messages
        .locator(
          '[data-testid="human-message"]:visible > div > .select-text:visible',
        )
        .allInnerTexts(),
      messages
        .locator(".is-assistant:visible .chat-markdown:visible")
        .allInnerTexts(),
      messages
        .locator(
          '.is-assistant [aria-busy="true"] .chat-markdown, .is-assistant .kimi-streaming-tail',
        )
        .count(),
    ]);
    const view = snapshotTurn(
      prompt,
      state?.values?.messages ?? state?.messages ?? [],
      users,
      assistants,
    );
    trial[phase] = view;
    const stream = calls.find(
      (c) =>
        c.caseNumber === trial.caseNumber &&
        c.matched &&
        c.stream &&
        c.phase === "initial",
    );
    if (phase === "initial" && (stream?.failed || stream?.status >= 400))
      throw new Error("Model request failed " + stream.status);
    // Match independently of the expected answer and of the raw model.
    // This also captures user-visible corrections and persistent mistakes.
    const ready =
      (phase === "restored" || stream?.replySha256) &&
      !pending &&
      view.ui &&
      view.stored &&
      view.savedUsers &&
      view.visibleUsers;
    const signature = ready ? JSON.stringify(view) : null;
    if (signature && signature === previous) return;
    previous = signature;
    await delay(800);
  }
  throw new Error(
    "Timed out waiting for user, stream, visible answer and saved state",
  );
}

function failure(stage, error) {
  // Never persist Playwright call logs, page contents or local paths.
  return {
    stage,
    name: error.name,
    message: error.message.split("\n")[0].slice(0, 180),
  };
}

function summarize(result) {
  for (const trial of result.cases) {
    const calls = result.calls.filter((c) => c.caseNumber === trial.caseNumber);
    Object.assign(trial, evaluateCase(trial, calls));
  }
  const count = (flag) => result.cases.filter((c) => c[flag]).length;
  result.summary = {
    planned: result.planned,
    completed: count("finished"),
    correct: count("ok"),
    modelCorrect: count("answerCorrect"),
    uiCorrect: count("uiCorrect"),
    storedCorrect: count("storedCorrect"),
    restored: count("readAfterRestart"),
    modelUiMismatch: result.cases
      .filter((c) => c.modelUiMismatch)
      .map((c) => c.caseNumber),
    failed: result.cases.filter((c) => !c.ok).map((c) => c.caseNumber),
  };
}

async function run(options, result, root, cases, save) {
  const { python, dist, llama, gguf, channel } = options;
  const model = "local-qa";
  result.direct = !options.standard;
  result.contextWindow = result.direct ? 8192 : 16384;
  result.seed = 42;
  const env = privateEnv(root);
  const key = secret();
  const localKey = path.join(root, "model.key");
  fs.writeFileSync(localKey, key + "\n", { mode: 0o600 });
  const modelPort = await freePort();
  const service = start(
    llama,
    [
      "--host",
      host,
      "--seed",
      String(result.seed),
      "--port",
      String(modelPort),
      "-m",
      gguf,
      "-a",
      model,
      "-ngl",
      "0",
      "-np",
      "1",
      "-c",
      String(result.contextWindow),
      "-t",
      "4",
      "-n",
      "192",
      "--cache-ram",
      "0",
      "-ctk",
      "q8_0",
      "-ctv",
      "q8_0",
      "-fa",
      "on",
      "-b",
      "512",
      "-ub",
      "256",
      "-tb",
      "6",
      "--api-key-file",
      localKey,
      "--no-ui",
      "--reasoning",
      "off",
    ],
    root,
    env,
  );
  let web, backend, browser;
  const scope = { caseNumber: 1, phase: "initial" };
  const observer = observeModel(
    modelPort,
    key,
    cases,
    result.calls,
    () => scope,
  );
  try {
    await service.ready(base(modelPort) + "/health", {
      Authorization: "Bearer " + key,
    });
    const endpoint = base(await listen(observer)) + "/v1";
    const port = await freePort();
    result.iterationLimitSeconds = result.direct ? 120 : 600;
    const config = path.join(root, "config.yaml");
    fs.writeFileSync(
      config,
      JSON.stringify({
        planner: { type: "llm", model },
        oct: { enabled: false },
        budget: { model_iteration_timeout_s: result.iterationLimitSeconds },
        execution: { member_engine: "echo", background_model_calls: false },
        journal_file: "auto",
        tentacle: { enabled: false },
        local_auth: {
          enabled: true,
          allow_any_username: false,
          allowed_usernames: cases.map((c) => c.username),
          admin_usernames: ["owner"],
          default_tenant_id: "probe",
          jwt_secret: secret(),
        },
      }),
      { mode: 0o600 },
    );
    const entry = {
      id: model,
      name: model,
      provider: "openai",
      base_url: endpoint,
      api_key: key,
      models: [model],
      supports_tool_use: false,
      supports_vision: false,
      supports_thinking: false,
      context_window: result.contextWindow,
      timeout: result.direct ? 150 : 625,
    };
    fs.writeFileSync(
      path.join(env.ECHO_DATA_DIR, "custom_models.json"),
      JSON.stringify({ [model]: entry }),
      { mode: 0o600 },
    );
    env.PYTHONPATH = path.join(repo, "packages/echo-runtime");
    env.GATEWAY_PORT = String(port);
    env.ECHO_INTERNAL_GATEWAY_BASE_URL = base(port);
    const launch = async () => {
      backend = start(
        python,
        ["serve", "--config", config, "--host", host, "--port", String(port)],
        root,
        env,
        true,
      );
      await backend.ready(base(port) + "/api/health");
    };
    await launch();
    process.env.ECHO_INTERNAL_GATEWAY_BASE_URL = base(port);
    const webPort = await freePort();
    web = await preview({
      root: app,
      envFile: false,
      build: { outDir: dist },
      preview: { host, port: webPort, strictPort: true, open: false },
    });
    const origin = "http://localhost:" + webPort;
    browser = await chromium.launch({ channel, headless: true });
    result.browser = browser.version();
    const seenThreads = new Set();
    for (const { prompt, username, ...fixture } of cases) {
      const trial = { ...fixture, errors: [] };
      result.cases.push(trial);
      scope.caseNumber = trial.caseNumber;
      scope.phase = "initial";
      let id;
      let stage = "login";
      console.log(
        "Opening isolated UI, case",
        trial.caseNumber,
        "/",
        cases.length,
      );
      try {
        await withSession(browser, origin, username, "new", async (page) => {
          stage = "submit";
          const started = Date.now();
          await page.getByTestId("chat-composer-input").first().fill(prompt);
          await page.getByTestId("chat-send-button").click();
          await page.waitForURL(
            /#\/workspace\/realtime\/(?!new(?:[?/#]|$))[^/?#]+/,
          );
          id = decodeURIComponent(
            page.url().split("/realtime/")[1].split(/[?#]/)[0],
          );
          trial.threadSha256 = digest(id);
          trial.reusedThread = seenThreads.has(id);
          seenThreads.add(id);
          stage = "initial";
          console.log("Submitted via UI");
          await checkAnswer(
            page,
            id,
            prompt,
            result.direct ? 165000 : 645000,
            trial,
            result.calls,
            "initial",
          );
          trial.latencyMs = Date.now() - started;
        });
      } catch (error) {
        trial.errors.push(failure(stage, error));
        if (process.env.ECHO_PROBE_DEBUG === "1")
          console.error("Inference", service.tail());
      }
      save();
      // Reuse this backend's state and port, never an existing daemon.
      stage = "crash";
      try {
        const exit = await backend.stop(true);
        trial.abruptExit = exit.code;
        result.backendExits.push(exit);
        backend = undefined;
        scope.phase = "restore";
        stage = "restart";
        console.log("Restarting backend after abrupt exit");
        await launch();
      } catch (error) {
        trial.errors.push(failure(stage, error));
        throw error;
      }
      if (id) {
        stage = "relogin";
        try {
          await withSession(browser, origin, username, id, async (page) => {
            stage = "restore";
            await checkAnswer(
              page,
              id,
              prompt,
              25000,
              trial,
              result.calls,
              "restored",
            );
          });
        } catch (error) {
          trial.errors.push(failure(stage, error));
        }
      }
      trial.finished = true;
      save();
      console.log(
        "Case",
        trial.caseNumber,
        trial.ok ? "passed" : trial.failures,
      );
    }
  } finally {
    const closed = await Promise.allSettled([
      browser?.close(),
      web?.close(),
      backend?.stop(),
      service.stop(),
    ]);
    observer.closeAllConnections();
    observer.close();
    if (closed[2].value) result.backendExits.push(closed[2].value);
    result.modelExit = closed[3].value;
    for (const item of closed)
      if (item.status === "rejected") throw item.reason;
  }
}

const { values } = parseArgs({
  options: {
    standard: { type: "boolean" },
    replay: { type: "boolean" },
    suite: { type: "boolean" },
    cases: { type: "string" },
    ...Object.fromEntries(
      ["llama", "gguf", "dist", "out", "channel", "python"].map((key) => [
        key,
        { type: "string" },
      ]),
    ),
  },
});
const python = path.resolve(
  values.python ??
    path.join(
      repo,
      process.platform === "win32"
        ? ".venv/Scripts/python.exe"
        : ".venv/bin/python",
    ),
);
const dist = path.resolve(values.dist ?? path.join(app, "dist"));
if (!values.llama || !values.gguf || !values.out || fs.existsSync(values.out)) {
  throw new Error(
    "Expected --llama <llama-server> --gguf <model> --out <new report> [--dist <dir>] [--standard] [--replay | --suite [--cases N]]",
  );
}
const llama = path.resolve(values.llama);
const gguf = path.resolve(values.gguf);
const index = path.join(dist, "index.html");
requireFiles([llama, gguf, python, index]);
const cases = localCases(values);
const record = {
  ok: false,
  test: "local-model-browser-restart",
  suite: Boolean(values.suite),
  planned: cases.length,
  cases: [],
  calls: [],
  backendExits: [],
  modelSha256: sha256File(gguf),
  serverSha256: sha256File(llama),
  indexSha256: sha256File(index),
  pythonSha256: sha256File(python),
  runnerSha256: sha256File(fileURLToPath(import.meta.url)),
  observerSha256: sha256File(
    fileURLToPath(new URL("./local-inference.mjs", import.meta.url)),
  ),
};
const parent = fs.realpathSync(os.tmpdir());
const output = fs.openSync(values.out, "wx", 0o600);
function save() {
  summarize(record);
  if (!record.suite && record.cases.length) {
    // Preserve the original one-shot report's top-level evidence.
    Object.assign(record, record.cases[0], { ok: record.ok });
  }
  const data = Buffer.from(JSON.stringify(record, null, 2) + "\n");
  let offset = 0;
  while (offset < data.length)
    offset += fs.writeSync(output, data, offset, data.length - offset, offset);
  fs.ftruncateSync(output, data.length);
}
try {
  const root = fs.mkdtempSync(path.join(parent, "echo-local-ui-"));
  try {
    await run(
      { ...values, python, dist, llama, gguf },
      record,
      root,
      cases,
      save,
    );
  } finally {
    if (path.dirname(root) !== parent || fs.realpathSync(root) !== root)
      throw new Error("Unsafe test root");
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  }
  summarize(record);
  record.ok =
    record.summary.correct === cases.length &&
    record.summary.completed === cases.length;
} catch (error) {
  record.error = failure("run", error);
  console.error(record.error);
} finally {
  process.exitCode = record.exitCode = record.ok ? 0 : 1;
  try {
    save();
  } finally {
    fs.closeSync(output);
  }
  console.log(JSON.stringify(record));
}
