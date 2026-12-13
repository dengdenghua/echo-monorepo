import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowRightLeftIcon,
  BotIcon,
  MessageCircleIcon,
  MessageSquareDashedIcon,
  MoreHorizontalIcon,
  Settings2Icon,
  UsersIcon,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { SIDE_QUESTION_EVENT } from "@/core/threads/task-interaction";
import { requestAutomationPanelTab } from "@/components/workspace/automation/automation-subscription-panel";
import {
  EchoHandoffDialog,
  type HandoffSeedMessage,
} from "@/components/workspace/realtime/echo-handoff-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useLocalSettings } from "@/core/settings";
import { extractTextFromMessage } from "@/core/messages/visible-content";

import type { ProjectFullState } from "@/components/workspace/agent-workbench-panel/project-os-tab";
import { moodIndicatorColor } from "@/components/companion/companion-clips";
import {
  emitCompanionGreet,
  isNativeDesktopCompanionHost,
  useCompanionVisibility,
} from "@/components/companion/companion-preferences";
import { useCompanionProjection } from "@/components/companion/companion-store";
import { useAssistantDisplayName } from "@/core/agents/assistant-naming";
import { companionCopy, statusLabelFor } from "@/core/i18n/locales/companion";
import { AssistantChannels } from "@/components/workspace/assistant-channels";
import { ChatHeaderMenuButton } from "@/components/workspace/chat-header-menu-button";
import {
  countOnlineRoomParticipants,
  ExternalBotBridgeDialog,
  GroupHumanInviteButton,
} from "@/components/workspace/collab";
import { ChatHeaderAgentBadge } from "@/components/workspace/realtime/chat-header-agent-badge";
import { executionRoster } from "@/components/workspace/realtime/execution-roster";
import { ProjectGroupHeaderBadge } from "@/components/workspace/realtime/project-group-header-badge";
import { PromoteGroupToProjectDialog } from "@/components/workspace/realtime/promote-group-to-project-dialog";
import {
  RealtimeChatHeaderActions,
  RealtimeChatHeaderMemberSurface,
  type RealtimeChatHeaderShareOptions,
} from "@/components/workspace/realtime/realtime-chat-header-controls";
import { RealtimeGroupHeaderLayout } from "@/components/workspace/realtime/realtime-group-header-layout";
import { TaskCollaboratorControl } from "@/components/workspace/realtime/task-collaborator-control";
import { RunDurationBadge } from "@/components/workspace/run-duration-badge";
import { AssistantActivityTrigger } from "@/components/workspace/assistant-activity-trigger";
import { ShareMenu } from "@/components/workspace/share-menu";
import type { TeamMode } from "@/components/workspace/team-mode-picker";
import { ThreadTitle } from "@/components/workspace/thread-title";
import type { SessionContextStatus } from "@/components/workspace/session-status-sections";
import { WorkspaceContextMenu } from "@/components/workspace/workspace-context-menu";
import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { Agent } from "@/core/agents";
import type { ChannelName } from "@/core/channels/api";
import type { ThreadCollaborationRosterEntry } from "@/core/collaboration/thread-collaboration";
import type { CollaborationSession, CoworkRoomEntityRef } from "@/core/cowork";
import type { WorkLocation } from "@/core/execution/work-location";
import type { useExecutionEngine } from "@/core/threads/use-execution-engine";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { chatHeaderCopy } from "@/core/i18n/locales/chat-header";
import { groupBotBridgeCopy } from "@/core/i18n/locales/group-bot-bridge";
import { cn } from "@/lib/utils";

import type { CollaborationProfile } from "./collaboration-roster-utils";
import { resolveActiveProjectMilestone } from "./page-utils";
import type {
  BoundProjectQuery,
  RealtimeThread,
  RealtimeToolEvents,
  StateSetter,
} from "./realtime-page-types";
import type { ConversationUserInput } from "./realtime-turn-utils";


export interface RealtimeChatHeaderProps {
  threadId: string;
  thread: RealtimeThread;
  isNewThread: boolean;
  embeddedDesignChat: boolean;
  isEchoAssistant: boolean;
  privateConversation: boolean;
  isGroupConversation: boolean;
  perspectiveDisplayAgent: Agent | null;
  mainPerspectiveAgentId: string;
  headerThreadTitle: string | undefined;
  initialPrompt: string;
  collaborationTeamName: string;
  /** AI member picker, already gated on who may manage this conversation. */
  headerMemberControl: ReactNode;
  headerProjectStatus: ReactNode;
  /** The right-panel toggle; it stays put while the panel is open. */
  rightPanelMenu: ReactNode;
  setChatsDrawerOpen: StateSetter<boolean>;
  boundProjectState: ProjectFullState | null | undefined;
  boundProjectQuery: BoundProjectQuery;
  openProjectWorkbenchForEntity: (entity?: CoworkRoomEntityRef) => void;
  canPromoteGroupToProject: boolean;
  promoteGroupDialogOpen: boolean;
  setPromoteGroupDialogOpen: StateSetter<boolean>;
  projectDetachDialog: ReactNode;
  replayBlocks: readonly unknown[];
  handleExportReplay: () => void;
  isProjectCodeMode: boolean;
  effectiveWorkDir: string;
  agentDisplayEvents: RealtimeToolEvents;
  allToolEvents?: RealtimeToolEvents;
  lastTurnUserInput: ConversationUserInput | null;
  onOpenDiff: () => void;
  openWorkbenchArtifact: (path: string) => void;
  openArtifactsPanel: () => void;
  /** The status menu's 环境 rows and 上下文 section. */
  workLocation: WorkLocation;
  executionSelection: Pick<ReturnType<typeof useExecutionEngine>, "engine" | "codexModel">;
  sessionContext: SessionContextStatus;
  connectedChannels: ChannelName[];
  showAutomationPanel: boolean;
  toggleAutomationPanel: () => void;
  handoffSeedMessages?: HandoffSeedMessage[];
}

/**
 * The conversation header: one responsive group-style shell for every
 * non-Echo conversation, and the minimal single-chat header of the Assistant.
 */
export function RealtimeChatHeader({
  threadId,
  thread,
  isNewThread,
  embeddedDesignChat,
  isEchoAssistant,
  privateConversation,
  isGroupConversation,
  perspectiveDisplayAgent,
  mainPerspectiveAgentId,
  headerThreadTitle,
  initialPrompt,
  collaborationTeamName,
  headerMemberControl,
  headerProjectStatus,
  rightPanelMenu,
  setChatsDrawerOpen,
  boundProjectState,
  boundProjectQuery,
  openProjectWorkbenchForEntity,
  canPromoteGroupToProject,
  promoteGroupDialogOpen,
  setPromoteGroupDialogOpen,
  projectDetachDialog,
  replayBlocks,
  handleExportReplay,
  isProjectCodeMode,
  effectiveWorkDir,
  agentDisplayEvents,
  allToolEvents,
  lastTurnUserInput,
  onOpenDiff,
  openWorkbenchArtifact,
  openArtifactsPanel,
  workLocation,
  executionSelection,
  sessionContext,
  connectedChannels,
  showAutomationPanel,
  toggleAutomationPanel,
  handoffSeedMessages,
}: RealtimeChatHeaderProps) {
  const derivedHandoffMessages = useMemo<HandoffSeedMessage[]>(() => {
    if (handoffSeedMessages) return handoffSeedMessages;
    return (thread?.messages ?? []).map((msg) => ({
      role: msg.type,
      text: extractTextFromMessage(msg),
    }));
  }, [handoffSeedMessages, thread?.messages]);
  const headerCopy = chatHeaderCopy(useI18n().locale);
  const headerTitle = !isEchoAssistant ? (
    <div className="flex min-w-0 items-center gap-2">
    {privateConversation && <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">{headerCopy.privateChatWith(perspectiveDisplayAgent?.display_name || mainPerspectiveAgentId)}</span>}
    <ThreadTitle
      threadId={threadId}
      thread={thread}
      title={headerThreadTitle}
      className={cn(
        "border-0 bg-transparent px-0 py-0 text-sm",
        isGroupConversation && "w-full max-w-full",
      )}
    />
    </div>
  ) : null;
  const headerRunStatus = (
    <RunDurationBadge
      isLoading={thread.isLoading}
      vitals={(thread).vitals}
    />
  );
  const headerRecorder = null;
  const headerShareTitle =
    boundProjectState?.project.name ||
    headerThreadTitle ||
    thread?.values?.title ||
    initialPrompt;
  const headerShareOptions: RealtimeChatHeaderShareOptions | undefined =
    headerShareTitle
      ? {
          title: headerShareTitle,
          prompt: initialPrompt || undefined,
          onExportReplay:
            replayBlocks.length > 0 ? handleExportReplay : undefined,
        }
      : undefined;
  // One header button opens and closes the panel, so it never jumps away.
  const headerWorkbench = rightPanelMenu;
  const headerMemberSurface = !isEchoAssistant ? (
    <RealtimeChatHeaderMemberSurface aiMembers={headerMemberControl} />
  ) : null;
  const headerEnvironment = !isNewThread && !embeddedDesignChat ? (
    <WorkspaceContextMenu
      key={`workspace-context:${threadId}`}
      workDir={isProjectCodeMode ? effectiveWorkDir : null}
      events={agentDisplayEvents}
      allEvents={allToolEvents}
      userInput={lastTurnUserInput}
      groundingSources={thread.values.latest_grounding ?? []}
      onOpenDiff={onOpenDiff}
      onOpenFile={openWorkbenchArtifact}
      environment={{
        workLocation,
        folder: effectiveWorkDir,
        engine: executionSelection.engine,
        // Codex runs on its own account model, not the conversation's pick.
        modelLabel:
          executionSelection.engine === "codex"
            ? (executionSelection.codexModel ?? sessionContext.modelLabel)
            : sessionContext.modelLabel,
      }}
      context={sessionContext}
      onOpenAllOutputs={openArtifactsPanel}
      threadId={threadId}
    />
  ) : null;
  const headerActions = !isEchoAssistant ? (
    <RealtimeChatHeaderActions
      environment={headerEnvironment}
      recording={headerRecorder}
      workbench={headerWorkbench}
      share={
        headerShareOptions ? (
          <ShareMenu
            iconOnly
            threadId={threadId}
            title={headerShareOptions.title}
            prompt={headerShareOptions.prompt}
            summary={headerShareOptions.summary}
            footer={headerShareOptions.footer}
            onExportReplay={headerShareOptions.onExportReplay}
          />
        ) : null
      }
    />
  ) : null;

  return (
    <>
      {!isEchoAssistant ? (
        <RealtimeGroupHeaderLayout
          leading={
            !embeddedDesignChat ? (
              <ChatHeaderMenuButton
                onClick={() => setChatsDrawerOpen(true)}
                className="-ml-1 md:hidden"
              />
            ) : undefined
          }
          title={headerTitle}
          projectStatus={headerProjectStatus}
          runStatus={headerRunStatus}
          members={
            embeddedDesignChat ? null : headerMemberSurface
          }
          workbench={embeddedDesignChat ? null : headerActions}
        />
      ) : (
        <RealtimeEchoAssistantHeader
          threadId={threadId}
          perspectiveDisplayAgent={perspectiveDisplayAgent}
          mainPerspectiveAgentId={mainPerspectiveAgentId}
          connectedChannels={connectedChannels}
          headerRunStatus={headerRunStatus}
          headerShareOptions={headerShareOptions}
          headerEnvironment={headerEnvironment}
          headerWorkbench={headerWorkbench}
          showAutomationPanel={showAutomationPanel}
          toggleAutomationPanel={toggleAutomationPanel}
          handoffSeedMessages={derivedHandoffMessages}
          fallbackHandoffTitle={headerThreadTitle || initialPrompt}
        />
      )}
      {canPromoteGroupToProject ? (
        <PromoteGroupToProjectDialog
          open={promoteGroupDialogOpen}
          onOpenChange={setPromoteGroupDialogOpen}
          threadId={threadId}
          defaultName={headerThreadTitle || collaborationTeamName}
          onPromoted={async () => {
            await boundProjectQuery.refetch();
            openProjectWorkbenchForEntity();
          }}
        />
      ) : null}
      {projectDetachDialog}
    </>
  );
}

/** 助理是单聊：不提供加人/协作，也不录制，头部保持极简 */
function RealtimeEchoAssistantHeader({
  threadId,
  perspectiveDisplayAgent,
  mainPerspectiveAgentId,
  connectedChannels,
  headerRunStatus,
  headerShareOptions,
  headerEnvironment,
  headerWorkbench,
  showAutomationPanel,
  toggleAutomationPanel,
  handoffSeedMessages = [],
  fallbackHandoffTitle,
}: {
  threadId: string;
  perspectiveDisplayAgent: Agent | null;
  mainPerspectiveAgentId: string;
  connectedChannels: ChannelName[];
  headerRunStatus: ReactNode;
  headerShareOptions: RealtimeChatHeaderShareOptions | undefined;
  headerEnvironment: ReactNode;
  headerWorkbench: ReactNode;
  showAutomationPanel: boolean;
  toggleAutomationPanel: () => void;
  handoffSeedMessages?: readonly HandoffSeedMessage[];
  fallbackHandoffTitle?: string;
}) {
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [, setSearchParams] = useSearchParams();
  const [settings, setSettings] = useLocalSettings();
  const autoNewSessionHours = settings.session.auto_new_session_hours;
  const autoNewSessionEnabled = autoNewSessionHours > 0;
  const { locale, t } = useI18n();
  const headerCopy = chatHeaderCopy(locale);
  const petCopy = companionCopy(locale);
  const interactions = workspaceInteractionsCopy(locale);
  const petName = useAssistantDisplayName();
  const isEchoPersona = mainPerspectiveAgentId === "echo";
  const petProjection = useCompanionProjection(isEchoPersona);
  const [petVisible, setPetVisible] = useCompanionVisibility();
  const isElectronHost = isNativeDesktopCompanionHost();
  const petHidden = !isElectronHost && !petVisible;
  const assistantTitle = isEchoPersona
    ? petName
    : perspectiveDisplayAgent?.display_name?.trim() ||
      mainPerspectiveAgentId ||
      "Echo";
  useEffect(() => {
    document.title = `${assistantTitle} - ${t.pages.appName}`;
  }, [assistantTitle, t.pages.appName]);
  const headerAgentIdentity = (
    <ChatHeaderAgentBadge
      agent={perspectiveDisplayAgent}
      agentId={mainPerspectiveAgentId}
      petMood={isEchoPersona ? petProjection.mood : undefined}
      animatedPet={isEchoPersona}
    />
  );
  const petStatusLabel = petHidden
    ? petCopy.petHidden
    : petProjection.isContinuityWaiting
      ? petCopy.statusLabels.continuityApproval
      : petProjection.mood === "idle"
        ? petCopy.petOnline
        : statusLabelFor(petCopy, petProjection.status, petProjection.phase);
  const headerEchoShare = headerShareOptions ? (
    <ShareMenu
      iconOnly
      threadId={threadId}
      title={headerShareOptions.title}
      prompt={headerShareOptions.prompt}
      summary={headerShareOptions.summary}
      footer={headerShareOptions.footer}
      onExportReplay={headerShareOptions.onExportReplay}
    />
  ) : null;
  return (
    <>
      <SidebarTrigger className="size-9 shrink-0 sm:size-[42px] md:hidden" />
      {headerAgentIdentity}
      <div className="hidden shrink-0 items-center sm:order-2 sm:flex">{headerEnvironment}</div>
      {isEchoPersona ? (
        <button
          type="button"
          data-testid="echo-header-pet-sync"
          title={petHidden ? petCopy.petWakeHint : petCopy.petGreetHint}
          onClick={() => {
            if (petHidden) setPetVisible(true);
            emitCompanionGreet();
          }}
          className="hidden h-6 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-muted/50 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 sm:inline-flex"
        >
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full"
            style={{
              backgroundColor: moodIndicatorColor(
                petHidden ? "offline" : petProjection.mood,
              ),
            }}
          />
          <span className="truncate">{petStatusLabel}</span>
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {connectedChannels.length > 0 && (
          <div className="flex shrink-0 items-center gap-1">
            <span className="size-1.5 rounded-full bg-core" />
            <span className="text-mini text-muted-foreground">
              {headerCopy.connectedChannels(
                connectedChannels.map(
                  (channel) => headerCopy.channelNames[channel] ?? channel,
                ),
              )}
            </span>
          </div>
        )}
        {headerRunStatus}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:order-1">
        {/* 助理单聊主入口收敛为 3 个清晰按钮 + ··· 更多菜单 */}
        <AssistantActivityTrigger />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="echo-team-roster-trigger"
          aria-label={petCopy.roster}
          title={interactions.rosterHint}
          onClick={() => {
            requestAutomationPanelTab("team-roster");
            if (!showAutomationPanel) {
              toggleAutomationPanel();
            }
          }}
          className={cn(
            "hidden h-[42px] gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground sm:inline-flex sm:h-8",
            showAutomationPanel && "bg-muted/60 text-foreground",
          )}
        >
          <UsersIcon className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{petCopy.roster}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="echo-handoff-trigger"
          aria-label={petCopy.handoffHint}
          title={petCopy.handoffHint}
          onClick={() => setHandoffOpen(true)}
          className="hidden h-[42px] gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground sm:inline-flex sm:h-8"
        >
          <ArrowRightLeftIcon className="size-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{petCopy.handoff}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="echo-header-more-menu"
              aria-label={t.common.more}
              title={t.common.more}
              className="size-9 text-muted-foreground hover:text-foreground sm:size-8"
            >
              <MoreHorizontalIcon className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="w-56">
            <DropdownMenuItem
              className="sm:hidden"
              onClick={() => {
                requestAutomationPanelTab("team-roster");
                if (!showAutomationPanel) {
                  toggleAutomationPanel();
                }
              }}
            >
              <UsersIcon className="mr-2 size-4" />
              <span>{petCopy.roster}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="sm:hidden"
              onClick={() => setHandoffOpen(true)}
            >
              <ArrowRightLeftIcon className="mr-2 size-4" />
              <span>{petCopy.handoff}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={toggleAutomationPanel}>
              <Settings2Icon className="mr-2 size-4" />
              <span>{headerCopy.automationAndSubscriptions}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!threadId || threadId === "new"}
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent(SIDE_QUESTION_EVENT, {
                    detail: { threadId, text: "" },
                  }),
                );
              }}
            >
              <MessageSquareDashedIcon className="mr-2 size-4" />
              <span>{interactions.sideChat}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setSearchParams(
                  (current) => {
                    const params = new URLSearchParams(current);
                    params.set("assistantPanel", "channels");
                    return params;
                  },
                  { replace: true },
                );
              }}
            >
              <MessageCircleIcon className="mr-2 size-4" />
              <span>{t.channels.title}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <div
              className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-foreground">{headerCopy.autoNewSession}</span>
              <Switch
                checked={autoNewSessionEnabled}
                aria-label={headerCopy.autoNewSession}
                onCheckedChange={(checked) =>
                  setSettings("session", {
                    auto_new_session_hours: checked ? 6 : 0,
                  })
                }
              />
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
        {headerEchoShare ? (
          <div className="hidden shrink-0 sm:flex">{headerEchoShare}</div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center sm:order-3">{headerWorkbench}</div>
      <AssistantChannels hideTrigger />
      <EchoHandoffDialog
        open={handoffOpen}
        onOpenChange={setHandoffOpen}
        seedMessages={handoffSeedMessages}
        fallbackTitle={fallbackHandoffTitle}
      />
    </>
  );
}

interface RealtimeHeaderMemberControlProps {
  canManageMembers?: boolean;
  threadId: string;
  isNewThread: boolean;
  embeddedDesignChat: boolean;
  allTaskCollaboratorAgents: Agent[];
  selectedCollaborators: Agent[];
  selectedCollaboratorIds: string[];
  currentTaskAgentName: string;
  teamModeIntent: TeamMode;
  collaboratorPickerOpen: boolean;
  setCollaboratorPickerOpen: StateSetter<boolean>;
  handleSelectedCollaboratorIdsChange: (ids: string[]) => void;
  handleTeamModeIntentChange: (mode: TeamMode) => void;
  visibleCollaborationRoster: ThreadCollaborationRosterEntry[];
  lastTurnToolEvents: RealtimeToolEvents;
  coworkCollaborationProfiles: CollaborationProfile[];
  collabSession: CollaborationSession | undefined;
  resolvedHumanInviteRoomId: string;
  ensureHumanInviteRoom: () => Promise<string>;
  setHumanInviteRoomId: StateSetter<string>;
  humanInviteDialogOpen: boolean;
  setHumanInviteDialogOpen: StateSetter<boolean>;
  isEnsuringRoom: boolean;
  isSavingRoster: boolean;
  activeAgentId?: string | null;
}

/**
 * The AI member picker with its human-invite action. Built by the page only
 * for people who may manage this conversation's members.
 */
export function RealtimeHeaderMemberControl({
  canManageMembers = true,
  threadId,
  isNewThread,
  embeddedDesignChat,
  allTaskCollaboratorAgents,
  selectedCollaborators,
  selectedCollaboratorIds,
  currentTaskAgentName,
  teamModeIntent,
  collaboratorPickerOpen,
  setCollaboratorPickerOpen,
  handleSelectedCollaboratorIdsChange,
  handleTeamModeIntentChange,
  visibleCollaborationRoster,
  lastTurnToolEvents,
  coworkCollaborationProfiles,
  collabSession,
  resolvedHumanInviteRoomId,
  ensureHumanInviteRoom,
  setHumanInviteRoomId,
  humanInviteDialogOpen,
  setHumanInviteDialogOpen,
  isEnsuringRoom,
  isSavingRoster,
  activeAgentId,
}: RealtimeHeaderMemberControlProps) {
  const { locale } = useI18n();
  const bridgeCopy = groupBotBridgeCopy(locale);
  const [botBridgeDialogOpen, setBotBridgeDialogOpen] = useState(false);

  const headerHumanInvite = canManageMembers ? (
    <GroupHumanInviteButton
      renderDialog={false}
      roomId={resolvedHumanInviteRoomId}
      threadId={threadId}
      onEnsureRoom={() => {
        setCollaboratorPickerOpen(false);
        return ensureHumanInviteRoom();
      }}
      onRoomResolved={setHumanInviteRoomId}
      open={humanInviteDialogOpen}
      onOpenChange={(open) => {
        setHumanInviteDialogOpen(open);
        if (open) setCollaboratorPickerOpen(false);
      }}
      size="sm"
      variant="ghost"
      className="w-full justify-start gap-2 px-2"
      disabled={isNewThread || isEnsuringRoom}
    />
  ) : undefined;
  const headerExternalBot = canManageMembers ? (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="w-full justify-start gap-2 px-2"
      disabled={isNewThread}
      onClick={() => {
        setCollaboratorPickerOpen(false);
        setBotBridgeDialogOpen(true);
      }}
    >
      <BotIcon className="size-4" />
      <span>{bridgeCopy.triggerLabel}</span>
    </Button>
  ) : undefined;
  const onlineCollaboratorCount = collabSession?.room_id
    ? countOnlineRoomParticipants(
        collabSession.room_participants ?? [],
      )
    : (collabSession?.presence.reduce(
        (count, member) => count + (member.online ? 1 : 0),
        0,
      ) ?? 0);
  const displayedExecutionRoster = executionRoster(
    visibleCollaborationRoster,
    embeddedDesignChat ? [] : lastTurnToolEvents,
    coworkCollaborationProfiles,
  );
  return (
    <>
      <TaskCollaboratorControl
        agents={allTaskCollaboratorAgents}
        selectedAgents={selectedCollaborators}
        selectedAgentIds={selectedCollaboratorIds}
        currentAgentName={currentTaskAgentName}
        teamMode={teamModeIntent}
        open={collaboratorPickerOpen}
        onOpenChange={setCollaboratorPickerOpen}
        onSelectedAgentIdsChange={handleSelectedCollaboratorIdsChange}
        onTeamModeChange={handleTeamModeIntentChange}
        roster={displayedExecutionRoster.members}
        memberStatusById={displayedExecutionRoster.statusById}
        activeAgentId={activeAgentId}
        onlineCount={onlineCollaboratorCount}
        humanInviteAction={headerHumanInvite}
        externalBotAction={headerExternalBot}
        onOpenCoordination={!isNewThread ? () => window.dispatchEvent(new CustomEvent("echo:open-coordination", { detail: { threadId } })) : undefined}
        labelPrefix="AI"
        disabled={isSavingRoster}
        readOnly={!canManageMembers}
      />
      {!isNewThread && canManageMembers ? (
        <ExternalBotBridgeDialog
          open={botBridgeDialogOpen}
          onOpenChange={setBotBridgeDialogOpen}
          threadId={threadId}
        />
      ) : null}
    </>
  );
}

/** The bound project's status chip in the group header. */
export function RealtimeProjectStatusBadge({
  boundProjectState,
  defaultProjectMilestoneId,
  canManageHumanInvites,
  isDetaching,
  openProjectWorkbenchForEntity,
  handleDetachProjectCapability,
}: {
  boundProjectState: ProjectFullState;
  defaultProjectMilestoneId: string | undefined;
  canManageHumanInvites: boolean;
  isDetaching: boolean;
  openProjectWorkbenchForEntity: (entity?: CoworkRoomEntityRef) => void;
  handleDetachProjectCapability: () => Promise<void>;
}) {
  return (
    <ProjectGroupHeaderBadge
      name={boundProjectState.project.name} status={boundProjectState.project.status}
      icon={boundProjectState.project.icon}
      activeMilestone={resolveActiveProjectMilestone(boundProjectState, defaultProjectMilestoneId)}
      decisionsCount={boundProjectState.decisions?.length} decisions={boundProjectState.decisions}
      onOpenWorkbench={() =>
        openProjectWorkbenchForEntity()
      }
      canDetach={canManageHumanInvites}
      onDetach={() =>
        void handleDetachProjectCapability()
      }
      isDetaching={
        isDetaching
      }
    />
  );
}
