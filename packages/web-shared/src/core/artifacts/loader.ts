import { EchoAPIError, apiFetch, apiGet, untypedApi } from "@/core/api/request";
import { isAIMessage } from "@/core/api/types";
import type { BaseStream } from "@/core/api/use-stream-types";
import { isRecord } from "@/core/utils/guards";

import type { AgentThreadState } from "../threads";

import { isLocalFilesystemPath, urlOfArtifact } from "./utils";

export class ArtifactLoadError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ArtifactLoadError";
    this.status = status;
  }
}

export function isTextContentType(contentType?: string): boolean {
  const essence = (contentType ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!essence) return false;
  if (essence.startsWith("text/")) return true;
  return (
    essence.includes("json") ||
    essence.includes("xml") ||
    essence.includes("javascript") ||
    essence.includes("yaml") ||
    essence.includes("toml") ||
    essence.includes("csv") ||
    essence.includes("ndjson") ||
    essence.includes("x-sh") ||
    essence.includes("sql")
  );
}

export function isLikelyBinaryBuffer(
  bytes: Uint8Array,
  contentType = "",
): boolean {
  const essence = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    essence.startsWith("image/") ||
    essence.startsWith("video/") ||
    essence.startsWith("audio/") ||
    essence.startsWith("font/") ||
    essence === "application/pdf" ||
    essence === "application/zip" ||
    essence === "application/gzip" ||
    essence === "application/x-7z-compressed"
  ) {
    return true;
  }
  const textHeader = isTextContentType(essence);
  const sampleLen = Math.min(bytes.length, 8192);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i]!;
    if (b === 0) return true;
    if (!textHeader && (b < 0x09 || (b > 0x0d && b < 0x20))) {
      controlCount++;
    }
  }
  if (!textHeader && sampleLen > 0 && controlCount / sampleLen > 0.1) {
    return true;
  }
  return false;
}

export async function loadArtifactContent({
  filepath,
  threadId,
  isMock,
}: {
  filepath: string;
  threadId: string;
  isMock?: boolean;
}) {
  let enhancedFilepath = filepath;
  if (filepath.endsWith(".skill")) {
    enhancedFilepath = filepath + "/SKILL.md";
  }
  if (!isMock && isLocalFilesystemPath(enhancedFilepath)) {
    try {
      const response = await apiFetch("get", "/api/fs/read", {
        query: {
          path: enhancedFilepath,
          max_lines: 5000,
          thread_id: threadId || undefined,
        },
        cache: "no-store",
      });
      const text = await response.text();
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) {
          const rawContent =
            typeof parsed.content === "string" ? parsed.content : "";
          const isBinary =
            parsed.binary === true || rawContent.includes("\0");
          return {
            content: isBinary ? "" : rawContent,
            url: "",
            contentType: isBinary ? "application/octet-stream" : "text/plain",
            isBinary,
          };
        }
      }
      const isBinary = text.includes("\0");
      return {
        content: isBinary ? "" : text,
        url: "",
        contentType,
        isBinary,
      };
    } catch (error) {
      if (error instanceof EchoAPIError) {
        throw new ArtifactLoadError(error.status, error.message);
      }
      throw error;
    }
  }
  const url = urlOfArtifact({ filepath: enhancedFilepath, threadId, isMock });
  let response: Response;
  try {
    response = await untypedApi.fetch("get", url, {
      reason:
        "urlOfArtifact resolves the full URL (multi-segment artifact path, mock route)",
      baseUrl: "",
      errorMessage: (failure) => `artifact request failed (${failure.status})`,
    });
  } catch (error) {
    if (error instanceof EchoAPIError) {
      throw new ArtifactLoadError(error.status, error.message);
    }
    throw error;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (typeof response.arrayBuffer === "function") {
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const isBinary = isLikelyBinaryBuffer(bytes, contentType);
    const content = isBinary
      ? ""
      : new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return { content, url, contentType, isBinary };
  }
  const text = await response.text();
  const isBinary =
    isLikelyBinaryBuffer(new Uint8Array(0), contentType) || text.includes("\0");
  return {
    content: isBinary ? "" : text,
    url,
    contentType,
    isBinary,
  };
}

export function loadArtifactContentFromToolCall({
  url: urlString,
  thread,
}: {
  url: string;
  thread: BaseStream<AgentThreadState>;
}) {
  const url = new URL(urlString);
  const toolCallId = url.searchParams.get("tool_call_id");
  const messageId = url.searchParams.get("message_id");
  if (messageId && toolCallId) {
    const message = thread.messages.find((message) => message.id === messageId);
    if (message && isAIMessage(message) && message.tool_calls) {
      const toolCall = message.tool_calls.find(
        (toolCall) => toolCall.id === toolCallId,
      );
      if (toolCall) {
        return typeof toolCall.args.content === "string"
          ? toolCall.args.content
          : undefined;
      }
    }
  }
}

export function loadToolCallInfo({
  url: urlString,
  thread,
}: {
  url: string;
  thread: BaseStream<AgentThreadState>;
}) {
  const url = new URL(urlString);
  const toolCallId = url.searchParams.get("tool_call_id");
  const messageId = url.searchParams.get("message_id");
  if (messageId && toolCallId) {
    const message = thread.messages.find((message) => message.id === messageId);
    if (message && isAIMessage(message) && message.tool_calls) {
      const toolCall = message.tool_calls.find(
        (toolCall) => toolCall.id === toolCallId,
      );
      if (toolCall) {
        return {
          name: toolCall.name,
          path:
            typeof toolCall.args.path === "string"
              ? toolCall.args.path
              : undefined,
          content:
            typeof toolCall.args.content === "string"
              ? toolCall.args.content
              : undefined,
          oldStr:
            typeof toolCall.args.old_str === "string"
              ? toolCall.args.old_str
              : undefined,
          newStr:
            typeof toolCall.args.new_str === "string"
              ? toolCall.args.new_str
              : undefined,
        };
      }
    }
  }
  return null;
}

export async function loadOriginalFileContent(path: string, threadId?: string) {
  let data: { binary?: boolean; content: string };
  try {
    // ``binary`` is sent for non-text files but missing from FsReadResponse.
    data = await apiGet("/api/fs/read", {
      query: { path, max_lines: 5000, thread_id: threadId || undefined },
    });
  } catch (error) {
    // Any HTTP failure means "no original content".
    if (error instanceof EchoAPIError) return null;
    throw error;
  }
  if (data.binary) return null;
  return data.content;
}
