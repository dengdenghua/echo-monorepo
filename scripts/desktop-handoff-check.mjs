// Run on one isolated desktop gateway. The host owns both authenticated
// request functions and restarts the same gateway without rotating sessions.
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const mailbox = "/api/comparison-handoffs";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function check(condition) {
  if (!condition) throw new Error("Unexpected handoff state");
}

function segment(value) {
  check(typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value));
  return value;
}

export async function checkDesktopHandoff({ sender, receiver, app, restart }) {
  let stage = "Desktop handoff setup failed";
  try {
    check((app === "ai" || app === "os") && sender !== receiver);
    const [a, b] = app === "ai" ? [322, 359] : [359, 322];
    const inputs = [a, b].map((shipped) => JSON.stringify({ shipped }));
    const form = new FormData();
    for (const [i, name] of ["warehouse.json", "dispatch.json"].entries()) {
      form.append("files", new Blob([inputs[i]], { type: "application/json" }), name);
    }

    stage = "Managed thread upload failed";
    const thread = await sender("POST", "/api/threads", 200, {});
    const root = `/api/threads/${segment(thread.thread_id)}`;
    const { files } = await sender("POST", root + "/uploads", 200, form);
    check(files.length === 2 && files[0].artifact_url && files[1].artifact_url);

    stage = "Pending comparison check failed";
    const reviews = root + "/comparisons";
    const draft = await sender("POST", reviews, 200, {
      client_id: randomUUID(), field: "shipped",
      left: files[0].artifact_url, right: files[1].artifact_url,
    });
    check(draft.status === "pending" && draft.difference === String(a - b) &&
      /^[a-f0-9]{64}$/.test(draft.fingerprint) && draft.report_sha256 === null);
    const item = reviews + "/" + segment(draft.id);
    await sender("GET", item + "/report", 404);
    check(isDeepStrictEqual(await sender("GET", reviews), { items: [draft] }));

    stage = "Approved report verification failed";
    const approved = await sender("POST", item + "/decision", 200, {
      decision: "approve", expected_fingerprint: draft.fingerprint,
    });
    const report = await sender("GET", item + "/report");
    const reportSha256 = sha256(report.markdown);
    const lines = report.markdown.split("\n");
    check(approved.status === "approved" && approved.id === draft.id &&
      approved.fingerprint === draft.fingerprint && approved.report_sha256 === reportSha256 &&
      report.sha256 === reportSha256 && lines.includes("    Field = shipped") &&
      lines.includes("    Review = " + draft.id) &&
      lines.includes("    Approved fingerprint = " + draft.fingerprint) &&
      lines.includes("    A - B = " + (a - b)) &&
      inputs.every((input) => lines.includes("    SHA-256 = " + sha256(input))));

    stage = "Report pairing or delivery failed";
    const { code } = await receiver("POST", mailbox + "/pairing");
    check(/^[A-F0-9]{12}$/.test(code));
    const receipt = { report_sha256: reportSha256 };
    const delivery = { ...receipt, code, client_id: randomUUID() };
    const history = item + "/handoffs";
    const sent = await sender("POST", history, 200, delivery);
    check(sent.status === "sent" && sent.acknowledged_at === null &&
      sent.thread_id === thread.thread_id && sent.comparison_id === draft.id &&
      sent.fingerprint === draft.fingerprint && sent.report_sha256 === reportSha256);
    const target = mailbox + "/" + segment(sent.id);
    const ack = target + "/acknowledge";

    stage = "Desktop gateway restart failed";
    await restart();
    stage = "Delivery replay or one-time pairing check failed";
    check(isDeepStrictEqual(await sender("POST", history, 200, delivery), sent));
    await sender("POST", history, 409, { ...delivery, client_id: randomUUID() });

    stage = "Receiver session isolation failed";
    await sender("GET", target + "/report", 404);
    await sender("POST", ack, 404, receipt);
    check(isDeepStrictEqual(await sender("GET", mailbox + "/inbox"), { items: [] }));
    check(isDeepStrictEqual(await receiver("GET", mailbox + "/inbox"), { items: [sent] }));

    stage = "Receiver report or opening check failed";
    await receiver("POST", ack, 409, receipt);
    check(isDeepStrictEqual(await receiver("GET", target + "/report"), report));
    await receiver("POST", ack, 409, { report_sha256: "0".repeat(64) });
    check(isDeepStrictEqual(await sender("GET", history), { items: [sent] }));

    stage = "Explicit receipt check failed";
    const confirmed = await receiver("POST", ack, 200, receipt);
    check(confirmed.acknowledged_at && isDeepStrictEqual(confirmed, {
      ...sent, acknowledged_at: confirmed.acknowledged_at, status: "acknowledged",
    }));
    check(isDeepStrictEqual(await receiver("POST", ack, 200, receipt), confirmed));
    check(isDeepStrictEqual(await sender("GET", history), { items: [confirmed] }));

    stage = "Deleted handoff isolation failed";
    await sender("DELETE", root, 204);
    check(isDeepStrictEqual(await receiver("GET", mailbox + "/inbox"), { items: [] }));
    await receiver("GET", target + "/report", 404);
    await receiver("POST", ack, 404, receipt);
    await sender("GET", item + "/report", 404);
    await sender("GET", history, 404);
    return { reportSha256, acknowledged: true, replayVerified: true, deletionVerified: true };
  } catch {
    // Transport exceptions and response bodies can contain credentials.
    throw new Error(stage);
  }
}
