import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import {
  base,
  digest,
  evaluateCase,
  listen,
  localCases,
  observeModel,
  snapshotTurn,
} from "../../apps/echo-ai-web/e2e/local-inference.mjs";

async function harness(t, handler, cases = "line\nbreak", scope) {
  const upstream = http.createServer(handler);
  const calls = [];
  const observer = observeModel(
    await listen(upstream),
    "fixture-key",
    cases,
    calls,
    scope,
  );
  const url = base(await listen(observer)) + "/v1/chat/completions";
  t.after(() => {
    for (const server of [observer, upstream]) {
      server.closeAllConnections();
      server.close();
    }
  });
  return {
    calls,
    send: (body, token = "fixture-key", suffix = "") =>
      fetch(url + suffix, {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body,
      }),
  };
}

test("observe a real HTTP stream without rewriting request or response bytes", async (t) => {
  const input = JSON.stringify({
    model: "local",
    messages: [{ role: "user", content: [{ text: "line\nbreak" }] }],
    stream: true,
  });
  const wire =
    'data: {"choices":[{"delta":{"content":"5"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"83"}}]}\n\ndata: [DONE]\n\n';
  let observed = "";
  const probe = await harness(t, async (req, res) => {
    for await (const chunk of req) observed += chunk;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(wire.slice(0, 15));
    res.end(wire.slice(15));
  });
  const response = await probe.send(input);
  assert.equal(await response.text(), wire);
  assert.equal(observed, input);
  assert.equal(probe.calls.length, 1);
  assert.equal(probe.calls[0].matched, true);
  assert.equal(probe.calls[0].replySha256, digest("583"));
  assert.equal(probe.calls[0].completeStream, true);
  assert.equal(probe.calls[0].replyValue, "583");
  assert.doesNotMatch(JSON.stringify(probe.calls), /fixture-key|line|break/);
});

test("different route, key or unrelated title prompt cannot count as a user answer", async (t) => {
  const probe = await harness(t, (_, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "title" } }] }));
  });
  const body = JSON.stringify({
    messages: [{ role: "system", content: "line\nbreak" }],
  });
  assert.equal((await probe.send(body, "invalid")).status, 403);
  assert.equal(
    (await probe.send(body, "fixture-key", "?override")).status,
    403,
  );
  await (await probe.send(body)).text();
  assert.equal(probe.calls.length, 1);
  assert.equal(probe.calls[0].matched, false);
  assert.equal(probe.calls[0].replySha256, digest("title"));
});

test("provider failures keep counts but never record a valid answer or raw error", async (t) => {
  const probe = await harness(t, (_, res) => {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "sensitive", n_ctx: 8, n_prompt_tokens: 20 },
      }),
    );
  });
  const response = await probe.send(
    JSON.stringify({ messages: [{ role: "user", content: "line\nbreak" }] }),
  );
  assert.equal(response.status, 400);
  await response.text();
  assert.equal(probe.calls[0].n_ctx, 8);
  assert.equal(probe.calls[0].n_prompt_tokens, 20);
  assert.equal(probe.calls[0].replySha256, undefined);
  assert.doesNotMatch(JSON.stringify(probe.calls), /sensitive/);
});

test("suite fixes the first three replay bytes and varies language, key, position and identity", () => {
  const cases = localCases({ suite: true });
  assert.equal(cases.length, 9);
  assert.deepEqual(localCases({ replay: true }), cases.slice(0, 1));
  assert.deepEqual(localCases({ suite: true, cases: "3" }), cases.slice(0, 3));
  const original = [
    '{"shipment":"200e5ac0","shipped":583,"returned":7}',
    '{"shipment":"720968f9","shipped":615,"returned":7}',
    '{"shipment":"d01a1baa","shipped":665,"returned":7}',
  ];
  assert.deepEqual(
    cases.slice(0, 3).map((c) => c.prompt),
    original.map(
      (json) =>
        "Do not use tools. What is the value of shipped? Reply with only the number. No explanation.\n" +
        json,
    ),
  );
  assert.equal(new Set(cases.map((c) => c.username)).size, 9);
  assert.equal(new Set(cases.map((c) => c.promptSha256)).size, 9);
  assert.deepEqual(
    cases
      .slice(3)
      .map((c) => [
        c.language,
        c.field,
        c.sample[c.field],
        Object.keys(c.sample).indexOf(c.field),
      ]),
    [
      ["en", "available", 274, 0],
      ["zh", "paid", 842, 2],
      ["en", "delivered", 391, 1],
      ["zh", "库存", 526, 0],
      ["en", "booked", 738, 2],
      ["zh", "退款", 164, 1],
    ],
  );
  for (const c of cases) {
    assert.equal(c.expectedSha256, digest(String(c.sample[c.field])));
    assert.ok(c.prompt.split("\n")[0].includes(c.field));
    assert.deepEqual(JSON.parse(c.prompt.split("\n")[1]), c.sample);
  }
});

test("single random and standard modes remain available and bad suite sizes fail early", () => {
  assert.equal(localCases().length, 1);
  assert.match(
    localCases({ standard: true })[0].prompt,
    /^What is the value of shipped/,
  );
  for (const cases of ["0", "-1", "10", "1.5", "2x", "", "1e0"]) {
    assert.throws(() => localCases({ suite: true, cases }), /--cases/);
  }
  assert.throws(() => localCases({ cases: "1" }), /--suite/);
  assert.throws(() => localCases({ suite: true, replay: true }), /exclusive/);
});

function example() {
  const fixture = localCases({ replay: true })[0];
  const { prompt, expectedSha256 } = fixture;
  const messages = [
    { type: "human", content: [{ text: prompt }] },
    { role: "assistant", content: "583" },
  ];
  const initial = snapshotTurn(
    prompt,
    messages,
    [prompt.replace("\n", " ")],
    ["583\n"],
  );
  const trial = {
    expectedSha256,
    threadSha256: digest("new"),
    initial,
    restored: initial,
    abruptExit: 73,
  };
  const call = {
    matched: true,
    stream: true,
    completeStream: true,
    status: 200,
    phase: "initial",
    replySha256: expectedSha256,
    replyValue: "583",
  };
  return { trial, call, prompt, messages };
}

test("a corrected UI retains the raw wrong answer and never counts as end-to-end success", () => {
  const { trial, call } = example();
  assert.equal(
    evaluateCase(trial, [call, { ...call, stream: false }]).ok,
    true,
  );
  const checked = evaluateCase(trial, [
    { ...call, replySha256: digest("7"), replyValue: "7" },
  ]);
  assert.deepEqual(checked.rawAnswer, { sha256: digest("7"), value: "7" });
  assert.equal(
    checked.uiCorrect && checked.storedCorrect && checked.readAfterRestart,
    true,
  );
  assert.equal(checked.modelUiMismatch, true);
  assert.equal(checked.answerCorrect, false);
  assert.equal(checked.ok, false);
});

test("both authenticated reads must preserve one exact user and assistant turn", () => {
  const { trial, call, prompt, messages } = example();
  for (const invalid of [
    snapshotTurn(prompt, messages, [], ["583"]),
    snapshotTurn(prompt, messages, [prompt, prompt], ["583"]),
    snapshotTurn(prompt, messages, [prompt], ["583", "583"]),
    snapshotTurn(prompt, messages.concat(messages[0]), [prompt], ["583"]),
    snapshotTurn(prompt, messages.concat(messages[1]), [prompt], ["583"]),
    snapshotTurn(prompt, messages, [prompt], ["583\nadditional text"]),
    snapshotTurn(
      prompt,
      [messages[0], { type: "ai", content: "7" }],
      [prompt],
      ["583"],
    ),
  ]) {
    assert.equal(
      evaluateCase({ ...trial, initial: invalid }, [call]).ok,
      false,
    );
    assert.equal(
      evaluateCase({ ...trial, restored: invalid }, [call]).ok,
      false,
    );
  }
  assert.equal(evaluateCase({ ...trial, abruptExit: 0 }, [call]).ok, false);
  assert.equal(
    evaluateCase({ ...trial, reusedThread: true }, [call]).ok,
    false,
  );
});

test("reject duplicate streams, missing streams, replay inference and a leaked business ID", () => {
  const { trial, call } = example();
  for (const calls of [
    [],
    [call, call],
    [{ ...call, stream: false }],
    [{ ...call, completeStream: false }],
    [{ ...call, foreignSample: true }],
    [call, { ...call, phase: "restore" }],
    [call, { ...call, phase: "restore", stream: false }],
  ])
    assert.equal(evaluateCase(trial, calls).ok, false);
});

test("observer scopes requests by active case and phase, flags earlier memory and truncated SSE", async (t) => {
  const cases = localCases({ suite: true, cases: "2" });
  const scope = { caseNumber: 2, phase: "initial" };
  const probe = await harness(
    t,
    (_, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end('data: {"choices":[{"delta":{"content":"615"}}]}\n\n');
    },
    cases,
    () => scope,
  );
  const user = { role: "user", content: cases[1].prompt };
  for (const messages of [
    [{ role: "system", content: cases[0].sample.shipment }, user],
    [user],
  ]) {
    await (await probe.send(JSON.stringify({ messages, stream: true }))).text();
    scope.phase = "restore";
  }
  assert.deepEqual(
    probe.calls.map((c) => [
      c.caseNumber,
      c.phase,
      c.matched,
      c.foreignSample,
      c.replyValue,
      c.completeStream,
    ]),
    [
      [2, "initial", true, true, "615", false],
      [2, "restore", true, false, "615", false],
    ],
  );
  assert.doesNotMatch(JSON.stringify(probe.calls), /200e5ac0|720968f9|shipped/);
});
