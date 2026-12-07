import type { Message } from "@/core/api/types";
import { extractTextFromMessage } from "./utils";

export function exportMessagesToMarkdown(
  messages: readonly Message[],
  options?: { title?: string; threadId?: string },
): string {
  const title = options?.title?.trim() || "Echo AI 对话记录";
  const lines: string[] = [`# ${title}`];
  if (options?.threadId) {
    lines.push(`> Thread: \`${options.threadId}\``);
  }
  lines.push("");

  for (const msg of messages) {
    if (msg.type !== "human" && msg.type !== "ai") {
      continue;
    }
    const text = extractTextFromMessage(msg).trim();
    if (!text) {
      continue;
    }
    const heading = msg.type === "human" ? "## 用户" : "## 助手";
    lines.push(heading, "", text, "", "---", "");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
