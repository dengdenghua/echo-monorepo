import type { ChatStatus } from "ai";
import {
  memo,
  useCallback,
  useMemo,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { getBackendBaseURL } from "@/core/config";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { useI18n } from "@/core/i18n/hooks";
import { isolatedExecutionCopy } from "@/core/i18n/locales/isolated-execution";
import { memberAvatarsCopy } from "@/core/i18n/locales/member-avatars";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import type { Agent } from "@/core/agents/types";
import {
  normalizePermissionMode,
  type PermissionMode,
} from "@/core/permissions";
import type {
  ResearchMaterial,
  ResearchRole,
  ResearchSourceKind,
} from "@/core/research/api";
import type { ReasoningEffort } from "@/core/threads";
import type { ThreadConnectionPhase } from "@/core/realtime";
import type { UploadedFileInfo } from "@/core/uploads";
import type { ReasoningMode } from "./reasoning-mode";
import {
  ModeSelector,
  type AgentModeName,
  type DetectResponse,
} from "./mode-selector";
import type { WorkLocationBinding } from "./work-location-picker";
import { WorkDirSelector } from "./workdir-selector";

import { ChatComposer } from "./chat-input-box/ChatComposer";
import { FirstModelHint } from "./chat-input-box/first-model-hint";
import { ModeIntentSuggestion } from "./chat-input-box/mode-intent-suggestion";
import {
  ContextWindowBar,
  type ContextWindowSegment,
} from "./chat-input-box/ContextWindowBar";
import type { GroupTaskStrategy } from "./group-task-strategy";
import type { MentionMemberInput } from "./mention-autocomplete";
import type { AutomationTarget } from "@/core/computer/api";
import { UsersIcon } from "lucide-react";
import { toast } from "sonner";
import { eventBus } from "@/core/events/event-bus";
import { useLocation } from "react-router-dom";
import { emitAgentWorkbenchFocus } from "@/components/workspace/agent-workbench-events";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { SandboxMergeBanner } from "./realtime/sandbox-merge-banner";

/**
 * Simplified chat composer for the /workspace/realtime route. Same visual
 * language as the unified task composer: flat card, AccessPill on left,
 * ModelPicker + send on right.
 */

export interface ChatInputBoxProps {
  /** Stable text-draft identity before a new conversation is sent. */
  draftStorageKey?: string;
  status?: ChatStatus;
  disabled?: boolean;
  /** Thread mutations are safe only after the socket has reopened and the
   * server-owned history has been reconciled. Draft editing remains available
   * while this is false. */
  readyForMutations?: boolean;
  connectionPhase?: ThreadConnectionPhase;
  onRetryConnection?: () => void | Promise<void>;
  model?: string;
  modelName?: string;
  mode?: ReasoningMode;
  threadId?: string;
  /** Members shown first in the @ picker for a project/group conversation. */
  mentionMembers?: MentionMemberInput[];
  /** Optional per-turn response strategy rendered inside the composer footer. */
  responseModeControl?: ReactNode;
  /** Optional compact content appended to the workspace/mode status row. */
  statusTrailing?: ReactNode;
  /** Where the conversation runs; rendered first in the status row. */
  /** Where turns run; merged into the folder control (icon = location). */
  workLocation?: WorkLocationBinding;
  /** Stable browser tab / desktop window bound to this conversation. */
  automationTarget?: AutomationTarget | null;
  onAutomationTargetChange?: (target: AutomationTarget | null) => void;
  /** Group conversations also expose the workspace/mode strip. Their selected
   * mode is projected into this per-turn group task strategy. */
  isGroupConversation?: boolean;
  groupTaskStrategy?: GroupTaskStrategy;
  onGroupTaskStrategyChange?: (strategy: GroupTaskStrategy) => void;
  /** Project planning is a durable group capability, not a per-turn task
   * strategy. This independent action creates it or opens its workbench. */
  projectCapabilityEnabled?: boolean;
  onProjectCapabilityAction?: () => void;
  /** Opens a workspace side panel for local slash commands such as /record. */
  onSwitchPanel?: (panel: string) => void;
  workDir?: string;
  displayAgent?: Pick<
    Agent,
    "name" | "display_name" | "avatar_url" | "icon"
  > | null;
  /** Show the workdir selector pill in the footer. Default false (chat
   * doesn't need a folder); pass true for code-flavored conversations
   * that read/edit local files. */
  showWorkDirSelector?: boolean;
  /** Explicitly hide the workdir selector even when a bound workDir exists (e.g. Echo Assistant). */
  hideWorkDirSelector?: boolean;
  /** Show the shared General / Design mode selector independently from the
   * workdir picker. Embedded Design Canvas chats need the mode control while
   * intentionally hiding local-folder controls. */
  showModeSelector?: boolean;
  onWorkDirChange?: (dir: string) => void;
  lockWorkDirToThread?: boolean;
  onOpenWorkDirInNewTask?: (dir: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  defaultValue?: string;
  /** 当前上下文 token 数量 */
  contextTokens?: number;
  /** 最大上下文限制 */
  maxContextTokens?: number;
  /** 上下文压缩是否正在执行 */
  isCompressingContext?: boolean;
  /** 压缩回调 */
  onCompressContext?: () => void | Promise<void>;
  /** Optional source categories shown in the Claude-style context popover. */
  contextSegments?: ContextWindowSegment[];
  allowAgentModes?: boolean;
  showInspirationToggle?: boolean;
  permissionMode?: PermissionMode;
  codeModeUnlocked?: boolean;
  projectAgentMode?: AgentModeName;
  projectDetection?: DetectResponse | null;
  reasoningEffort?: ReasoningEffort;
  /** Use the shared server-owned model profile control. This is intentionally
   * independent of the selected role: roles change persona/capabilities, not
   * the user's Echo vs ChatGPT/Codex model source. */
  modelProfileControl?: boolean;
  /** Expected execution kernel for this task. Model source remains independently
   * selectable: Echo uses per-thread model_name, Codex uses its scoped
   * server profile. */
  executionEngine?: "echo" | "codex" | "opencode" | "codebuddy" | "antigravity" | "dsh" | "acp";
  /** A unified model pick binds both model and execution engine. */
  onExecutionEngineChange?: (
    engine: "echo" | "codex" | "opencode" | "codebuddy" | "antigravity" | "dsh" | "acp",
  ) => void;
  /** That engine can answer now; null while checking. Hides the first-run line. */
  executionEngineReady?: boolean | null;
  executionEngineControl?: ReactNode;
  workspaceControl?: ReactNode;
  contextActions?: ReactNode;
  onPermissionModeChange?: (mode: PermissionMode) => void;
  onProjectAgentModeChange?: (mode: AgentModeName) => void;
  /** User-only companion to onProjectAgentModeChange. It fires after the
   * selection is saved and excludes hydration/auto-detection updates. */
  onProjectAgentModeUserChange?: (mode: AgentModeName) => void;
  /** Notify when the user manually overrides the project work mode (or when
   * the override is cleared). Intent-based auto-switching respects this. */
  onManualOverrideChange?: (isManual: boolean) => void;
  /** A pending intent-based mode suggestion to render above the composer. */
  modeIntentSuggestion?: { mode: AgentModeName; label: string } | null;
  onAcceptModeIntent?: (mode: AgentModeName) => void;
  onDismissModeIntent?: (mode: AgentModeName) => void;
  /** Project (milestone) mode toggle — surfaced as a deletable 🚩 chip. The turn
   * can route this through the Project OS / cowork group when on. */
  onProjectModeChange?: (active: boolean) => void;
  onProjectDetectionChange?: (detection: DetectResponse | null) => void;
  onReasoningEffortChange?: (effort: ReasoningEffort) => void;
  onModelChange?: (modelName: string) => void;
  /** Add a quiet, non-message timeline marker after a confirmed model switch. */
  onModelSwitchNotice?: (modelName: string) => void;
  onModeChange?: (mode: ReasoningMode, draft?: string) => void;
  onDeepResearch?: (
    topic: string,
    options?: DeepResearchComposerOptions,
  ) => void | boolean | Promise<void | boolean>;
  onSubmit?: (message: {
    text: string;
    clientMessageId?: string;
    images?: File[];
    files?: File[];
    /** Server-side info for attachments already uploaded on attach. */
    uploaded?: UploadedFileInfo[];
  }) => void | boolean;
  /** Observe draft edits/restoration without owning or clearing the draft. */
  onDraftChange?: (text: string) => void;
  onStop?: () => void | Promise<void>;
  /** Continue an interrupted/failed task without replacing the user's draft. */
  onResume?: () => void;
  /** Prevent repeated stop requests while the server acknowledges one. */
  isStopping?: boolean;
  /** True while attachments are being uploaded to the backend. Surfaces
   * a progress hint on the composer so the user knows the send is not
   * finished yet. */
  isUploading?: boolean;
  className?: string;
}

export interface DeepResearchComposerOptions {
  urls: string[];
  materials: Partial<ResearchMaterial>[];
  sourceKinds: ResearchSourceKind[];
  roles?: ResearchRole[];
  maxSubagents?: number;
  maxSearches: number;
}

export interface GroupMemberAvatarStackProps {
  members: MentionMemberInput[];
  className?: string;
}

/** 28px hit area around a 20px avatar; the negative margins keep the visual
 * layout (avatar size, row height and spacing) unchanged. */
const MEMBER_AVATAR_HIT_AREA =
  "group/avatar relative -my-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full hover:z-10 focus:outline-none focus-visible:z-10";
const MEMBER_AVATAR_FACE =
  "inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border border-background bg-muted font-semibold text-muted-foreground transition-transform group-hover/avatar:scale-125 group-focus-visible/avatar:ring-1 group-focus-visible/avatar:ring-primary";

/** Keyboard path to @-mention a member (mouse users can also right-click). */
function isMentionShortcut(event: ReactKeyboardEvent): boolean {
  return event.key === "Enter" && event.shiftKey;
}

export function GroupMemberAvatarStack({
  members,
  className,
}: GroupMemberAvatarStackProps) {
  const { locale } = useI18n();
  if (!members || members.length === 0) return null;
  const copy = memberAvatarsCopy(locale);

  const shouldCompress = members.length > 10;
  const maxVisible = 10;
  const visibleMembers = shouldCompress
    ? members.slice(0, maxVisible)
    : members;
  const overflowMembers = shouldCompress ? members.slice(maxVisible) : [];
  const overflowCount = overflowMembers.length;

  const overflowTitle =
    overflowCount > 0
      ? copy.overflowTitle(
          overflowCount,
          overflowMembers
            .map((m) => m.display_name?.trim() || m.name)
            .join(copy.nameSeparator),
        )
      : undefined;

  const mentionWithNotice = (mentionText: string, name: string) => {
    eventBus.emit("composer:insert-mention", { text: mentionText });
    toast.success(copy.mentionInserted(name));
  };

  return (
    <div
      data-testid="group-member-avatar-stack"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-muted/30 px-2 py-0.5 text-xs text-muted-foreground",
        className,
      )}
      title={copy.stackTitle}
    >
      <UsersIcon
        className="size-3 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <div
        className={cn(
          "-mx-1 flex items-center",
          // Pitch matches the old 20px avatars: gap-1 → 24px, -space-x-1 → 16px.
          shouldCompress ? "-space-x-3" : "-space-x-1",
        )}
      >
        {visibleMembers.map((member, idx) => {
          const name = member.display_name?.trim() || member.name;
          const initial = name.charAt(0).toUpperCase() || "M";
          const rawAvatar = member.avatar_url;
          const avatarUrl = rawAvatar
            ? rawAvatar.startsWith("http://") ||
              rawAvatar.startsWith("https://")
              ? withAgentAvatarVersion(rawAvatar)
              : withAgentAvatarVersion(`${getBackendBaseURL()}${rawAvatar}`)
            : null;
          const mentionText = `@${member.mention_value?.trim() || member.display_name?.trim() || member.name}`;

          return (
            <button
              key={`${member.name}-${idx}`}
              type="button"
              className={MEMBER_AVATAR_HIT_AREA}
              title={
                member.kind === "human"
                  ? copy.mentionMember(name)
                  : copy.agentTitle(name)
              }
              aria-label={
                member.kind === "human"
                  ? copy.mentionMember(name)
                  : copy.agentAria(name)
              }
              aria-keyshortcuts={
                member.kind === "human" ? undefined : "Shift+Enter"
              }
              onKeyDown={(e) => {
                if (!isMentionShortcut(e)) return;
                // Enter would otherwise click (open the process view).
                e.preventDefault();
                mentionWithNotice(mentionText, name);
              }}
              onClick={(e) => {
                e.preventDefault();
                if (member.kind === "human") {
                  eventBus.emit("composer:insert-mention", {
                    text: mentionText,
                  });
                  return;
                }
                emitAgentWorkbenchFocus({
                  agentId: member.name,
                  agent: {
                    id: member.name,
                    name,
                    role: member.name,
                    avatar: avatarUrl || undefined,
                    status: "waiting",
                    task: "",
                  },
                  tab: "agent",
                  view: "screen",
                });
                toast.info(copy.openingProcess(name));
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                mentionWithNotice(mentionText, name);
              }}
            >
              <span
                className={cn(
                  MEMBER_AVATAR_FACE,
                  "text-xs group-hover/avatar:border-primary/60",
                )}
              >
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={name}
                    className="size-full object-cover"
                  />
                ) : (
                  <span>{initial}</span>
                )}
              </span>
            </button>
          );
        })}
        {overflowCount > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={MEMBER_AVATAR_HIT_AREA}
                title={overflowTitle}
                aria-label={copy.overflowAria(overflowCount)}
              >
                <span className={cn(MEMBER_AVATAR_FACE, "text-micro")}>
                  +{overflowCount}
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52 p-1 text-xs">
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {copy.overflowHeading}
              </div>
              {overflowMembers.map((member, idx) => {
                const name = member.display_name?.trim() || member.name;
                const rawAvatar = member.avatar_url;
                const avatarUrl = rawAvatar
                  ? rawAvatar.startsWith("http://") ||
                    rawAvatar.startsWith("https://")
                    ? withAgentAvatarVersion(rawAvatar)
                    : withAgentAvatarVersion(
                        `${getBackendBaseURL()}${rawAvatar}`,
                      )
                  : null;
                const mentionText = `@${member.mention_value?.trim() || member.display_name?.trim() || member.name}`;
                return (
                  <DropdownMenuItem
                    key={`${member.name}-${idx}`}
                    className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5"
                    aria-keyshortcuts={
                      member.kind === "human" ? undefined : "Shift+Enter"
                    }
                    onKeyDown={(e) => {
                      if (!isMentionShortcut(e)) return;
                      // Handled here, so the menu item does not also select.
                      e.preventDefault();
                      mentionWithNotice(mentionText, name);
                    }}
                    onClick={() => {
                      if (member.kind === "human") {
                        eventBus.emit("composer:insert-mention", {
                          text: mentionText,
                        });
                        return;
                      }
                      emitAgentWorkbenchFocus({
                        agentId: member.name,
                        agent: {
                          id: member.name,
                          name,
                          role: member.name,
                          avatar: avatarUrl || undefined,
                          status: "waiting",
                          task: "",
                        },
                        tab: "agent",
                        view: "screen",
                      });
                      toast.info(copy.openingProcess(name));
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      mentionWithNotice(mentionText, name);
                    }}
                  >
                    <span className="truncate font-medium">{name}</span>
                    <span className="text-xs text-muted-foreground">
                      {member.kind === "human"
                        ? copy.overflowMentionAction
                        : copy.overflowViewProcess}
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

function ChatInputBoxImpl(props: ChatInputBoxProps) {
  const {
    showWorkDirSelector = false,
    hideWorkDirSelector = false,
    displayAgent,
    workDir,
    threadId,
    onWorkDirChange,
    lockWorkDirToThread = false,
    onOpenWorkDirInNewTask,
    permissionMode,
    mode = "react",
    projectAgentMode = "develop",
    codeModeUnlocked = false,
    onProjectAgentModeChange,
    onProjectAgentModeUserChange,
    onProjectDetectionChange,
    onManualOverrideChange,
    modeIntentSuggestion,
    onAcceptModeIntent,
    onDismissModeIntent,
    isGroupConversation = false,
    groupTaskStrategy = "auto",
    onGroupTaskStrategyChange,
    statusTrailing,
    workLocation,
    workspaceControl,
    contextActions,
  } = props;

  const { t, locale } = useI18n();
  const location = useLocation();
  const searchParams = useMemo(
    () => new URLSearchParams(location.search),
    [location.search],
  );
  const isSandbox = searchParams.get("sandbox") === "true";
  const parentThreadId = searchParams.get("parent_thread_id") || undefined;
  const agentParam = searchParams.get("agent") || undefined;

  const resolvedPermissionMode = normalizePermissionMode(permissionMode);
  const hasWorkDir = Boolean(workDir?.trim());
  const isProjectMode = mode === "code" && !!workDir?.trim();
  const permissionLabel =
    resolvedPermissionMode === "autoSandbox"
      ? isolatedExecutionCopy(locale).label
      : resolvedPermissionMode === "bypassPermissions"
        ? t.chatInputBox.permissionFullAccess
        : resolvedPermissionMode === "acceptEdits"
          ? t.chatInputBox.permissionAcceptEdits
          : t.chatInputBox.permissionConfirm;
  const displayAgentAvatar = useMemo(() => {
    const url = displayAgent?.avatar_url;
    if (!url) return null;
    if (url.startsWith("http://") || url.startsWith("https://")) {
      return withAgentAvatarVersion(url);
    }
    return withAgentAvatarVersion(`${getBackendBaseURL()}${url}`);
  }, [displayAgent?.avatar_url]);
  const displayAgentLabel =
    displayAgent?.display_name?.trim() || displayAgent?.name?.trim() || "Agent";
  const displayAgentInitial =
    displayAgentLabel.trim().charAt(0).toUpperCase() || "A";
  const displayAgentIcon = displayAgent?.icon?.trim() || "";
  // Surface the workspace-directory picker even in a fresh personal-space
  // conversation (no workDir yet). Previously this was gated on
  // ``isProjectMode || hasWorkDir`` — a chicken-and-egg: you needed a bound
  // directory before the picker appeared, so there was no inline way to choose
  // one. When the parent opts into the picker (``showWorkDirSelector``), show it
  // so picking a folder is the entry point into a project/code workflow.
  const showWorkDirSegment =
    !hideWorkDirSelector &&
    (Boolean(workspaceControl) ||
      isProjectMode ||
      hasWorkDir ||
      showWorkDirSelector ||
      Boolean(workLocation));
  // Personal and project workspaces share the same two work modes. A folder
  // changes scope only; it must not replace the mode selector with another
  // vocabulary or another backend contract.
  const showModeSegment = props.showModeSelector ?? showWorkDirSelector;
  // Read-only is no longer a standalone chip — it folds into a 🔒 lock badge on
  // the mode chip (passed to ModeSelector as readOnlyHint). "项目写入" is the
  // expected default and needs no indicator; only read-only is surfaced.
  const projectReadOnlyHint = `${t.chatInputBox.projectStatusTitle}: ${t.chatInputBox.projectStatusDescLocked}`;
  const visibleProjectMode =
    isGroupConversation && groupTaskStrategy === "uxui"
      ? "uxui"
      : projectAgentMode;
  const groupProjectModeLabels = isGroupConversation
    ? {
        develop: t.modes.develop,
        uxui: t.modes.uxui,
      }
    : undefined;
  const changeProjectMode = useCallback(
    (next: AgentModeName) => {
      if (isGroupConversation && onGroupTaskStrategyChange) {
        onGroupTaskStrategyChange(next);
        return;
      }
      onProjectAgentModeChange?.(next);
    },
    [isGroupConversation, onGroupTaskStrategyChange, onProjectAgentModeChange],
  );
  // Member roster and process inspection live in the header roster trigger,
  // keeping the composer status strip uncluttered.
  const showGroupMembers = false;
  const showAgentSegment = false;
  const showContextWindow =
    (props.maxContextTokens ?? 0) > 0 &&
    ((props.contextTokens ?? 0) > 0 ||
      Boolean(props.isCompressingContext) ||
      Boolean(props.contextSegments?.length));
  const statusSegmentCount =
    (showGroupMembers ? 1 : 0) +
    (showAgentSegment ? 1 : 0) +
    (showWorkDirSegment ? 1 : 0) +
    (showModeSegment ? 1 : 0) +
    (statusTrailing ? 1 : 0);
  const uxCopy = workbenchUxCopy(locale);
  // Keep the under-composer strip whenever the context ring is present or the
  // shortcut hint can align cleanly beside the config capsule.
  const showShortcutHint =
    !showContextWindow && props.status !== "streaming" && !contextActions;
  const showStatusStrip =
    statusSegmentCount > 0 || showContextWindow || showShortcutHint;

  const contextStrip = showStatusStrip ? (
    <div
      data-testid="chat-status-strip"
      data-composer-context-strip={statusTrailing ? undefined : "true"}
      className="mt-1 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-micro text-muted-foreground opacity-75 transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100"
    >
      {statusSegmentCount > 0 ? (
        <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 px-0.5 py-0.5 text-muted-foreground/85">
          {showAgentSegment ? (
            <>
              <div
                className="inline-flex min-w-0 max-w-[124px] items-center gap-1.5 rounded-full px-2 py-1"
                title={displayAgentLabel}
              >
                <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {displayAgentAvatar ? (
                    <img
                      src={displayAgentAvatar}
                      alt={displayAgentLabel}
                      className="size-full object-cover"
                    />
                  ) : displayAgentIcon ? (
                    displayAgentIcon
                  ) : (
                    displayAgentInitial
                  )}
                </span>
                <span className="truncate">{displayAgentLabel}</span>
              </div>
              {(showWorkDirSegment || showModeSegment || showGroupMembers) && (
                <span
                  className="h-3 w-px shrink-0 bg-border/35"
                  aria-hidden="true"
                />
              )}
            </>
          ) : null}
          {showWorkDirSegment ? (
            <>
              <div className="composer-workspace-control">
                {workspaceControl ?? (
                  <WorkDirSelector
                    threadId={threadId}
                    designSpace={visibleProjectMode === "uxui"}
                    workDir={workDir ?? ""}
                    onWorkDirChange={onWorkDirChange}
                    lockToCurrentThread={lockWorkDirToThread}
                    onOpenWorkDirInNewTask={onOpenWorkDirInNewTask}
                    variant="muted"
                    chromeless
                    location={workLocation}
                  />
                )}
              </div>
            </>
          ) : null}
          {showModeSegment ? (
            <>
              {showWorkDirSegment ? (
                <span
                  className="h-3 w-px shrink-0 bg-border/35"
                  aria-hidden="true"
                />
              ) : null}
              <ModeSelector
                workDir={workDir ?? ""}
                sessionId={threadId ?? "new"}
                mode={visibleProjectMode}
                labelOverrides={groupProjectModeLabels}
                codeModeUnlocked={codeModeUnlocked}
                readOnlyHint={projectReadOnlyHint}
                chromeless
                permissionLabel={permissionLabel}
                onModeChange={changeProjectMode}
                onUserModeChange={onProjectAgentModeUserChange}
                onDetectionChange={onProjectDetectionChange}
                onManualOverrideChange={onManualOverrideChange}
              />
            </>
          ) : null}
          {showGroupMembers ? (
            <>
              {(showAgentSegment || showWorkDirSegment || showModeSegment) && (
                <span
                  className="h-3 w-px shrink-0 bg-border/35"
                  aria-hidden="true"
                />
              )}
              <GroupMemberAvatarStack members={props.mentionMembers!} />
            </>
          ) : null}
          {statusTrailing ? (
            <>
              {(showAgentSegment ||
                showWorkDirSegment ||
                showModeSegment ||
                showGroupMembers) && (
                <span
                  className="h-3 w-px shrink-0 bg-border/35"
                  aria-hidden="true"
                />
              )}
              {statusTrailing}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="ml-auto flex items-center gap-1.5">
        {contextActions}
        {showContextWindow ? (
          <ContextWindowBar
            contextTokens={props.contextTokens}
            maxContextTokens={props.maxContextTokens}
            isCompressingContext={props.isCompressingContext}
            onCompressContext={props.onCompressContext}
            segments={props.contextSegments}
          />
        ) : showShortcutHint ? (
          <span
            data-testid="composer-shortcut-hint"
            className="inline pr-1 text-xs text-muted-foreground/80"
          >
            {uxCopy.sendShortcutHint}
          </span>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <>
      {isSandbox && (
        <div className="mb-2 overflow-hidden rounded-lg border border-border shadow-xs">
          <SandboxMergeBanner
            parentThreadId={parentThreadId}
            agentName={agentParam}
          />
        </div>
      )}
      {modeIntentSuggestion ? (
        <ModeIntentSuggestion
          mode={modeIntentSuggestion.mode}
          modeLabel={modeIntentSuggestion.label}
          onAccept={onAcceptModeIntent}
          onDismiss={onDismissModeIntent}
        />
      ) : null}
      <FirstModelHint
        executionEngine={props.executionEngine}
        engineReady={props.executionEngineReady}
        onSwitchToEcho={
          props.onExecutionEngineChange
            ? () => props.onExecutionEngineChange?.("echo")
            : undefined
        }
      />
      {/* Browser translators can replace text nodes while React switches the
          composer between running and idle. Its controls use the app locale. */}
      <div className="group/composer notranslate" translate="no">
        <ChatComposer {...props} />
        {contextStrip}
      </div>
    </>
  );
}

export const ChatInputBox = memo(ChatInputBoxImpl);
