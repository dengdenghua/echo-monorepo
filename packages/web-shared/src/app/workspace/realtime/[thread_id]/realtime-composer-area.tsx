import { lazy, memo, Suspense, useId, type ReactNode } from "react";
import { XIcon } from "lucide-react";

import { AutomationControlDock } from "@/components/workspace/automation-control-dock";
import { useComposerChannel } from "@/components/workspace/chat-input-box/composer-channel";
import { CollaborationCoordination } from "@/components/workspace/collaboration-coordination";
import {
  ComposerStepProgress,
  hasExplicitTaskPlan,
} from "@/components/workspace/composer-step-progress";
import { DesktopTakeoverBar } from "@/components/workspace/computer/desktop-takeover-bar";
import { GroupQuickTemplates } from "@/components/workspace/collab";
import { EchoComposerToolbar } from "@/components/workspace/realtime/echo-composer-toolbar";
import { approvalForTurn, EchoTaskSticker } from "@/components/companion/echo-task-sticker";
import { EchoTaskRecovery } from "@/components/companion/echo-task-recovery";
import type {
  TeamMode,
  TeamResponseMode,
} from "@/components/workspace/team-mode-picker";
import { RealtimeApprovalPrompt } from "@/components/workspace/realtime-approval-toasts";
import { TaskFollowups } from "@/components/workspace/task-followups";
import { TaskSideQuestion } from "@/components/workspace/task-side-question";
const LazyTeamWelcomeCard = lazy(() =>
  import("@/components/workspace/team-welcome-card").then((m) => ({
    default: m.TeamWelcomeCard,
  })),
);
import { Welcome } from "@/components/workspace/welcome";
import type { Agent } from "@/core/agents";
import type { AutomationTarget } from "@/core/computer/api";
import type { CollaborationSession, CoworkRoomMessage } from "@/core/cowork";
import { useI18n } from "@/core/i18n/hooks";
import { realtimeRoomCopy } from "@/core/i18n/locales/realtime-room";
import { isAIMessage } from "@/core/api/types";
import { extractTextFromMessage } from "@/core/messages/utils";
import { recentHumanMessageTexts } from "./page-utils";
import type { Team } from "@/core/teams/api";
import { cn } from "@/lib/utils";

import type {
  RealtimeApprovalControls,
  RealtimeThread,
  RealtimeToolEvents,
  StateSetter,
} from "./realtime-page-types";

export interface RealtimeComposerAreaProps {
  threadId: string;
  thread: RealtimeThread;
  isNewThread: boolean;
  mounted: boolean;
  showPersonalTasks?: boolean;
  membershipNotice: string;
  setMembershipNotice: StateSetter<string>;
  selectedCollaborators: Agent[];
  welcomeTeamId: string | null;
  handleWelcomeTeamLoaded: (team: Team) => void;
  perspectiveDisplayAgent: Agent | null;
  mainPerspectiveAgentId: string;
  agentDisplayEvents: RealtimeToolEvents;
  hasCompletedAgentOutput: boolean;
  agentRunSettled: boolean;
  agentRunFailed: boolean;
  hasPausedOrPendingBackgroundTask: boolean;
  realtimeApprovals: RealtimeApprovalControls;
  hasPersistedCollaboration: boolean;
  collabRoster: CollaborationSession["roster"] | undefined;
  allTaskCollaboratorAgents: Agent[];
  automationTarget: AutomationTarget | null;
  latestAutomationEvent: RealtimeToolEvents[number] | undefined;
  replyTarget: CoworkRoomMessage | null;
  setReplyTarget: StateSetter<CoworkRoomMessage | null>;
  modelName: string | undefined;
  selectedExecutionEngine: "echo" | "codex" | "opencode" | "codebuddy" | "antigravity" | "dsh" | "acp";
  isStopping: boolean;
  handleSubmit: (message: { text: string; images?: File[] }) => void | boolean;
  onPrefillTemplate?: (text: string) => void;
  teamModeIntent?: TeamMode;
  onTeamModeIntentChange?: (mode: TeamResponseMode) => void;
  isEchoAssistant?: boolean;
  onOpenTeamRoster?: () => void;
  ownerName?: string;
  onOpenArtifact?: (path: string) => void;
  /** The composer itself (see RealtimeChatInput). */
  chatInput: ReactNode;
}

/**
 * Everything stacked above and around the composer: welcome / team notices,
 * step progress, approvals, coordination, automation dock, reply target,
 * side question and follow-ups.
 */
export function RealtimeComposerArea({
  threadId,
  thread,
  isNewThread,
  mounted,
  showPersonalTasks = false,
  membershipNotice,
  setMembershipNotice,
  selectedCollaborators,
  welcomeTeamId,
  handleWelcomeTeamLoaded,
  perspectiveDisplayAgent,
  mainPerspectiveAgentId,
  agentDisplayEvents,
  hasCompletedAgentOutput,
  agentRunSettled,
  agentRunFailed,
  hasPausedOrPendingBackgroundTask,
  realtimeApprovals,
  hasPersistedCollaboration,
  collabRoster,
  allTaskCollaboratorAgents,
  automationTarget,
  latestAutomationEvent,
  replyTarget,
  setReplyTarget,
  modelName,
  selectedExecutionEngine,
  isStopping,
  handleSubmit,
  onPrefillTemplate,
  teamModeIntent,
  onTeamModeIntentChange,
  isEchoAssistant,
  onOpenTeamRoster,
  ownerName,
  onOpenArtifact,
  chatInput,
}: RealtimeComposerAreaProps) {
  const { locale } = useI18n();
  const composerChannel = useComposerChannel();
  const approvalPrefix = useId();
  const latestTurn = thread.turns.at(-1);
  let latestAssistantText = "";
  if (isEchoAssistant) {
    for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
      const msg = thread.messages[i];
      if (msg && isAIMessage(msg)) {
        latestAssistantText = extractTextFromMessage(msg).trim();
        if (latestAssistantText) break;
      }
    }
  }
  const stickerTurn = isEchoAssistant && realtimeApprovals.pendingApprovals.length
    ? [...thread.turns].reverse().find(turn => approvalForTurn(turn, realtimeApprovals.pendingApprovals)) ?? latestTurn
    : latestTurn;
  const { nameSeparator, mentionOnlyHint, switchToTeam } = realtimeRoomCopy(locale);
  const leadMemberName =
    selectedCollaborators[0]?.display_name ||
    selectedCollaborators[0]?.name ||
    allTaskCollaboratorAgents[0]?.display_name ||
    allTaskCollaboratorAgents[0]?.name ||
    perspectiveDisplayAgent?.display_name ||
    perspectiveDisplayAgent?.name ||
    "队长";
  const showMentionOnlyHint =
    !isNewThread &&
    (selectedCollaborators.length > 0 || hasPersistedCollaboration) &&
    teamModeIntent === "chat" &&
    !thread.isLoading;
  return (
    <div
      data-composer-start={isNewThread || undefined}
      data-composer-root="true"
      className={cn(
        "relative mx-auto w-full transition-[max-width,transform] duration-slow",
        isNewThread && "workspace-start-composer",
        // Same measure in both thread states: the first message must not
        // animate a width jump (transition-[max-width]) when the state flips.
        "max-w-(--conversation-column)",
      )}
    >
      {mounted ? (
        <div className={cn("flex flex-col", isNewThread ? "gap-0" : "gap-2")}>
          <RealtimeComposerPreamble
            isNewThread={isNewThread}
              showPersonalTasks={showPersonalTasks}
            membershipNotice={membershipNotice}
            setMembershipNotice={setMembershipNotice}
            selectedCollaboratorCount={selectedCollaborators.length}
            selectedCollaboratorNames={selectedCollaborators.map(agent => agent.display_name || agent.name).join(nameSeparator)}
            welcomeTeamId={welcomeTeamId}
            handleWelcomeTeamLoaded={handleWelcomeTeamLoaded}
            perspectiveDisplayAgent={perspectiveDisplayAgent}
            mainPerspectiveAgentId={mainPerspectiveAgentId}
          />
          {!isNewThread ? (
            <ComposerStepProgress
              events={agentDisplayEvents}
              hasAnswer={hasCompletedAgentOutput}
              isLoading={thread.isLoading}
              runSettled={agentRunSettled}
              runFailed={agentRunFailed}
              paused={hasPausedOrPendingBackgroundTask}
              className="mt-2"
            />
          ) : null}
          {isEchoAssistant && !isNewThread && thread.readyForMutations && (
            <EchoTaskSticker
              key={stickerTurn?.id}
              locale={locale}
              turn={stickerTurn}
              approvalPrefix={approvalPrefix}
              approvals={realtimeApprovals.pendingApprovals}
              completed={hasCompletedAgentOutput && !thread.isLoading}
              onOpenArtifact={onOpenArtifact}
              onReviewApproval={({ requestId }) => {
                const card = document.getElementById(`${approvalPrefix}-${requestId}`);
                card?.focus({ preventScroll: true });
                card?.scrollIntoView({ block: "nearest" });
              }}
            />
          )}
          <RealtimeApprovalPrompt
            anchorPrefix={approvalPrefix}
            approvals={realtimeApprovals.pendingApprovals}
            resolveApproval={realtimeApprovals.resolveApproval}
            className="-mb-1"
          />
          {isEchoAssistant && !isNewThread && thread.readyForMutations && !realtimeApprovals.pendingApprovals.length &&
            (!thread.isLoading || hasPausedOrPendingBackgroundTask || latestTurn?.status === "paused") && (
              <EchoTaskRecovery key={threadId} threadId={threadId} turns={thread.turns} locale={locale} onOpenArtifact={onOpenArtifact} />
          )}
          {!isNewThread && hasPersistedCollaboration && (
            <CollaborationCoordination
              threadId={threadId}
              members={(collabRoster ?? [])
                .filter((member) => member.kind !== "human" && member.driver !== "human" && !member.muted && member.role !== "observer")
                .map((member) => ({ id: member.id, name: allTaskCollaboratorAgents.find((agent) => agent.name === member.id)?.display_name ?? member.id, owner: member.accountable_owner }))}
            />
          )}
          <div className={isNewThread ? "pt-0" : "pt-3"}>
            {!isNewThread ? <DesktopTakeoverBar /> : null}
            {automationTarget ? (
              <AutomationControlDock
                threadId={threadId}
                target={automationTarget}
                executing={thread.isLoading && Boolean(latestAutomationEvent)}
              />
            ) : null}
            {replyTarget ? (
              <RealtimeReplyTargetBar
                replyTarget={replyTarget}
                setReplyTarget={setReplyTarget}
              />
            ) : null}
            <TaskSideQuestion threadId={threadId} model={modelName} engine={selectedExecutionEngine} />
            <TaskFollowups upstreamText={recentHumanMessageTexts(thread.messages)[0]} turns={thread.turns} threadId={threadId} running={thread.isLoading} ready={thread.readyForMutations} failed={Boolean(thread.error) || isStopping || thread.lastTurnStatus === "interrupted" || thread.lastTurnStatus === "cancelled" || thread.lastTurnStatus === "failed"} onSend={handleSubmit} />
            {isNewThread &&
            (selectedCollaborators.length > 0 ||
              hasPersistedCollaboration ||
              Boolean(welcomeTeamId)) &&
            !thread.isLoading &&
            onPrefillTemplate ? (
              <GroupQuickTemplates onSelect={onPrefillTemplate} />
            ) : null}
            {showMentionOnlyHint ? (
              <div
                data-testid="chat-mention-only-hint"
                className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-muted/35 px-3 py-1.5 text-xs text-muted-foreground"
              >
                <span>{mentionOnlyHint}</span>
                <span className="flex items-center gap-1.5">
                  {onPrefillTemplate ? (
                    <button
                      type="button"
                      onClick={() => onPrefillTemplate(`@${leadMemberName} `)}
                      className="rounded border border-border-subtle bg-background px-2 py-0.5 text-micro font-medium text-foreground hover:bg-muted"
                    >
                      @{leadMemberName}
                    </button>
                  ) : null}
                  {onTeamModeIntentChange ? (
                    <button
                      type="button"
                      onClick={() => onTeamModeIntentChange("cluster")}
                      className="rounded border border-border-subtle bg-background px-2 py-0.5 text-micro font-medium text-foreground hover:bg-muted"
                    >
                      {switchToTeam}
                    </button>
                  ) : null}
                </span>
              </div>
            ) : null}
            {isEchoAssistant ? (
              <EchoComposerToolbar
                key={composerChannel?.key ?? threadId}
                ownerName={ownerName}
                isLoading={thread.isLoading}
                events={agentDisplayEvents}
                suppressGenericThinking={
                  !isNewThread &&
                  hasExplicitTaskPlan(agentDisplayEvents) &&
                  !(agentRunSettled && hasCompletedAgentOutput && !hasPausedOrPendingBackgroundTask)
                }
                latestAssistantText={latestAssistantText}
                onVoiceAutoSend={handleSubmit}
                onInsertMention={(text) => {
                    composerChannel?.inject({ text });
                }}
                onOpenTeamRoster={onOpenTeamRoster}
              />
            ) : null}
            {chatInput}
          </div>
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="workspace-panel h-32 w-full rounded-lg"
        />
      )}
    </div>
  );
}

/**
 * Membership notice, the "team ready" hint and the new-task welcome.
 * Memoized on primitive/stable props, so streamed turns skip it.
 */
const RealtimeComposerPreamble = memo(function RealtimeComposerPreamble({
  isNewThread,
  showPersonalTasks,
  membershipNotice,
  setMembershipNotice,
  selectedCollaboratorCount,
  selectedCollaboratorNames,
  welcomeTeamId,
  handleWelcomeTeamLoaded,
  perspectiveDisplayAgent,
  mainPerspectiveAgentId,
}: {
  isNewThread: boolean;
  showPersonalTasks: boolean;
  membershipNotice: string;
  setMembershipNotice: StateSetter<string>;
  selectedCollaboratorCount: number;
  /** Display names of the selected collaborators, joined with the locale's list separator. */
  selectedCollaboratorNames: string;
  welcomeTeamId: string | null;
  handleWelcomeTeamLoaded: (team: Team) => void;
  perspectiveDisplayAgent: Agent | null;
  mainPerspectiveAgentId: string;
}) {
  const { locale } = useI18n();
  const copy = realtimeRoomCopy(locale);
  return (
    <>
      {membershipNotice ? <div role="status" className="mb-2 flex items-center gap-2 rounded-lg border p-3 text-xs text-muted-foreground"><span className="flex-1">{membershipNotice}</span><button type="button" aria-label={copy.dismissJoinNotice} title={copy.dismissJoinNotice} className="-m-1 inline-flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setMembershipNotice("")}><XIcon className="size-3.5" aria-hidden="true" /></button></div> : null}
      {isNewThread && selectedCollaboratorCount > 0 && !welcomeTeamId ? <div className="mb-3 rounded-lg border p-3 text-sm"><p>{copy.teamReady(selectedCollaboratorNames)}</p><p className="mt-1 text-xs text-muted-foreground">{copy.teamReadyHint}</p></div> : null}
      {isNewThread ? (
        <div data-composer-welcome="true">
          {welcomeTeamId ? (
            <Suspense fallback={null}>
              <LazyTeamWelcomeCard
                teamId={welcomeTeamId}
                onLoaded={handleWelcomeTeamLoaded}
              />
            </Suspense>
          ) : (
            <Welcome
              className="workspace-start-heading"
              showPersonalTasks={showPersonalTasks && selectedCollaboratorCount === 0}
              agent={perspectiveDisplayAgent}
              agentName={mainPerspectiveAgentId}
            />
          )}
        </div>
      ) : null}
    </>
  );
});

/** The "replying to" strip above the composer. */
const RealtimeReplyTargetBar = memo(function RealtimeReplyTargetBar({
  replyTarget,
  setReplyTarget,
}: {
  replyTarget: CoworkRoomMessage;
  setReplyTarget: StateSetter<CoworkRoomMessage | null>;
}) {
  const { locale } = useI18n();
  const copy = realtimeRoomCopy(locale);
  return (
    <div className="mb-2 flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2 text-xs">
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {copy.replyingTo(replyTarget.display_name || copy.replyFallbackName)}
        {replyTarget.text}
      </span>
      <button
        type="button"
        className="-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label={copy.cancelReply}
        title={copy.cancelReply}
        onClick={() => setReplyTarget(null)}
      >
        <XIcon className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
});
