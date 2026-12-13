import type { MentionItem } from "@/components/workspace/mention-autocomplete";
import type { Locale } from "@/core/i18n/locale";
import { MENTION_COPY } from "@/core/i18n/locales/context-mentions";
import { swallow } from "@/core/utils/log";
import { searchAllOrgDriveFiles } from "./api";

export interface DriveReferenceTarget {
  org_id: string;
  drive_id: string;
  space: string;
  scope_id: string;
  path: string;
}

export function encodeDriveReferenceUri(ref: DriveReferenceTarget): string {
  const payload = {
    org_id: ref.org_id,
    drive_id: ref.drive_id || "builtin",
    space: ref.space || "shared",
    scope_id: ref.scope_id || "",
    path: ref.path,
  };
  const json = JSON.stringify(payload);
  let escaped = "";
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i);
    escaped += code < 0x7f ? json.charAt(i) : `\\u${code.toString(16).padStart(4, "0")}`;
  }
  const bytes = new TextEncoder().encode(escaped);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const b64 = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `echo-drive:${b64}`;
}

export function formatDriveReferenceMention(
  ref: DriveReferenceTarget,
  label?: string,
): string {
  const fallback = ref.path.split("/").pop() || ref.path;
  const safeLabel = (label || fallback).replace(/[\\\]]/g, (ch) => `\\${ch}`);
  return `@[${safeLabel}](${encodeDriveReferenceUri(ref)})`;
}

export const DRIVE_CATEGORY_ITEM: MentionItem = {
  type: "drive",
  label: MENTION_COPY["zh-CN"].drive,
  value: "drive:",
  description: MENTION_COPY["zh-CN"].driveHint,
  icon: "drive",
};

export type DriveAutocompleteState =
  | { mode: "none" }
  | { mode: "category-only" }
  | { mode: "candidates"; search: string }
  | { mode: "inline"; search: string };

export function driveAutocompleteState(query: string): DriveAutocompleteState {
  const q = query.trim();
  const low = q.toLowerCase();
  if (low.startsWith("drive:")) {
    return { mode: "candidates", search: q.slice("drive:".length).trim() };
  }
  if (q.startsWith("云盘:") || q.startsWith("云盘：")) {
    return { mode: "candidates", search: q.slice(3).trim() };
  }
  if (q === "") {
    return { mode: "category-only" };
  }
  if (
    "drive".startsWith(low) ||
    "云盘".startsWith(q) ||
    "企业云盘".startsWith(q)
  ) {
    return { mode: "category-only" };
  }
  if (!low.includes(":") && q.length >= 2) {
    return { mode: "inline", search: q };
  }
  return { mode: "none" };
}

export async function fetchDriveMentionCandidates(
  search: string,
  signal: AbortSignal,
  limit = 12,
  locale: Locale = "zh-CN",
): Promise<MentionItem[]> {
  try {
    const data = await searchAllOrgDriveFiles(
      { q: search, mode: "hybrid", limit },
      signal,
    );
    const hits = Array.isArray(data?.hits) ? data.hits : [];
    return hits.map((hit) => {
      const spaceText = MENTION_COPY[locale][hit.space] || hit.space;
      const orgText = hit.org_name ? `${hit.org_name} · ` : "";
      const snippetPart = hit.snippet ? ` · ${hit.snippet}` : "";
      return {
        type: "drive",
        label: hit.file_name || hit.rel_path,
        value: hit.rel_path,
        description: `${orgText}${spaceText} / ${hit.rel_path}${snippetPart}`,
        icon: "drive",
        driveRef: {
          org_id: hit.org_id || "",
          drive_id: hit.drive_id || "builtin",
          space: hit.space || "shared",
          scope_id: hit.scope_id || "",
          path: hit.rel_path,
        },
      };
    });
  } catch (e) {
    swallow(e);
    return [];
  }
}
