import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { checkDesktopHandoff } from "../../scripts/desktop-handoff-check.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");

function fixture(app, fault = "") {
  const values = app === "ai" ? [322, 359] : [359, 322];
  const sources = values.map((v) => `{"shipped":${v}}`);
  const draft = {
    id: "d1", fingerprint: "a".repeat(64), status: "pending",
    difference: String(values[0] - values[1]), report_sha256: null,
  };
  const markdown = [
    "# File comparison", "    Field = shipped", "    Review = d1",
    "    Approved fingerprint = " + draft.fingerprint,
    ...sources.map((raw) => "    SHA-256 = " + hash(raw)),
    "    A - B = " + draft.difference, "",
  ].join("\n");
  const report = { markdown, sha256: hash(markdown) };
  const approved = { ...draft, status: "approved", report_sha256: report.sha256 };
  const sent = {
    id: "h1", thread_id: "t1", comparison_id: "d1", fingerprint: draft.fingerprint,
    status: "sent", acknowledged_at: null, report_sha256: report.sha256,
  };
  const confirmed = { ...sent, status: "acknowledged", acknowledged_at: "2026-12-13T05:00:00Z" };
  const thread = "/api/threads/t1";
  const reviews = thread + "/comparisons";
  const item = reviews + "/d1";
  const history = item + "/handoffs";
  const box = "/api/comparison-handoffs";
  const inbox = box + "/inbox";
  const view = box + "/h1/report";
  const ack = box + "/h1/acknowledge";
  const only = (row) => ({ items: row ? [row] : [] });
  const plan = [
    ["s", "POST", "/api/threads", 200, { thread_id: "t1" }],
    ["s", "POST", thread + "/uploads", 200, { files: [{ artifact_url: "a" }, { artifact_url: "b" }] }],
    ["s", "POST", reviews, 200, draft],
    ["s", "GET", item + "/report", 404],
    ["s", "GET", reviews, 200, only(draft)],
    ["s", "POST", item + "/decision", 200, approved],
    ["s", "GET", item + "/report", 200, report],
    ["r", "POST", box + "/pairing", 200, { code: "AABBCCDDEEFF" }],
    ["s", "POST", history, 200, sent],
    ["restart"],
    ["s", "POST", history, 200, fault === "duplicate" ? { ...sent, id: "h2" } : sent],
    ["s", "POST", history, 409],
    ["s", "GET", view, 404],
    ["s", "POST", ack, 404],
    ["s", "GET", inbox, 200, only(fault === "leak" && sent)],
    ["r", "GET", inbox, 200, only(sent)],
    ["r", "POST", ack, 409],
    ["r", "GET", view, 200, fault === "tamper" ? { ...report, markdown: "changed" } : report],
    ["r", "POST", ack, 409],
    ["s", "GET", history, 200, only(fault === "automatic" ? confirmed : sent)],
    ["r", "POST", ack, 200, confirmed],
    ["r", "POST", ack, 200, confirmed],
    ["s", "GET", history, 200, only(confirmed)],
    ["s", "DELETE", thread, 204],
    ["r", "GET", inbox, 200, only(fault === "stale" && confirmed)],
    ["r", "GET", view, 404],
    ["r", "POST", ack, 404],
    ["s", "GET", item + "/report", 404],
    ["s", "GET", history, 404],
  ];
  const bodies = [];
  const request = (role) => async (method, url, status = 200, body) => {
    const row = plan.shift();
    assert.deepEqual([role, method, url, status], row.slice(0, 4));
    bodies.push(body);
    return structuredClone(row[4] ?? null);
  };
  async function restart() {
    assert.deepEqual(plan.shift(), ["restart"]);
    if (fault === "transport") throw new Error("secret-token-AABBCCDDEEFF");
  }
  return {
    options: { app, sender: request("s"), receiver: request("r"), restart },
    plan, bodies, sources, report,
  };
}

for (const app of ["ai", "os"]) {
  test(`${app} verifies one restart, replay, explicit receipt and deletion`, async () => {
    const { options, plan, bodies, sources, report } = fixture(app);
    assert.deepEqual(await checkDesktopHandoff(options), {
      reportSha256: report.sha256, acknowledged: true, replayVerified: true, deletionVerified: true,
    });
    assert.deepEqual(plan, []);
    assert.equal(bodies.length, 28);
    const files = bodies[1].getAll("files");
    assert.deepEqual(files.map((f) => f.name), ["warehouse.json", "dispatch.json"]);
    assert.deepEqual(await Promise.all(files.map((f) => f.text())), sources);
    assert.deepEqual(bodies[5], { decision: "approve", expected_fingerprint: "a".repeat(64) });
    assert.equal(bodies[8].code, "AABBCCDDEEFF");
    assert.deepEqual(bodies[8], bodies[9]);
    assert.notEqual(bodies[9].client_id, bodies[10].client_id);
    assert.equal(bodies[17].report_sha256, "0".repeat(64));
    assert.deepEqual(bodies[19], { report_sha256: report.sha256 });
    assert.deepEqual(bodies[20], bodies[19]);
  });
}

for (const [fault, message] of Object.entries({
  transport: "Desktop gateway restart failed",
  duplicate: "Delivery replay or one-time pairing check failed",
  leak: "Receiver session isolation failed",
  tamper: "Receiver report or opening check failed",
  automatic: "Receiver report or opening check failed",
  stale: "Deleted handoff isolation failed",
})) {
  test(`rejects ${fault} with a static diagnostic`, async () => {
    await assert.rejects(checkDesktopHandoff(fixture("ai", fault).options), (error) => {
      assert.equal(error.message, message);
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(error.stack, /secret-token|AABBCCDDEEFF/);
      return true;
    });
  });
}
