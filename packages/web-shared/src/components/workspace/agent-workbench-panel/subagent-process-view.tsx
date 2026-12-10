import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  ArrowDownIcon,
  ChevronRightIcon,
  SquareArrowOutUpRightIcon,
  SquareIcon,
  MessageCircleIcon,
} from "lucide-react";
import { toast } from "sonner";
import { eventBus } from "@/core/events/event-bus";
import { canonicalAgentId } from "@/core/agents/aliases";
import { useAgents } from "@/core/agents/hooks";
import { useI18n } from "@/core/i18n/hooks";
import { coordinationRequest } from "@/core/cowork/coordination";
import { cancelTask } from "@/core/parallel-agents/api";
import { dispatchSubagent } from "@/core/subagents/api";
import { subagentViewCopy } from "@/core/i18n/locales/subagent-view";
import type { AgentTile } from "../agent-workbench-utils";
import type { WorkBlock } from "../work-blocks";
import { ThreadMetaContext } from "../messages/context";
import { MessageGroup } from "../messages/message-group";
import { MessageListItem } from "../messages/message-list-item";
import { MemberProcessHeader } from "./member-process-header";
import { subagentMessages } from "./subagent-process-messages";
import {
  useMemberReadingPosition,
  saveMemberReadingPosition,
  type MemberReadingPositions,
} from "./use-member-reading-position";

type ProcessViewProps = {
  agent: AgentTile;
  blocks: WorkBlock[];
  currentBlockId?: string | null;
  onOpenMain: () => void;
  onSelectBlock?: (blockId: string) => void;
  summaryOnly?: boolean;
  threadId?: string;
  isGroupConversation?: boolean;
  readingPositions?: MemberReadingPositions;
};

export function SubagentProcessView(props: ProcessViewProps) {
  const meta = useContext(ThreadMetaContext);
  const localPositions = useRef<MemberReadingPositions>(new Map());
  const resolvedThreadId = props.threadId ?? meta?.threadId ?? "";
  const contentKey = `${resolvedThreadId}:${canonicalAgentId(props.agent.id)}`;
  const scope = JSON.stringify([
    props.threadId ?? meta?.threadId,
    props.agent.id,
    props.agent.startedAt,
  ]);
  return (
    <MemberProcessContent
      key={contentKey}
      {...props}
      scope={scope}
      positions={props.readingPositions ?? localPositions.current}
    />
  );
}

const VIRTUAL_FOLLOWUP_BUILTIN_ROLES = new Set([
  "researcher",
  "explorer",
  "reviewer",
  "critic",
  "coder",
  "implementer",
  "writer",
  "planner",
  "architect",
  "debugger",
  "designer",
  "tester",
  "analyst",
  "synthesizer",
  "security",
  "security-review",
  "general",
  "general-purpose",
]);

function MemberProcessContent({
  agent,
  blocks,
  onOpenMain,
  summaryOnly = false,
  threadId,
  isGroupConversation = true,
  scope,
  positions,
}: ProcessViewProps & { scope: string; positions: MemberReadingPositions }) {
  const meta = useContext(ThreadMetaContext);
  const resolvedThreadId = threadId ?? meta?.threadId;
  const { t, locale } = useI18n();
  const copy = subagentViewCopy(locale);
  const { search } = useLocation();
  const navigate = useNavigate();
  const { agents: profiles } = useAgents();
  // Runtime ids and codenames identify a task instance, never its persona.
  // A role can also be temporary; only registered profiles can be chatted with
  // in a standalone private conversation, while virtual roles support inline follow-up.
  const profileReference = agent.profileId?.trim();
  const privateProfileId = profileReference
    ? profiles.find(
        (profile) => profile.name === canonicalAgentId(profileReference),
      )?.name
    : undefined;
  const normalizedRole = agent.role?.trim().toLowerCase() ?? "";
  const virtualFollowupTarget = !privateProfileId
    ? agent.sessionId || VIRTUAL_FOLLOWUP_BUILTIN_ROLES.has(normalizedRole)
      ? (agent.role?.trim() || agent.id).trim()
      : undefined
    : undefined;
  const inlineFollowupTarget = privateProfileId ?? virtualFollowupTarget;
  const [followupText, setFollowupText] = useState("");
  const [steerSending, setSteerSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [inlineSessionId, setInlineSessionId] = useState<string | null>(null);
  const [inlineSending, setInlineSending] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineFollowups, setInlineFollowups] = useState<
    Array<{ prompt: string; output: string; error?: string }>
  >([]);
  const canSteerInPlace = Boolean(
    resolvedThreadId &&
      agent.coordinationTaskId &&
      (agent.status === "running" || agent.status === "pending"),
  );
  const canStopProcess =
    agent.status === "running" || agent.status === "waiting_approval";
  const [taskOpen, setTaskOpen] = useState(
    positions.get(scope)?.taskOpen ?? false,
  );
  useEffect(() => {
    setTaskOpen(positions.get(scope)?.taskOpen ?? false);
  }, [positions, scope]);
  const memberName = agent.codename ?? agent.name;
  const isRunning = agent.status === "running";
  const messages = useMemo(
    () => subagentMessages(agent, blocks),
    [agent, blocks],
  );
  const { containerRef, showLatest, scrollToLatest } = useMemberReadingPosition(
    scope,
    positions,
    messages,
    isRunning,
  );
  const shareableReply =
    typeof messages.answer?.content === "string" && agent.status !== "error"
      ? messages.answer.content.trim()
      : "";

  const shareLabel = isGroupConversation ? copy.shareToGroup : copy.quoteToInput;
  const shareHint = isGroupConversation
    ? copy.shareToGroupHint
    : copy.quoteToInputHint;
  const shareToast = isGroupConversation
    ? copy.sharedToComposer
    : copy.quotedToComposer;

  const handleShareToGroup = () => {
    if (!shareableReply) return;
    eventBus.emit("composer:insert-mention", {
      text: copy.sharedReply(memberName, shareableReply),
      submit: false,
    });
    toast.success(shareToast);
  };
  const handleStopProcess = async () => {
    if (!canStopProcess || stopping) return;
    setStopping(true);
    try {
      if (resolvedThreadId && agent.coordinationTaskId) {
        await coordinationRequest(resolvedThreadId, "/receipt", {
          task_id: agent.coordinationTaskId,
          action: "cancel",
        });
      } else {
        const ok = await cancelTask(agent.id);
        if (!ok) {
          throw new Error("停止进程失败");
        }
      }
      toast.success(`已发送停止指令给 ${memberName}`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "停止进程失败");
    } finally {
      setStopping(false);
    }
  };
  const handlePrivateChat = (event: React.FormEvent) => {
    event.preventDefault();
    const note = followupText.trim();
    if (canSteerInPlace && resolvedThreadId && agent.coordinationTaskId) {
      if (!note || steerSending) return;
      setSteerSending(true);
      void coordinationRequest(resolvedThreadId, "/receipt", {
        task_id: agent.coordinationTaskId,
        action: "steer",
        message: note,
      })
        .then(() => {
          setFollowupText("");
          toast.success(`已向 ${memberName} 发送原地纠偏指令`);
        })
        .catch((err: unknown) => {
          toast.error(
            err instanceof Error ? err.message : "发送纠偏指令失败",
          );
        })
        .finally(() => setSteerSending(false));
      return;
    }
    if (!privateProfileId) {
      if (canInlineFollowup) {
        void handleInlineFollowup();
      }
      return;
    }
    const params = new URLSearchParams({
      agent: privateProfileId,
      private: "1",
    });
    if (note) params.set("prompt", note);
    void navigate(
      preserveWorkbenchPresentation(
        "/workspace/realtime/new?" + params.toString(),
        search,
      ),
    );
    setFollowupText("");
  };
  const canInlineFollowup = Boolean(
    resolvedThreadId && inlineFollowupTarget && !canSteerInPlace,
  );
  const effectiveSessionId = inlineSessionId ?? agent.sessionId;
  const handleInlineFollowup = async () => {
    const note = followupText.trim();
    if (!canInlineFollowup || !inlineFollowupTarget || !resolvedThreadId || !note || inlineSending) {
      return;
    }
    setInlineSending(true);
    setInlineError(null);
    try {
      const res = await dispatchSubagent({
        subagent_type: inlineFollowupTarget,
        prompt: note,
        thread_id: resolvedThreadId,
        ...(effectiveSessionId
          ? { continue_session_id: effectiveSessionId }
          : {}),
      });
      const result = res.result ?? res;
      if (typeof result.session_id === "string" && result.session_id) {
        setInlineSessionId(result.session_id);
      }
      setInlineFollowups((prev) => [
        ...prev,
        {
          prompt: note,
          output: String(result.output || ""),
          error: typeof result.error === "string" ? result.error : undefined,
        },
      ]);
      setFollowupText("");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "原地追问失败";
      setInlineError(message);
      toast.error(message);
    } finally {
      setInlineSending(false);
    }
  };
  const hasConversation =
    !!messages.answer ||
    inlineFollowups.length > 0 ||
    (!summaryOnly && !!(messages.task || messages.process.length));

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      data-testid="member-process-view"
    >
      <MemberProcessHeader
        agent={agent}
        showTaskPreview={summaryOnly}
        onOpenMain={onOpenMain}
        actions={
          <div className="flex shrink-0 items-center gap-1">
            {canStopProcess && (
              <button
                type="button"
                onClick={() => void handleStopProcess()}
                disabled={stopping}
                aria-label={`停止 ${memberName}`}
                title={`停止 ${memberName}`}
                className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border border-destructive/30 bg-destructive/10 px-2 text-xs font-medium text-destructive hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
              >
                <SquareIcon className="size-3" aria-hidden="true" />
                停止
              </button>
            )}
            <button
              type="button"
              onClick={handleShareToGroup}
              disabled={!shareableReply}
              title={shareableReply ? shareHint : copy.shareUnavailable}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              <SquareArrowOutUpRightIcon
                className="size-3.5"
                aria-hidden="true"
              />
              {shareLabel}
            </button>
          </div>
        }
      />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={containerRef}
          data-testid="member-process-scroll"
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        >
          <div
            className="mx-auto w-full min-w-0 max-w-2xl space-y-4 px-4 py-4 pb-12"
            data-testid="subagent-main-conversation"
          >
          {!summaryOnly && messages.task && (
            <details
              open={taskOpen}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setTaskOpen(open);
                const position = positions.get(scope);
                saveMemberReadingPosition(positions, scope, {
                  top: position?.top ?? 0,
                  following: position?.following ?? isRunning,
                  taskOpen: open,
                });
              }}
              className="group/brief rounded-lg border border-border-subtle bg-muted/15"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  className="size-3.5 transition-transform group-open/brief:rotate-90"
                  aria-hidden="true"
                />
                {copy.task}
              </summary>
              {taskOpen && (
                <div className="min-w-0 border-t border-border-subtle px-3 py-3">
                  <MessageListItem
                    message={messages.task}
                    isLastMessage={false}
                    allowConversationActions={false}
                  />
                </div>
              )}
            </details>
          )}
          {!summaryOnly && messages.process.length > 0 && (
            <section aria-label={copy.execution} className="min-w-0">
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                {copy.execution}
              </h3>
              <MessageGroup
                messages={messages.process}
                isLoading={isRunning}
                keepOpen={isRunning}
                collapseCompletedProcess
                codeMode
              />
            </section>
          )}
          {isRunning && messages.process.length === 0 && !messages.answer && (
            <p role="status" className="text-xs text-muted-foreground">
              {copy.processing}
            </p>
          )}
          {messages.answer && (
            <section aria-label={copy.result} className="min-w-0">
              <h3 className="mb-3 text-xs font-medium text-muted-foreground">
                {copy.result}
              </h3>
              <MessageListItem
                message={messages.answer}
                isLoading={isRunning}
                isLastMessage
                allowConversationActions={false}
              />
            </section>
          )}
          {inlineFollowups.length > 0 && (
            <section
              aria-label="原地追问记录"
              className="space-y-2.5 border-t border-border-subtle pt-3"
              data-testid="subagent-inline-followups"
            >
              {inlineFollowups.map((item, idx) => (
                <div
                  key={idx}
                  className="space-y-1.5 rounded-lg border border-border-subtle bg-muted/20 p-3 text-xs"
                >
                  <p className="font-medium text-foreground">
                    追问：{item.prompt}
                  </p>
                  {item.output ? (
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
                      {item.output}
                    </p>
                  ) : item.error ? (
                    <p className="text-destructive">{item.error}</p>
                  ) : null}
                </div>
              ))}
            </section>
          )}
          {!hasConversation && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {t.agentWorkbenchPanel.waitingForSubagentOutput}
            </p>
          )}
          </div>
        </div>
        {showLatest && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
            <button
              type="button"
              onClick={scrollToLatest}
              aria-label={t.agentWorkbenchPanel.scrollToBottom}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border-default bg-background/95 px-3 py-1.5 text-xs shadow-sm backdrop-blur-sm hover:bg-muted"
            >
              <ArrowDownIcon className="size-3.5" aria-hidden="true" />
              {t.agentWorkbenchPanel.viewLatestProgress}
            </button>
          </div>
        )}
      </div>
      {(privateProfileId || canSteerInPlace || canInlineFollowup) && (
        <div
          data-testid="subagent-followup-bar"
          className="min-w-0 shrink-0 border-t border-border-subtle bg-background px-3 py-2.5"
        >
          <form
            onSubmit={handlePrivateChat}
            className="mx-auto flex max-w-2xl flex-wrap items-center gap-2"
          >
            <input
              type="text"
              disabled={steerSending || inlineSending}
              aria-label={
                canSteerInPlace
                  ? `原地向 ${memberName} 追加要求`
                  : privateProfileId
                    ? copy.privateChatLabel(memberName)
                    : `原地向 ${memberName} 追问`
              }
              value={followupText}
              onChange={(event) => setFollowupText(event.target.value)}
              placeholder={
                canSteerInPlace
                  ? `向运行中的 ${memberName} 追加要求或纠偏（原地生效，不离开群聊）`
                  : privateProfileId
                    ? copy.privateChatPlaceholder(memberName)
                    : `向临时角色 ${memberName} 继续追问（在当前上下文中续答）`
              }
              className="min-w-0 flex-[1_1_180px] rounded-md border border-input bg-background px-3 py-2 text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {canInlineFollowup && (
              <button
                type="button"
                onClick={() => void handleInlineFollowup()}
                disabled={inlineSending || !followupText.trim()}
                className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
              >
                {inlineSending ? "追问中…" : "原地追问"}
              </button>
            )}
            {(canSteerInPlace || privateProfileId) && (
              <button
                type="submit"
                disabled={
                  canSteerInPlace ? steerSending || !followupText.trim() : !privateProfileId
                }
                title={
                  canSteerInPlace
                    ? `原地向 ${memberName} 发送纠偏指令`
                    : copy.privateChatTitle(memberName)
                }
                className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md bg-muted px-3 py-2 text-xs font-medium hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
              >
                <MessageCircleIcon className="size-3.5" aria-hidden="true" />
                {canSteerInPlace ? "发送纠偏" : copy.privateChat}
              </button>
            )}
            {inlineError && (
              <p
                role="alert"
                className="w-full rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
              >
                {inlineError}
              </p>
            )}
            <p className="w-full text-xs text-muted-foreground">
              {canSteerInPlace
                ? "指令会直接写入当前任务的收件箱，成员将在当前上下文中继续执行。"
                : privateProfileId
                  ? copy.privateChatHint
                  : "原地向临时角色继续追问，结果直接展示在此处，不会离开当前会话。"}
            </p>
          </form>
        </div>
      )}
    </div>
  );
}
