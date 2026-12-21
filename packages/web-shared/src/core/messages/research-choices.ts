import type { Item, Turn } from "@/core/realtime/items";
import { isRecord } from "../utils/guards";

/** The tool preview can end halfway through the first title. Its prefix binds
 * the entire ordered list, independently of the assistant's answer text. */
export type ResearchReceipt = {
  thread: string;
  answer: string;
  key: string;
  expires: number;
  office: boolean;
  original?: string;
};

const KEY = /^(A|B|table|reading|review|headings)\.([a-f0-9]{64})$/;
const EDIT_PREFIX =
  /^\{\s*"ok"\s*:\s*false,\s*"status"\s*:\s*"needs_user_takeover",\s*"heading_edit_sha256"\s*:\s*"([a-f0-9]{64})"\s*,/;
const PREFIX =
  /^\{\s*"ok"\s*:\s*false,\s*"status"\s*:\s*"needs_user_takeover",\s*"research_menu"\s*:\s*"((?:A|B|table|reading|review)\.[a-f0-9]{64})"\s*,/;
export function researchReceipt(
  turn: Turn,
  items: Item[],
  answer: string,
): ResearchReceipt | null {
  if (turn.status !== "completed" || turn.error || !turn.threadId || !answer)
    return null;
  const calls = items.filter((item) => item.type === "commandExecution");
  const call = calls[0];
  const replies = items.filter(
    (item) => item.type === "agentMessage" && item.messageKind !== "commentary",
  );
  const reply = replies[0];
  if (
    calls.length !== 1 ||
    !call ||
    call.status !== "failed" ||
    (call.command !== "browser_research" &&
      call.command !== "browser_office_report") ||
    typeof call.aggregatedOutput !== "string" ||
    replies.length !== 1 ||
    reply?.id !== answer ||
    reply.status !== "completed" ||
    items.indexOf(reply) <= items.indexOf(call) ||
    items.filter((item) => item.type === "userMessage").length !== 1 ||
    items.some(
      (item) =>
        item.type === "steeringUserMessage" ||
        item.type === "mcpToolCall" ||
        item.type === "fileChange",
    )
  )
    return null;
  const preview = call.aggregatedOutput.slice(0, 220);
  const edit = EDIT_PREFIX.exec(preview)?.[1];
  const user = items.find((item) => item.type === "userMessage");
  if (
    edit &&
    (call.command !== "browser_research" ||
      !user ||
      user.status !== "completed" ||
      items.indexOf(user) >= items.indexOf(call) ||
      user.attachments?.length ||
      typeof user.text !== "string" ||
      user.text.length > 1800)
  )
    return null;
  const key = edit ? "headings." + edit : PREFIX.exec(preview)?.[1];
  const start = Date.parse(call.createdAt);
  if (
    !key ||
    !Number.isFinite(start) ||
    (key.startsWith("review.") && call.command !== "browser_office_report")
  )
    return null;
  return {
    key,
    answer,
    thread: turn.threadId,
    expires: start + 30 * 60 * 1000,
    office: call.command === "browser_office_report",
    ...(edit && user && { original: user.text }),
  };
}

export type ResearchMenu = {
  title: string;
  chinese: boolean;
  source: string;
  options: { title: string; reply: string }[];
  edit?: { requested: string[]; actual: string[]; draft: string };
};

export function activeResearchReceipt(
  value: unknown,
  thread: string,
  answer: string,
): value is ResearchReceipt {
  if (!isRecord(value) || !thread || !answer) return false;
  const r = value;
  const now = Date.now();
  return (
    r.thread === thread &&
    r.answer === answer &&
    typeof r.key === "string" &&
    KEY.test(r.key) &&
    typeof r.office === "boolean" &&
    (r.original === undefined || typeof r.original === "string") &&
    (!r.key.startsWith("review.") || r.office) &&
    (!r.key.startsWith("headings.") ||
      (!r.office && typeof r.original === "string")) &&
    typeof r.expires === "number" &&
    r.expires > now &&
    r.expires <= now + 30 * 60 * 1000
  );
}

function tableMenu(text: string, source: string): ResearchMenu | null {
  const [header, ...lines] = text.split("\n");
  if (!header || !lines.length || lines.length > 5) return null;
  const chinese = header.startsWith("第") || header.startsWith("本页");
  const number = source === "A" ? 1 : 2;
  const title =
    source === "table"
      ? chinese
        ? "本页有多张相关表，尚未选定范围。要限定在某个章节，请在 30 分钟内回复下列一项。"
        : "Several tables may be relevant. To limit this request to a section, send one of these replies within 30 minutes."
      : chinese
        ? "第 " +
          number +
          " 个来源（" +
          source +
          "）有多张相关表。请在 30 分钟内回复下列一项，只限定该站的章节。"
        : "Source " +
          source +
          " (page " +
          number +
          ") has several possible tables. To narrow this page only, send one of these replies within 30 minutes.";
  if (header !== title) return null;
  const prefix = chinese
    ? "继续调研，选表" + (source === "table" ? "" : " " + source) + "「"
    : "Continue research" +
      (source === "table" ? "" : " on " + source) +
      ' in section "';
  const options = [];
  for (const line of lines) {
    if (!line.startsWith("• " + prefix) || !line.endsWith(chinese ? "」" : '"'))
      return null;
    options.push({
      title: line.slice(2 + prefix.length, -1),
      reply: line.slice(2),
    });
  }
  return { title, chinese, source, options };
}

function readingMenu(text: string): ResearchMenu | null {
  const chinese = text.startsWith("目录里");
  const title = chinese
    ? "目录里有多个可能的条目。请在 30 分钟内任选一句回复。"
    : "Several entries fit, including ";
  const ending = chinese
    ? "。我会重新核对目录，按原任务的范围继续。"
    : ". Reply within 30 minutes with “Continue research with” followed by the exact title. I’ll recheck the index and continue the original task.";
  if (!text.startsWith(title) || !text.endsWith(ending)) return null;
  const parts = text
    .slice(title.length, -ending.length)
    .split(chinese ? "、" : ", ");
  if (parts.length < 2 || parts.length > 4) return null;
  const options = [];
  const prefix = chinese ? "「继续调研，选 " : '"';
  for (const line of parts) {
    if (!line.startsWith(prefix) || !line.endsWith(chinese ? "」" : '"'))
      return null;
    const label = line.slice(prefix.length, -1);
    if (!/^[A-Za-z ()]{4,55}$/.test(label)) return null;
    options.push({
      title: label,
      reply: chinese
        ? "继续调研，选 " + label
        : 'Continue research with "' + label + '"',
    });
  }
  return { title, chinese, source: "reading", options };
}

async function sha256(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", raw);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

async function reportReview(
  text: string,
  receipt: ResearchReceipt,
): Promise<ResearchMenu | null> {
  if (!receipt.office || text.length > 48100) return null;
  const chinese = /^已核对 [1-9]\d* 条记录，尚未生成文件。\n\n/.test(text);
  if (
    !chinese &&
    !/^Checked (?:1 record|[1-9]\d* records)\. No files created yet\.\n\n/.test(
      text,
    )
  )
    return null;
  const ending = chinese
    ? "\n\n核对数据和来源后，请在 30 分钟内回复「确认生成文件」。"
    : "\n\nReview the data and sources. Reply “create the files” in this chat within 30 minutes.";
  const footer = (
    chinese ? / 核对码 `([0-9a-f]{16})`$/ : / Review ID `([0-9a-f]{16})`$/
  ).exec(text);
  if (!footer || !footer[1] || footer.index + footer[0].length !== text.length)
    return null;
  const body = text.slice(0, footer.index);
  const updated = chinese
    ? body.endsWith(
        "\n\n请核对新版，在 30 分钟内点击确认按钮，或回复「确认生成文件 #核对码」。",
      ) &&
      /^已核对 [1-9]\d* 条记录，尚未生成文件。\n\n(?:来源表已更新，原确认已失效。|已按原任务重新核对，上一版核对码已失效。请以本次预览为准。)/.test(
        body,
      )
    : body.endsWith(
        "\n\nReview the update, then click the button or reply “create the files #Review ID” within 30 minutes.",
      ) &&
      /^Checked (?:1 record|[1-9]\d* records)\. No files created yet\.\n\n(?:The source changed\. Your previous approval has expired\. |Checked the original request again\. The previous review ID has expired\. Review these results\.)/.test(
        body,
      );
  if (
    (!updated && !body.endsWith(ending)) ||
    (await sha256(receipt.key + "\n" + body)).slice(0, 16) !== footer[1]
  )
    return null;
  const command = chinese ? "确认生成文件" : "Create the files";
  const title = !updated
    ? command
    : chinese
      ? "确认新版并生成文件"
      : "Approve updated files";
  return {
    title,
    chinese,
    source: "review",
    options: [{ title, reply: command + " #" + footer[1] }],
  };
}

async function headingMenu(
  text: string,
  original: string,
  digest: string,
): Promise<ResearchMenu | null> {
  // The executor binds all three strings. Take the URL only from the user,
  // and perform a single pass over the two quoted spans in their question.
  const url = /^https:\/\/[a-zA-Z0-9.-]+(?:\/[\p{L}\p{N}_.~/+-]*)?(?= )/u.exec(
    original,
  )?.[0];
  if (!url || original.length > 1800 || /[\r\n]/.test(original)) return null;
  const labels = Array.from(
    text.matchAll(/[「“]([^「」“”\r\n]{1,64})[」”]/g),
    (m) => m[1] ?? "",
  );
  if (labels.length !== 4) return null;
  const requested = labels.slice(0, 2);
  const actual = labels.slice(2);
  if (
    labels.some((v) => !/^[a-zA-ZΑ-Ωα-ωµ\u3400-\u9fff²³ °·/]+$/.test(v)) ||
    requested.every((v, i) => v === actual[i])
  )
    return null;
  let index = 0;
  const draft = original.replace(
    /["“「]([^"“”「」\n]{1,64})["”」]/g,
    (match: string, name: string) => {
      const i = index++;
      return requested[i] === name && actual[i]
        ? match.slice(0, 1) + actual[i] + match.slice(-1)
        : match;
    },
  );
  if (
    index !== 2 ||
    draft === original ||
    (await sha256([original, text, draft].join("\n"))) !== digest
  )
    return null;
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return null;
  }
  return {
    source: "headings",
    chinese: text.startsWith("没有找到"),
    title: hostname,
    options: [],
    edit: { requested, actual, draft },
  };
}

function plainOption(name: string): boolean {
  if (
    /^[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff ()（）:-]*[?？]?$/.test(
      name,
    )
  ) {
    return true;
  }
  // As in section_name on the host, accept one possessive inside an
  // otherwise plain heading. Never normalize the signed or submitted text.
  const stem = name.replace(/([a-zA-Z])[’'](?=s [a-zA-Z])/, "$1");
  return (
    stem !== name &&
    /^[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff ()（）-]*[?？]?$/.test(
      stem,
    )
  );
}

export async function checkedResearchMenu(
  text: string,
  receipt: ResearchReceipt,
): Promise<ResearchMenu | null> {
  if (!globalThis.crypto?.subtle) return null;
  const [, source, expected] = KEY.exec(receipt.key) ?? [];
  if (!source || !expected) return null;
  if (source === "review") return reportReview(text, receipt);
  if (text.length > 1200) return null;
  if (source === "headings")
    return !receipt.office && receipt.original
      ? headingMenu(text, receipt.original, expected)
      : null;
  const menu =
    source === "reading" ? readingMenu(text) : tableMenu(text, source);
  if (!menu) return null;
  const names = menu.options.map((o) => o.title);
  if (
    names.some(
      (name) =>
        name.length > 70 ||
        !plainOption(name) ||
        name.trim() !== name ||
        name.includes("  ") ||
        /[\r\n\t]/.test(name),
    ) ||
    new Set(names.map((name) => name.toLowerCase())).size !== names.length
  )
    return null;
  return (await sha256(JSON.stringify([source, ...names]))) === expected
    ? menu
    : null;
}
