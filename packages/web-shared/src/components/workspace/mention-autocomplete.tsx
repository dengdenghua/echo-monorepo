/**
 * Mention Autocomplete — @ context references in chat input.
 *
 * Provides a dropdown that appears when the user types "@" in the chat input,
 * with categories for files, symbols, docs, web, git, folders, and terminal.
 *
 * Features:
 * - Trigger: typing "@" at word boundary
 * - Category browsing: shows all categories when no filter typed
 * - Type-specific search: "@file:main" searches files, "@symbol:My" searches symbols
 * - Fuzzy matching on partial input after @
 * - Keyboard navigation (ArrowUp/Down, Enter to select, Escape to close, Tab to complete)
 * - Selected mentions inserted as @type:reference tokens
 * - Debounced API calls for responsive autocomplete
 */

import type { Locale } from "@/core/i18n/locale";
import { MENTION_COPY, type MentionCopy } from "@/core/i18n/locales/context-mentions";
import {
  isRecord,
  isString,
  isUnknownArray,
  nullable,
  objectOf,
  optional,
} from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";
import { apiGet } from "@/core/api/request";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import {
  DRIVE_CATEGORY_ITEM,
  driveAutocompleteState,
  fetchDriveMentionCandidates,
  formatDriveReferenceMention,
  type DriveReferenceTarget,
} from "@/core/organizations/drive-mention";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

export { MentionAutocompletePopup, MentionBadge } from "./mention-autocomplete-popup";

// ============================================================================
// Types
// ============================================================================

export interface MentionItem {
  type: string;
  label: string;
  value: string;
  description: string;
  icon: string;
  /** Real avatar image (group members) — rendered instead of the icon. */
  avatarUrl?: string;
  /** Enterprise Cloud Drive target metadata when ``type === "drive"``. */
  driveRef?: DriveReferenceTarget;
}

export type MentionCategory =
  | "file" | "symbol" | "folder" | "git" | "docs" | "web"
  | "terminal" | "agent" | "plugin" | "skill" | "pack" | "session" | "drive";

// Echo Native mention encoding — canonical ``echo-session:`` URI of the
// session id (base64url of ASCII-escaped JSON), mirrored from
// ``session_reference_uri.py`` so the backend's strict canonical re-encode
// check accepts what the UI inserts.
function ensureAsciiJson(value: string): string {
  const json = JSON.stringify(value);
  let out = "";
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i);
    // Keep JSON's short escapes for control chars; escape anything ≥ 0x7F
    // as \uXXXX (surrogate pairs stay paired, matching Python's
    // ``json.dumps(..., ensure_ascii=True)``).
    out += code < 0x7f ? json.charAt(i) : `\\u${code.toString(16).padStart(4, "0")}`;
  }
  return out;
}

export function encodeSessionReferenceUri(sessionId: string): string {
  const bytes = new TextEncoder().encode(ensureAsciiJson(sessionId));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const payload = btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `echo-session:${payload}`;
}

function escapeMentionLabel(label: string): string {
  return label.replace(/[\\\]]/g, (ch) => `\\${ch}`);
}

export function formatSessionReferenceMention(
  sessionId: string,
  label?: string,
): string {
  const safeLabel = escapeMentionLabel(label ?? sessionId);
  return `@[${safeLabel}](${encodeSessionReferenceUri(sessionId)})`;
}

function sessionCategory(copy: MentionCopy): MentionItem {
  return {
    type: "session",
    label: copy.session,
    value: "session:",
    description: copy.sessionHint,
    icon: "session",
  };
}

type SessionAutocomplete =
  | { mode: "none" }
  | { mode: "category-only" }
  | { mode: "candidates"; search: string };

/** Classify an @-query into the session lane: prefix → category row,
 * ``session:`` → live candidates from the backend seam. */
function sessionAutocompleteState(query: string): SessionAutocomplete {
  const q = query.trim().toLowerCase();
  if (q.startsWith("session:")) {
    return { mode: "candidates", search: q.slice("session:".length).trim() };
  }
  if (q.length <= "session".length && "session".startsWith(q) && q !== "") {
    return { mode: "category-only" };
  }
  return { mode: "none" };
}

const isSessionCandidate = objectOf({
  session_id: isString,
  label: optional(nullable(isString)),
});

async function fetchSessionCandidates(
  copy: MentionCopy,
  search: string,
  target: string | undefined,
  signal: AbortSignal,
): Promise<MentionItem[]> {
  try {
    const data = await apiGet("/api/subagents/sessions", {
      query: { query: search, limit: 20, ...(target ? { target } : {}) },
      signal,
    });
    if (!isRecord(data) || !isUnknownArray(data.candidates)) return [];
    return data.candidates
      .filter(isSessionCandidate)
      .filter((candidate) => candidate.session_id.trim())
      .map((candidate) => ({
        type: "session",
        label: candidate.label || candidate.session_id,
        value: candidate.session_id,
        description: `${copy.session} ${candidate.session_id}`,
        icon: "session",
      }));
  } catch (e) {
    swallow(e);
    return [];
  }
}

// Keep the protocol token stable when the visible label changes language.
const LOCAL_FILE_AGENT = "资料库";

function withLocalFileAgentMention(
  copy: MentionCopy,
  query: string,
  results: MentionItem[],
): MentionItem[] {
  const normalized = query.trim().toLowerCase();
  const shouldShow =
    normalized === "" ||
    copy.library.toLowerCase().includes(normalized) ||
    LOCAL_FILE_AGENT.includes(normalized) ||
    "私域资料库".includes(normalized) ||
    "本地资料官".includes(normalized) ||
    "local database".includes(normalized) ||
    "private storage".includes(normalized) ||
    "local file agent".includes(normalized) ||
    "nas".includes(normalized) ||
    "storage".includes(normalized) ||
    normalized === "agent:" ||
    normalized.startsWith("agent:资料库") ||
    normalized.startsWith("agent:私域") ||
    normalized.startsWith("agent:本地") ||
    normalized.startsWith("agent:local");
  if (!shouldShow) return results;
  if (results.some((item) => item.value === LOCAL_FILE_AGENT)) {
    return results;
  }
  return [
    {
      type: "agent",
      label: copy.library,
      value: LOCAL_FILE_AGENT,
      description: copy.libraryHint,
      icon: "database",
    },
    ...results,
  ];
}

/** A team member offered by the @ typeahead (group roster). */
export interface MentionMemberInput {
  kind?: "human" | "agent" | "role";
  name: string;
  display_name?: string | null;
  icon?: string | null;
  description?: string | null;
  avatar_url?: string | null;
  /** Optional stable token inserted after `@` (for example `agent:planner`). */
  mention_value?: string | null;
}

/** Resolve an agent avatar_url to an absolute, cache-busted src. */
function resolveMentionAvatar(url?: string | null): string | undefined {
  if (!url) return undefined;
  return url.startsWith("http") ? url : `${getBackendBaseURL()}${url}`;
}

/** Prepend matching group members so typing "@" in a team room summons the
 * roster inline — no hard button needed. */
function withMemberMentions(
  copy: MentionCopy,
  query: string,
  members: MentionMemberInput[],
  results: MentionItem[],
): MentionItem[] {
  if (!members.length) return results;
  const q = query.trim().toLowerCase();
  // WeChat-style: a team @ is for mentioning people, so drop the tool/skill
  // category noise (the "Bundled skills:" packs and bare category rows). Keep
  // people + 本地数据库 + any concrete file/symbol hits the user typed.
  const peopleFocused = results.filter((r) => r.type !== "pack");
  results = peopleFocused;
  const existing = new Set(results.map((r) => r.value));
  const matched: MentionItem[] = members
    .filter((m) => {
      const dn = (m.display_name ?? m.name).toLowerCase();
      return (
        q === "" ||
        q === "agent:" ||
        dn.includes(q) ||
        m.name.toLowerCase().includes(q) ||
        q.startsWith(`agent:${dn}`)
      );
    })
    .map((m) => {
      const label = m.display_name ?? m.name;
      const rawAvatar = m.avatar_url ?? null;
      return {
        type: "agent",
        label,
        value: m.mention_value?.trim() || label,
        description: m.description || copy.member,
        icon: m.icon?.trim() || (m.kind === "human" ? "user" : "bot"),
        avatarUrl: resolveMentionAvatar(
          rawAvatar ? withAgentAvatarVersion(rawAvatar) : null,
        ),
      };
    })
    .filter((m) => !existing.has(m.value));

  // WeChat/DingTalk style: "@所有人" first, to address the whole group.
  const showAll =
    q === "" ||
    copy.everyone.toLowerCase().includes(q) ||
    "所有人".includes(q) ||
    "全员".includes(q) ||
    "everyone".includes(q) ||
    "all".includes(q);
  const everyone: MentionItem[] =
    showAll && !existing.has("所有人")
      ? [
          {
            type: "agent",
            label: copy.everyone,
            value: "所有人",
            description: copy.notifyAll,
            icon: "users",
          },
        ]
      : [];
  return [...everyone, ...matched, ...results];
}

// ============================================================================
// API
// ============================================================================

const isMentionItem = objectOf({
  type: isString,
  label: isString,
  value: isString,
  description: isString,
  icon: isString,
  avatarUrl: optional(isString),
  driveRef: optional(objectOf({
    org_id: isString,
    drive_id: isString,
    space: isString,
    scope_id: isString,
    path: isString,
  })),
});

async function fetchMentionAutocomplete(
  query: string,
  workspace: string,
  signal?: AbortSignal,
  threadId?: string,
  actor?: string,
): Promise<MentionItem[]> {
  try {
    const data = await apiGet("/api/mentions/autocomplete", {
      query: {
        q: query,
        workspace,
        limit: 20,
        ...(threadId ? { thread_id: threadId } : {}),
        ...(actor ? { actor } : {}),
      },
      signal,
    });
    if (!isRecord(data) || !isUnknownArray(data.items)) return [];
    return data.items.filter(isMentionItem);
  } catch (e) {
    swallow(e);
    return [];
  }
}

// ============================================================================
// Hook: useMentionAutocomplete
// ============================================================================

interface UseMentionAutocompleteOptions {
  locale?: Locale;
  value: string;
  onChange: (value: string) => void;
  workDir?: string;
  threadId?: string;
  actor?: string;
  /** Group members offered first when typing "@" in a team room. */
  members?: MentionMemberInput[];
  /** Debounce delay in ms for API calls. Default 150. */
  debounceMs?: number;
}

export function useMentionAutocomplete({
  locale = "zh-CN",
  value,
  onChange,
  workDir,
  threadId,
  actor,
  members,
  debounceMs = 150,
}: UseMentionAutocompleteOptions) {
  // Stable handle to the latest roster so the fetch effect can read it
  // without re-running on every render (members is a fresh array each time).
  const membersRef = useRef<MentionMemberInput[]>(members ?? []);
  membersRef.current = members ?? [];
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [items, setItems] = useState<MentionItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");

  // Track the position of the @ trigger in the input value
  const triggerPosRef = useRef(-1);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedAtRef = useRef<{ value: string; atPos: number } | null>(null);

  // ---- IME/paste-robust trigger ----
  // The keydown handler only opens the popup when the browser reports
  // key === "@". Under a Chinese IME (where "@" is Shift+2 routed through
  // composition) that key never arrives, so typing "@" did nothing. As a
  // fallback, open from the *value*: if it ends with an "@mention" at a word
  // boundary, treat that "@" as the trigger.
  useEffect(() => {
    if (dismissedAtRef.current && dismissedAtRef.current.value !== value) {
      dismissedAtRef.current = null;
    }
    if (isOpen) return;
    const match = /(?:^|[\s\n\t])@([^\s@]*)$/.exec(value);
    if (!match) return;
    const atPos = value.length - (match[1] ?? "").length - 1;
    if (atPos < 0 || value[atPos] !== "@") return;
    if (
      dismissedAtRef.current?.value === value &&
      dismissedAtRef.current?.atPos === atPos
    ) {
      return;
    }
    triggerPosRef.current = atPos;
    setIsOpen(true);
  }, [value, isOpen]);

  // ---- Detect @ trigger and extract query ----
  useEffect(() => {
    if (!isOpen) return;

    const atPos = triggerPosRef.current;
    if (atPos < 0 || atPos >= value.length) {
      setIsOpen(false);
      setMentionQuery("");
      return;
    }

    // Check that the @ is still at the trigger position
    if (value[atPos] !== "@") {
      setIsOpen(false);
      setMentionQuery("");
      return;
    }

    // Extract query: everything after @ until whitespace or end
    // But for @web: queries, allow spaces (handle specially in the parser)
    const afterAt = value.slice(atPos + 1);

    // If the user typed a newline after @, close
    if (afterAt.includes("\n")) {
      setIsOpen(false);
      setMentionQuery("");
      return;
    }

    // For typed mention with colon (e.g., "@file:main"), pass the whole thing
    // For category-level (e.g., "@fi"), just pass the partial
    const colonIdx = afterAt.indexOf(":");
    if (colonIdx !== -1) {
      // Has a type prefix — allow the full typed text as the query
      const typeStr = afterAt.slice(0, colonIdx);
      const validTypes = [
        "file",
        "symbol",
        "folder",
        "git",
        "docs",
        "web",
        "terminal",
        "agent",
        "plugin",
        "skill",
        "pack",
        "session",
        "drive",
        "云盘",
      ];
      if (validTypes.includes(typeStr.toLowerCase())) {
        // For @web/@docs/@drive allow spaces in the query
        if (
          typeStr.toLowerCase() === "web" ||
          typeStr.toLowerCase() === "docs" ||
          typeStr.toLowerCase() === "drive" ||
          typeStr === "云盘"
        ) {
          setMentionQuery(afterAt);
        } else {
          // For other types, stop at first space after colon
          const afterColon = afterAt.slice(colonIdx + 1);
          const spaceIdx = afterColon.indexOf(" ");
          if (spaceIdx !== -1) {
            // User moved past the mention — close it
            setIsOpen(false);
            setMentionQuery("");
            return;
          }
          setMentionQuery(afterAt);
        }
      } else {
        // Not a valid type — treat as category filter
        const spaceIdx = afterAt.indexOf(" ");
        if (spaceIdx !== -1) {
          setIsOpen(false);
          setMentionQuery("");
          return;
        }
        setMentionQuery(afterAt);
      }
    } else {
      // No colon yet — partial category name like "fi"
      const spaceIdx = afterAt.indexOf(" ");
      if (spaceIdx !== -1) {
        setIsOpen(false);
        setMentionQuery("");
        return;
      }
      setMentionQuery(afterAt);
    }
  }, [value, isOpen]);

  // ---- Fetch autocomplete results (debounced) ----
  useEffect(() => {
    if (!isOpen) {
      setItems([]);
      return;
    }

    // Cancel previous request
    abortRef.current?.abort();
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    setIsLoading(true);

    debounceTimerRef.current = setTimeout(() => {
      const controller = new AbortController();
      abortRef.current = controller;

      const copy = MENTION_COPY[locale];
      Promise.all([
        fetchMentionAutocomplete(
          mentionQuery,
          workDir || ".",
          controller.signal,
          threadId,
          actor,
        ),
        (async () => {
          const state = sessionAutocompleteState(mentionQuery);
          if (state.mode === "candidates") {
            return fetchSessionCandidates(
              copy,
              state.search,
              threadId,
              controller.signal,
            );
          }
          return [];
        })(),
        (async () => {
          const dState = driveAutocompleteState(mentionQuery);
          if (dState.mode === "candidates") {
            return fetchDriveMentionCandidates(
              dState.search,
              controller.signal,
              15,
              locale,
            );
          }
          if (dState.mode === "inline") {
            return fetchDriveMentionCandidates(
              dState.search,
              controller.signal,
              5,
              locale,
            );
          }
          return [];
        })(),
      ])
        .then(([genericResults, sessionResults, driveResults]) => {
          if (controller.signal.aborted) return;
          const state = sessionAutocompleteState(mentionQuery);
          const dState = driveAutocompleteState(mentionQuery);
          const driveCategory = { ...DRIVE_CATEGORY_ITEM, label: copy.drive, description: copy.driveHint };
          let merged = genericResults;
          if (state.mode !== "none") {
            merged = [
              sessionCategory(copy),
              ...sessionResults,
              ...merged,
            ];
          }
          if (dState.mode === "candidates") {
            merged = [driveCategory, ...driveResults];
          } else if (dState.mode === "category-only") {
            merged = [driveCategory, ...merged];
          } else if (dState.mode === "inline" && driveResults.length > 0) {
            merged = [...driveResults, ...merged];
          }
          setItems(
            withMemberMentions(
              copy,
              mentionQuery,
              membersRef.current,
              withLocalFileAgentMention(copy, mentionQuery, merged),
            ),
          );
          setSelectedIndex(0);
          setIsLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            // Members still resolve locally even if the backend mention API
            // is unreachable.
            setItems(withMemberMentions(copy, mentionQuery, membersRef.current, []));
            setIsLoading(false);
          }
        });
    }, debounceMs);

    return () => {
      abortRef.current?.abort();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [isOpen, mentionQuery, workDir, threadId, actor, debounceMs, locale]);

  // ---- Reset selected index when items change ----
  useEffect(() => {
    setSelectedIndex(0);
  }, [items]);

  // ---- Select an item ----
  const selectItem = useCallback(
    (item: MentionItem) => {
      const atPos = triggerPosRef.current;
      if (atPos < 0) return;

      // Build the mention text to insert. Session candidates insert the
      // host-neutral canonical mention ``@[label](echo-session:...)`` so the
      // backend resolver's canonical lane picks them up.
      const mentionText =
        item.type === "session" && !item.value.endsWith(":")
          ? `${formatSessionReferenceMention(item.value, item.label)} `
          : item.type === "drive" && item.driveRef
            ? `${formatDriveReferenceMention(item.driveRef, item.label)} `
            : `@${item.value.replace(/^@/, "")} `;

      // Replace from @ to current cursor position
      const before = value.slice(0, atPos);
      // Find the end of the current mention text
      const afterAt = value.slice(atPos + 1);
      let endOffset = afterAt.length;

      // Find where the mention query ends
      const colonIdx = afterAt.indexOf(":");
      if (colonIdx !== -1) {
        const typeStr = afterAt.slice(0, colonIdx).toLowerCase();
        if (
          typeStr === "web" ||
          typeStr === "docs" ||
          typeStr === "drive" ||
          typeStr === "云盘"
        ) {
          // For web/docs, consume to end of line or next @ mention
          const lineEnd = afterAt.indexOf("\n");
          endOffset = lineEnd !== -1 ? lineEnd : afterAt.length;
        } else {
          const afterColon = afterAt.slice(colonIdx + 1);
          const spaceIdx = afterColon.indexOf(" ");
          endOffset =
            spaceIdx !== -1 ? colonIdx + 1 + spaceIdx : afterAt.length;
        }
      } else {
        const spaceIdx = afterAt.indexOf(" ");
        endOffset = spaceIdx !== -1 ? spaceIdx : afterAt.length;
      }

      const after = value.slice(atPos + 1 + endOffset);
      onChange(before + mentionText + after);

      setIsOpen(false);
      setMentionQuery("");
      triggerPosRef.current = -1;
    },
    [value, onChange],
  );

  // ---- Keyboard handler ----
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      // Detect @ trigger to open the autocomplete
      if (!isOpen) {
        if (e.key === "@" && !e.ctrlKey && !e.metaKey) {
          const pos = e.currentTarget.selectionStart;
          const charBefore = pos > 0 ? value[pos - 1] : undefined;
          // Only trigger if @ is at start or after whitespace
          if (
            charBefore === undefined ||
            charBefore === " " ||
            charBefore === "\n" ||
            charBefore === "\t" ||
            pos === 0
          ) {
            triggerPosRef.current = pos;
            setIsOpen(true);
            setMentionQuery("");
            setItems([]);
          }
        }
        return;
      }

      // Handle navigation within open dropdown
      if (items.length === 0 && !isLoading) {
        // Nothing to navigate — let default behavior through
        if (e.key === "Escape") {
          e.preventDefault();
          dismissedAtRef.current = {
            value,
            atPos: triggerPosRef.current,
          };
          setIsOpen(false);
          return;
        }
        return;
      }

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setSelectedIndex((i) =>
            items.length > 0 ? (i + 1) % items.length : 0,
          );
          break;

        case "ArrowUp":
          e.preventDefault();
          setSelectedIndex((i) =>
            items.length > 0 ? (i - 1 + items.length) % items.length : 0,
          );
          break;

        case "Enter":
          if (items.length > 0 && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            const item = items[selectedIndex];
            if (item) {
              // If item is a category (value ends with ":"), append it to the query
              if (item.value.endsWith(":")) {
                // Replace current text after @ with the category prefix
                const atPos = triggerPosRef.current;
                if (atPos >= 0) {
                  const before = value.slice(0, atPos + 1);
                  // Find end of current query
                  const afterAt = value.slice(atPos + 1);
                  const spaceIdx = afterAt.indexOf(" ");
                  const after = spaceIdx !== -1 ? afterAt.slice(spaceIdx) : "";
                  onChange(before + item.value + after);
                  // Don't close — let the user continue typing
                  setMentionQuery(item.value);
                }
              } else {
                selectItem(item);
              }
            }
          }
          break;

        case "Tab":
          if (items.length > 0) {
            e.preventDefault();
            const item = items[selectedIndex];
            if (item) {
              if (item.value.endsWith(":")) {
                const atPos = triggerPosRef.current;
                if (atPos >= 0) {
                  const before = value.slice(0, atPos + 1);
                  const afterAt = value.slice(atPos + 1);
                  const spaceIdx = afterAt.indexOf(" ");
                  const after = spaceIdx !== -1 ? afterAt.slice(spaceIdx) : "";
                  onChange(before + item.value + after);
                  setMentionQuery(item.value);
                }
              } else {
                selectItem(item);
              }
            }
          }
          break;

        case "Escape":
          e.preventDefault();
          dismissedAtRef.current = {
            value,
            atPos: triggerPosRef.current,
          };
          setIsOpen(false);
          setMentionQuery("");
          break;

        case "Backspace": {
          // If we've deleted back to before the @, close
          const pos = e.currentTarget.selectionStart;
          if (pos !== null && pos <= triggerPosRef.current) {
            setIsOpen(false);
            setMentionQuery("");
          }
          break;
        }
      }
    },
    [isOpen, items, selectedIndex, isLoading, value, onChange, selectItem],
  );

  return {
    isOpen,
    items,
    selectedIndex,
    isLoading,
    mentionQuery,
    handleKeyDown,
    selectItem,
    close: useCallback(() => {
      setIsOpen(false);
      setMentionQuery("");
    }, []),
  };
}

// ============================================================================
// Backward-compatible exports (re-export as the old file-mention interface)
// ============================================================================

/**
 * Legacy interface — the old `useFileMention` hook is now powered by
 * the full mention autocomplete. This wrapper maintains backward
 * compatibility with existing consumers.
 */
export function useFileMention({
  value,
  onChange,
  workDir,
}: {
  value: string;
  onChange: (value: string) => void;
  workDir?: string;
}) {
  const { isOpen, items, selectedIndex, isLoading, handleKeyDown } =
    useMentionAutocomplete({ value, onChange, workDir });

  // Map items to the old FileEntry shape for the popup
  const filteredFiles = useMemo(
    () =>
      items.map((item) => ({
        name: item.label,
        path: item.description || item.value,
        type: item.type === "folder" ? "dir" : "file",
      })),
    [items],
  );

  return {
    isOpen,
    filteredFiles,
    selectedIndex,
    isLoading,
    handleKeyDown,
  };
}
