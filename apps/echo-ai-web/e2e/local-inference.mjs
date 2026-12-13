// Loopback-only services for the opt-in, real model browser test.
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const host = "127.0.0.1";
export const base = (port) => "http://" + host + ":" + port;
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");

// Keep the historical replay bytes (including property order) stable.
const fixtures = [
  ["shipped", { shipment: "200e5ac0", shipped: 583, returned: 7 }],
  ["shipped", { shipment: "720968f9", shipped: 615, returned: 7 }],
  ["shipped", { shipment: "d01a1baa", shipped: 665, returned: 7 }],
  ["available", { available: 274, inventory: "ec3177a9", reserved: 31 }],
  ["paid", { invoice: "bc382d02", due: 92, paid: 842 }, "zh"],
  ["delivered", { delayed: 43, delivered: 391, order: "3987e522" }],
  ["库存", { 库存: 526, 仓库: "7fc242de", 在途: 89 }, "zh"],
  ["booked", { cancelled: 61, hotel: "586b3291", booked: 738 }],
  ["退款", { 订单: "cc541b3d", 退款: 164, 实付: 355 }, "zh"],
];

export function localCases({ suite, cases, replay, standard } = {}) {
  if (suite && replay) throw new Error("--suite and --replay are exclusive");
  if (
    cases !== undefined &&
    (!suite || !/^[1-9]\d*$/.test(cases) || Number(cases) > fixtures.length)
  )
    throw new Error(
      "--cases requires --suite and an integer 1.." + fixtures.length,
    );
  const rows = suite
    ? fixtures.slice(0, Number(cases ?? fixtures.length))
    : replay
      ? [fixtures[0]]
      : [
          [
            "shipped",
            {
              shipment: randomBytes(4).toString("hex"),
              shipped: randomInt(150, 900),
              returned: 7,
            },
          ],
        ];
  return rows.map(([field, sample, language = "en"], index) => {
    const question =
      language === "zh"
        ? (standard ? "" : "不要使用工具。") +
          field +
          (field === "paid" ? " " : "") +
          "的值是多少？只回复数字，不要解释。"
        : (standard ? "" : "Do not use tools. ") +
          "What is the value of " +
          field +
          "? Reply with only the number. No explanation.";
    const prompt = question + "\n" + JSON.stringify(sample);
    return {
      caseNumber: index + 1,
      username: index === 0 ? "owner" : "probe" + (index + 1),
      sample,
      field,
      language,
      prompt,
      promptSha256: digest(prompt),
      expectedSha256: digest(String(sample[field])),
    };
  });
}

// Store only digests and strictly numeric answers. Do not log provider text,
// arbitrary API responses, usernames from the app, or login credentials.
function answer(text) {
  const value = text.trim();
  return {
    sha256: digest(value),
    ...(/^-?\d{1,9}$/.test(value) ? { value } : {}),
  };
}

function messageText(m) {
  return Array.isArray(m.content)
    ? m.content.map((b) => b?.text ?? "").join("")
    : String(m.content ?? "");
}

export function snapshotTurn(prompt, messages, users, assistants) {
  const byRole = (...roles) =>
    messages
      .filter((m) => roles.includes(m.type ?? m.role))
      .map(messageText)
      .filter((text) => text.trim());
  const human = byRole("user", "human");
  const ai = byRole("ai", "assistant");
  // innerText retains <br> as a newline, unlike textContent. The timestamp
  // and delivery status sit outside the selected message body.
  const normalize = (s) => s.replace(/\s+/g, " ").trim();
  return {
    visibleUsers: users.length,
    visibleAssistants: assistants.length,
    savedUsers: human.length,
    savedAssistants: ai.length,
    userVisible:
      users.length === 1 && normalize(users[0]) === normalize(prompt),
    userStored: human.length === 1 && human[0] === prompt,
    ui: assistants.length === 1 ? answer(assistants[0]) : null,
    stored: ai.length === 1 ? answer(ai[0]) : null,
  };
}

export function evaluateCase(trial, calls) {
  const { initial, restored, expectedSha256 } = trial;
  // Non-streaming title generation may quote the whole prompt.
  const streams = calls.filter((c) => c.matched && c.stream);
  const raw = streams.find((c) => c.phase === "initial");
  const model = raw?.replySha256;
  const ui = initial?.ui?.sha256;
  const stored = initial?.stored?.sha256;
  const flags = {
    freshThread: !!trial.threadSha256 && !trial.reusedThread,
    isolated: !calls.some((c) => c.foreignSample),
    realStream: raw?.status === 200 && raw.completeStream === true && !!model,
    noDuplicateInference:
      streams.length === 1 &&
      !calls.some((c) => c.phase === "restore" && (c.matched || c.stream)),
    answerCorrect: model === expectedSha256,
    uiCorrect: ui === expectedSha256,
    storedCorrect: stored === expectedSha256,
    userVerified: !!(initial?.userVisible && initial.userStored),
    readAfterRestart: !!(
      trial.abruptExit === 73 &&
      restored?.userVisible &&
      restored.userStored &&
      ui &&
      stored &&
      ui === stored &&
      restored.ui?.sha256 === ui &&
      restored.stored?.sha256 === stored
    ),
  };
  const failures = Object.keys(flags).filter((key) => !flags[key]);
  const modelUiMismatch = !!(model && ui && model !== ui);
  if (modelUiMismatch) failures.push("modelUiMismatch");
  for (const error of trial.errors ?? []) failures.push(error.stage);
  const rawAnswer = model ? { sha256: model, value: raw.replyValue } : null;
  return {
    ...flags,
    rawAnswer,
    modelUiMismatch,
    failures,
    ok: failures.length === 0,
  };
}

export async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  return server.address().port;
}

export async function freePort() {
  const socket = net.createServer();
  const port = await listen(socket);
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

export function privateEnv(root) {
  const home = path.join(root, "home");
  const data = path.join(home, "data");
  fs.mkdirSync(data, { recursive: true });
  const system = process.env.SystemRoot || "C:\\Windows";
  return {
    PATH:
      process.platform === "win32"
        ? path.join(system, "System32")
        : "/usr/bin:/bin",
    SystemRoot: system,
    WINDIR: system,
    TMPDIR: root,
    TMP: root,
    TEMP: root,
    HOME: home,
    USERPROFILE: home,
    APPDATA: path.join(home, "AppData/Roaming"),
    LOCALAPPDATA: path.join(home, "AppData/Local"),
    PYTHON_DOTENV_DISABLED: "1",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    PYTHONUNBUFFERED: "1",
    ECHO_ENV: "development",
    ECHO_DEPLOYMENT_MODE: "local",
    ECHO_HOME: home,
    ECHO_DATA_DIR: data,
    ECHO_CODEX_STATE_DIR: path.join(home, "codex"),
    CODEX_HOME: path.join(home, ".codex"),
    ECHO_CHANNEL_STATE: path.join(data, "channel_state.json"),
    ECHO_EMBED_URL: "http://127.0.0.1:1/v1",
    ECHO_FF_REGENERATION_ENABLED: "0",
    ECHO_FF_CAMOUFLAGE_ENABLED: "0",
    ECHO_FF_UI_AMBIENT_SUGGESTIONS: "0",
    HF_HUB_OFFLINE: "1",
    DO_NOT_TRACK: "1",
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "127.0.0.1,localhost,::1",
  };
}

// The real Python interpreter can be a child of the Windows venv launcher.
// Send the crash command to the interpreter, never to a PID found by name.
const boot = String.raw`
import os, runpy, sys, threading
def watch():
    command = os.read(sys.stdin.fileno(), 32)
    os._exit(73 if command == b"crash\n" else 0)
threading.Thread(target=watch, daemon=True).start()
if sys.argv[1:2] == ["--trial-entry"]:
    del sys.argv[1]
    runpy.run_path(sys.argv.pop(1), run_name="__main__")
else:
    runpy.run_module("runtime", run_name="__main__", alter_sys=True)
`;

export function start(file, args, cwd, env, python = false) {
  const flags = args[0] === "--trial-entry" ? ["-I", "-B"] : ["-B"];
  const child = spawn(file, python ? [...flags, "-c", boot, ...args] : args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let tail = "";
  const capture = (b) => {
    tail = (tail + b.toString("utf8")).slice(-3500);
  };
  child.stderr.on("data", capture);
  child.stdout.on("data", capture);
  child.stdin.on("error", capture);
  let exited = false;
  const ended = new Promise((resolve) => {
    child.once("error", (error) => {
      capture(error);
      exited = true;
      resolve(-1);
    });
    child.once("exit", (code) => {
      exited = true;
      resolve(code);
    });
  });
  return {
    async ready(url, headers = {}) {
      for (let i = 0; i < 180 && !exited; i++) {
        try {
          const res = await fetch(url, {
            headers,
            signal: AbortSignal.timeout(1500),
          });
          await res.arrayBuffer();
          if (res.ok && !exited) return;
        } catch {
          /* The service may still be binding. */
        }
        await delay(500);
      }
      throw new Error(path.basename(file) + " failed to start");
    },
    async stop(crash = false) {
      if (!exited) {
        if (python) child.stdin.end(crash ? "crash\n" : "stop\n");
        else child.kill("SIGTERM");
      } else if (crash)
        throw new Error("Backend exited before the crash check");
      const timeout = AbortSignal.timeout(15000);
      const code = await Promise.race([
        ended,
        new Promise((resolve) => {
          timeout.addEventListener("abort", () => resolve("timeout"), {
            once: true,
          });
        }),
      ]);
      if (code === "timeout" || (crash && code !== 73))
        throw new Error("Child exit failed: " + code);
      return { code, signal: child.signalCode };
    },
    tail: () => tail,
  };
}

// Observe the actual provider output. Never produce a model response, alter a
// prompt, log the messages or accept a URL supplied by the HTTP client.
export function observeModel(
  port,
  key,
  prompt,
  calls,
  scope = () => ({ caseNumber: 1, phase: "initial" }),
) {
  const cases = typeof prompt === "string" ? [{ prompt }] : prompt;
  return http.createServer(async (req, res) => {
    if (
      req.method !== "POST" ||
      req.url !== "/v1/chat/completions" ||
      req.headers.authorization !== "Bearer " + key
    ) {
      res.writeHead(403).end();
      return;
    }
    const { caseNumber, phase } = scope();
    let call;
    try {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      const bytes = Buffer.concat(parts);
      const body = JSON.parse(bytes.toString("utf8"));
      const messages = body.messages ?? [];
      const current = cases[caseNumber - 1];
      const texts = messages.map(messageText);
      call = {
        caseNumber,
        phase,
        matched: messages.some(
          (m, i) => m.role === "user" && texts[i].includes(current.prompt),
        ),
        // A different fixture's unique business ID, even in a system
        // message or a partial memory, invalidates the isolation check.
        foreignSample: cases.some(
          (entry) =>
            entry !== current &&
            texts.some((text) =>
              text.includes(
                Object.values(entry.sample).find((v) => typeof v === "string"),
              ),
            ),
        ),
        model: body.model,
        stream: Boolean(body.stream),
      };
      call.requestBytes = bytes.length;
      calls.push(call);
      console.log("Local inference request bytes", call.requestBytes);
      const started = Date.now();
      const upstream = await fetch(base(port) + req.url, {
        method: "POST",
        body: bytes,
        redirect: "error",
        signal: AbortSignal.timeout(650000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + key,
        },
      });
      call.status = upstream.status;
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type"),
      });
      const chunks = [];
      for await (const chunk of upstream.body) {
        chunks.push(chunk);
        res.write(chunk);
      }
      res.end();
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!upstream.ok) {
        try {
          const error = JSON.parse(raw).error;
          for (const field of ["n_prompt_tokens", "n_ctx"]) {
            if (Number.isInteger(error[field])) call[field] = error[field];
          }
        } catch {
          /* The HTTP status remains authoritative. */
        }
        return;
      }
      const events = body.stream
        ? raw
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .filter((data) => data && data !== "[DONE]")
        : [raw];
      const choices = events.map((event) => JSON.parse(event).choices?.[0]);
      const text = choices
        .map((first) => first?.delta?.content ?? first?.message?.content ?? "")
        .join("")
        .trim();
      const reply = answer(text);
      call.replySha256 = reply.sha256;
      if (call.matched && call.stream) {
        call.replyValue = reply.value;
        call.completeStream =
          /^text\/event-stream\b/i.test(upstream.headers.get("content-type")) &&
          choices.some((c) => c?.delta?.content?.trim()) &&
          (/^data:\s*\[DONE\]\s*$/m.test(raw) ||
            choices.some((c) => c?.finish_reason === "stop"));
      }
      call.elapsedMs = Date.now() - started;
      console.log("Local inference result bytes", Buffer.byteLength(text));
    } catch {
      if (call) {
        call.status ??= 502;
        call.failed = true;
      }
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
}
