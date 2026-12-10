import {
  sanitizeLegacyGuardDiagnostic,
  stripLeakedRendererMarkup,
} from "@/core/messages/utils";
import { normalizeRendererSpacing } from "@/core/messages/visible-content";

/**
 * Hide leaked runtime control tags without changing examples inside fenced
 * code blocks. Historical messages pass through this renderer too, so the
 * display repairs already-persisted replies as well as new streams.
 */
function needsRendererCleanup(value: string): boolean {
  return (
    /[<\-质量]/.test(value) ||
    /这轮任务没有完成|任务未能完成|The proposed Final Answer/i.test(value)
  );
}

export function stripLeakedControlMarkup(value: string): string {
  if (!value) return value;
  // Cheap bail-out: every pattern below requires at least one of these
  // first-marks (control tags, the legacy guard boilerplate, markdown
  // rules). Plain prose skips the whole regex chain unchanged.
  if (!needsRendererCleanup(value)) return value;
  const withoutControlTags = stripLeakedRendererMarkup(value, { trim: false });
  // Compatibility repair for replies persisted before guard diagnostics were
  // moved to structured turn state. Match only the exact legacy boilerplate,
  // not ordinary prose that happens to discuss a guard by name.
  const withoutLegacyNotice = withoutControlTags
    .replace(
      /(?:\n{0,2}---\s*)?\n*\s*质量提示：「[^\n」]+ guard」未通过证据门禁。此前给出的收尾答案未满足要求（该次提交是模型自身发起的，未被系统接受）；为避免继续空转，现将已有结果交付。(?:\n{2,}另：本回合检测到工具执行环境受限[\s\S]*?环境中重试。)?/g,
      "",
    )
    .replace(/\n{3,}/g, "\n\n");
  return sanitizeLegacyGuardDiagnostic(withoutLegacyNotice);
}

function escapeTableCodePipes(line: string) {
  return line.replace(/(`+)([\s\S]*?)\1/g, (span, ticks, code) => {
    const escaped = String(code).replace(/(^|[^\\])\|/g, "$1\\|");
    return `${ticks}${escaped}${ticks}`;
  });
}

/**
 * Protect pipes inside inline-code spans that live in Markdown table rows.
 *
 * GFM recognizes ``|`` as a cell separator before it resolves inline code,
 * so model output such as ``| selector | `[data-theme="steel|mint"]` |``
 * is otherwise split into extra columns. Escaping only pipes enclosed by
 * backticks preserves ordinary table delimiters and renders the code text
 * without a visible backslash. Fenced code blocks are deliberately ignored.
 */
export function stabilizeMarkdownTableCodePipes(value: string): string {
  if (!value) return value;
  // Cheap bail-out: the transform only touches lines containing both a
  // pipe and a backtick. A single O(n) scan saves the per-line
  // split/map/join allocation on the streaming hot path for the common
  // case (prose without tables).
  if (!value.includes("|") || !value.includes("`")) return value;
  let inFence = false;
  return value
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence || !line.includes("|") || !line.includes("`")) return line;
      return escapeTableCodePipes(line);
    })
    .join("\n");
}

export function prepareMarkdown(source: string) {
  return stabilizeMarkdownTableCodePipes(stripLeakedControlMarkup(source));
}

/** Cache complete lines while preserving a single Markdown document for block references. */
export function createMarkdownPreparer() {
  let prefix = "";
  let output = "";
  let normalize = false;
  let inRendererFence = false;
  let inTableFence = false;

  return (source: string) => {
    // Leaked control tags and the old diagnostic can remove entire paragraphs.
    // Keep the canonical whole-document repair for those uncommon messages.
    if (
      source.length < 2048 ||
      /<|guard|execute|proposed|completed/i.test(source)
    ) {
      prefix = output = "";
      return prepareMarkdown(source);
    }
    const cleanup = needsRendererCleanup(source);
    if (!prefix || cleanup !== normalize || !source.startsWith(prefix)) {
      prefix = output = "";
      normalize = cleanup;
      inRendererFence = inTableFence = false;
    }
    let start = prefix.length;
    let codeFence = inRendererFence;
    let tableFence = inTableFence;
    for (;;) {
      const end = source.indexOf("\n", start);
      let line = source.slice(start, end === -1 ? undefined : end);
      if (cleanup) {
        if (end !== -1 && line.endsWith("\r")) line = line.slice(0, -1);
        if (/^\s*```/.test(line)) codeFence = !codeFence;
        else if (!codeFence) line = normalizeRendererSpacing(line);
      }
      if (/^\s*(```|~~~)/.test(line)) tableFence = !tableFence;
      else if (!tableFence && line.includes("|") && line.includes("`"))
        line = escapeTableCodePipes(line);

      if (end === -1) {
        prefix = source.slice(0, start);
        // The unfinished line is provisional, including a partial fence.
        return output + line;
      }
      if (cleanup && !line) {
        if (output && !output.endsWith("\n\n")) output += "\n";
      } else output += line + "\n";
      start = end + 1;
      inRendererFence = codeFence;
      inTableFence = tableFence;
    }
  };
}
