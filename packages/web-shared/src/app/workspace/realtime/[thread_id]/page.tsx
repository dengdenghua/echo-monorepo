import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { CollaborationRealtimeBridge } from "@/components/workspace/collab";
import { ArtifactsProvider } from "@/components/workspace/artifacts";
import { ChatPageLayout } from "@/components/workspace/chat-page-layout";
import {
  ComposerChannelContext,
  useNewComposerChannel,
} from "@/components/workspace/chat-input-box/composer-channel";
import { ChatBox, useThreadChat } from "@/components/workspace/chats";
import {
  MESSAGE_LIST_DEFAULT_PADDING_BOTTOM,
  MessageList,
} from "@/components/workspace/messages";
import { ThreadProviders } from "@/components/workspace/messages/context";
import { LoadOlderTurnsBanner } from "@/components/workspace/messages/load-older-turns-banner";
import { requestAutomationPanelTab } from "@/components/workspace/automation/automation-subscription-panel";
import { ConversationEmptyState } from "@/components/workspace/realtime/conversation-empty-state";
import { DelegationDispatchCards } from "@/components/workspace/realtime/delegation-dispatch-cards";
import { EchoAssistantEmptyHub } from "@/components/workspace/realtime/echo-assistant-empty-hub";
import { FinalArtifactCompletionNotice } from "@/components/workspace/realtime/final-artifact-completion-notice";
import { ProjectProposalNotice } from "@/components/workspace/realtime/project-proposal-notice";
import { RightPanelMenu } from "@/components/workspace/realtime/right-panel-menu";
import { canAccessGlobalControlPlane } from "@/core/auth/control-plane-access";
import { currentActorScope } from "@/core/auth/api";
import { eventBus, useEvent } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { FileReferenceScope } from "@/core/navigation/file-reference";
import { ToolEffectsProvider } from "@/core/observability/tool-effects-context";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { SubtasksProvider } from "@/core/tasks/context";
import {
  useThreadStream,
  type ThreadStreamOptions,
} from "@/core/threads/hooks";
import { getRealtimeToolEventObservers } from "@/core/workspace/host-extensions";
import { preferredWorkbenchTab } from "@/core/workspace/workbench-preferences";
import { useAuth } from "@/providers/AuthProvider";

import {
  RealtimeChatHeader,
  RealtimeProjectStatusBadge,
} from "./realtime-chat-header";
import {
  buildChatHeaderSharedProps,
  buildComposerSectionProps,
  buildWorkbenchSurfaceProps,
  RealtimeComposerSection,
  RealtimeHeaderMemberControlSlot,
} from "./realtime-page-sections";
import { buildRealtimeStreamContext } from "./realtime-stream-context";
import { useCollaborationQueries } from "./use-collaborator-selection";
import {
  useEchoAssistantChannels,
  useRealtimeDisplayAgent,
} from "./use-realtime-agent";
import { useRealtimeCollaborationSetup } from "./use-realtime-collaboration-setup";
import { useRealtimePageState } from "./use-realtime-page-state";
import { useRealtimeSessionController } from "./use-realtime-session-controller";
import { useRealtimeWorkspaceSetup } from "./use-realtime-workspace-setup";
import { usePersistedWorkspaceSync } from "./use-thread-workspace";
import { useProjectWorkbenchRouteOpen } from "./use-workbench-surface";

const InviteDialog = lazy(() =>
  import("@/components/workspace/collab/invite-dialog").then((m) => ({
    default: m.InviteDialog,
  })),
);
const TaskDeliveryReview = lazy(() =>
  import("@/components/workspace/task-delivery-review").then((m) => ({
    default: m.TaskDeliveryReview,
  })),
);
const AutomationPreviewHost = lazy(() =>
  import("@/components/workspace/automation-preview-host").then((m) => ({
    default: m.AutomationPreviewHost,
  })),
);
const TeamWelcomeCard = lazy(() =>
  import("@/components/workspace/team-welcome-card").then((m) => ({
    default: m.TeamWelcomeCard,
  })),
);
const ChatsDrawer = lazy(() =>
  import("@/components/workspace/chats-drawer").then((m) => ({
    default: m.ChatsDrawer,
  })),
);
const PlanPanel = lazy(() =>
  import("@/components/workspace/plan-panel").then((m) => ({
    default: m.PlanPanel,
  })),
);
const StreamingDebugger = lazy(() =>
  import("@/components/workspace/streaming-debugger").then((m) => ({
    default: m.StreamingDebugger,
  })),
);
const RealtimeAutomationSurface = lazy(() =>
  import("./realtime-secondary-panel").then((m) => ({
    default: m.RealtimeAutomationSurface,
  })),
);
const RealtimeResearchErrorSurface = lazy(() =>
  import("./realtime-secondary-panel").then((m) => ({
    default: m.RealtimeResearchErrorSurface,
  })),
);
const RealtimeResearchHistorySurface = lazy(() =>
  import("./realtime-secondary-panel").then((m) => ({
    default: m.RealtimeResearchHistorySurface,
  })),
);
const RealtimeResearchSurface = lazy(() =>
  import("./realtime-secondary-panel").then((m) => ({
    default: m.RealtimeResearchSurface,
  })),
);
const RealtimeWorkbenchSurface = lazy(() =>
  import("./realtime-secondary-panel").then((m) => ({
    default: m.RealtimeWorkbenchSurface,
  })),
);

/** Plain chat workspace: `ThreadProviders → ChatBox → ChatPageLayout`, sharing
 * the team/code header, list and composer architecture. */
export default function RealtimePage() {
  const chatState = useThreadChat();
  const [locallyStartedThreadId, setLocallyStartedThreadId] = useState<
    string | null
  >(null);
  const threadQueryable =
    !chatState.isNewThread && locallyStartedThreadId !== chatState.threadId;

  return (
    <ArtifactsProvider
      threadId={chatState.threadId}
      fetchEnabled={threadQueryable}
    >
      <RealtimePageContent
        chatState={chatState}
        threadQueryable={threadQueryable}
        onLocalThreadStart={setLocallyStartedThreadId}
      />
    </ArtifactsProvider>
  );
}

function RealtimePageContent({
  chatState,
  threadQueryable,
  onLocalThreadStart,
}: {
  chatState: ReturnType<typeof useThreadChat>;
  threadQueryable: boolean;
  onLocalThreadStart: (threadId: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const { authStatus, user, isLoading: authLoading } = useAuth();
  const { threadId, isNewThread, setIsNewThread } = chatState;
  const activeThreadIdRef = useRef(threadId);
  useLayoutEffect(() => {
    activeThreadIdRef.current = threadId;
  }, [threadId]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const pageState = useRealtimePageState({
    threadId,
    isNewThread,
    activeThreadIdRef,
  });
  const collabQueries = useCollaborationQueries({ threadId, isNewThread, threadQueryable });
  const { collabSessionQuery, boundProjectQuery } = collabQueries;

  usePersistedWorkspaceSync({
    ...pageState.threadQueryScope,
    threadWorkspaceQuery: pageState.threadWorkspace.threadWorkspaceQuery,
    setWorkDir: pageState.threadWorkspace.setWorkDir,
  });
  useProjectWorkbenchRouteOpen({
    threadId,
    isNewThread,
    openProjectWorkbench: pageState.routeState?.openProjectWorkbench,
    isProjectHomeThread: pageState.isProjectHomeThread,
    boundProjectData: boundProjectQuery.data,
    ...pageState.workbenchSurfaceSetters,
  });

  const {
    initialPrompt,
    privateConversation,
    queryAgentName,
    routeAgentName,
    isAgentRoute,
    isRealtimeRoute,
    memoryMode,
    activeAgentId,
    activeAgent,
    hintedWorkspacePath,
    resolvedThreadOwnerAgentId,
    allowThreadFork,
  } = pageState.agentRoute;

  const effectiveAgentId = isNewThread
    ? activeAgentId
    : (threadId.startsWith("echo-assistant")
        ? "echo"
        : resolvedThreadOwnerAgentId) || activeAgentId;

  // A bound project owns the right-hand surface. Otherwise the persona's
  // preset is the default, with the user's last manual tab remembered per
  // persona. Runtime focus events still take precedence by marking the tab as
  // touched before this passive defaulting effect can run.
  useEffect(() => {
    if (
      boundProjectQuery.isLoading ||
      pageState.workbenchSurface.agentWorkbenchTabTouched
    ) {
      return;
    }
    pageState.workbenchSurface.setAgentWorkbenchTab(
      preferredWorkbenchTab(effectiveAgentId, Boolean(boundProjectQuery.data)),
    );
  }, [
    pageState.workbenchSurface.agentWorkbenchTabTouched,
    boundProjectQuery.data,
    boundProjectQuery.isLoading,
    effectiveAgentId,
    pageState.workbenchSurface.setAgentWorkbenchTab,
    threadId,
  ]);

  const {
    isEchoAssistant,
    displayAgent,
    currentTaskAgentName,
    composerDisplayAgent,
  } = useRealtimeDisplayAgent({
    effectiveAgentId,
    activeAgentId,
    activeAgent,
    resolvedThreadOwnerAgentId,
  });
  const connectedChannels = useEchoAssistantChannels(isEchoAssistant);

  const collab = useRealtimeCollaborationSetup({
    threadId,
    isNewThread,
    privateConversation,
    embeddedDesignChat: pageState.embeddedDesign.embeddedDesignChat,
    isEchoAssistant,
    activeAgentId,
    effectiveAgentId,
    displayAgent,
    currentTaskAgentName,
    composerDisplayAgent,
    initialPrompt,
    user,
    t,
    routeState: pageState.routeState,
    navigate: pageState.navigate,
    pathname: pageState.location.pathname,
    search: pageState.location.search,
    threadIdentityQuery: pageState.threadIdentity.threadIdentityQuery,
    localStartedThreadIdRef: pageState.localStartedThreadIdRef,
    queries: collabQueries,
  });

  const workspace = useRealtimeWorkspaceSetup({
    threadId,
    isNewThread,
    authLoading,
    user,
    t,
    localStartedThreadIdRef: pageState.localStartedThreadIdRef,
    threadWorkspaceQuery: pageState.threadWorkspace.threadWorkspaceQuery,
    threadIdentityQuery: pageState.threadIdentity.threadIdentityQuery,
    workDir: pageState.threadWorkspace.workDir,
    handleWorkDirChange: pageState.threadWorkspace.handleWorkDirChange,
    hintedWorkspacePath,
    settings: pageState.settings,
    setSettings: pageState.setSettings,
    embeddedDesignChat: pageState.embeddedDesign.embeddedDesignChat,
    embeddedDesignProject: pageState.embeddedDesign.embeddedDesignProject,
    embeddedCreationSpace: pageState.embeddedDesign.embeddedCreationSpace,
    embeddedCreativeProject: pageState.embeddedDesign.embeddedCreativeProject,
    embeddedDesignParentOrigin:
      pageState.embeddedDesign.embeddedDesignParentOrigin,
    locationSearch: pageState.location.search,
    activeAgentId,
    effectiveAgentId,
    isEchoAssistant,
    isAgentRoute,
    isRealtimeRoute,
    routeAgentName,
    queryAgentName,
    privateConversation,
    memoryMode,
    initialPrompt,
    projectAgentMode: pageState.projectAgentModeState.projectAgentMode,
    projectDetection: pageState.projectAgentModeState.projectDetection,
    groupTaskStrategy: collab.groupTaskStrategy,
    collaborationEnabled: collab.collaborationEnabled,
    isGroupConversation: collab.isGroupConversation,
    teamModeIntent: collab.teamModeIntent,
    collaborationTeamName: collab.collaborationTeamName,
    collaborationRoomMemberPayload: collab.collaborationRoomMemberPayload,
    currentInviteActor: collab.currentInviteActor,
    currentRoomParticipant: collab.currentRoomParticipant,
    canManageHumanInvites: collab.canManageHumanInvites,
    canWriteConversation: collab.canWriteConversation,
    mainPerspectiveAgentId: collab.mainPerspectiveAgentId,
    perspectiveDisplayAgent: collab.perspectiveDisplayAgent,
    applyTaskCollaboratorPreset: collab.applyTaskCollaboratorPreset,
    setReplyTarget: collab.setReplyTarget,
    workbenchSurfaceSetters: pageState.workbenchSurfaceSetters,
    queries: collabQueries,
    navigate: pageState.navigate,
    qc: pageState.qc,
  });

  useEvent(
    "agent:changed",
    ({ name, source }) => {
      if (source === "thread" || source === "system") return;
      if (collab.isGroupConversation && collab.groupPerspectiveAgentIds.has(name)) {
        collab.setGroupPerspectiveAgentId(name);
        return;
      }
      if (!name || name === activeAgentId) return;
      void pageState.qc.invalidateQueries({ queryKey: ["threads", "search"] });
      void pageState.navigate(taskWorkspaceRoute({ agentId: name }), {
        replace: false,
      });
    },
    [
      activeAgentId,
      collab.groupPerspectiveAgentIds,
      collab.isGroupConversation,
      pageState.navigate,
      pageState.qc,
    ],
  );

  const streamOptions = useMemo<ThreadStreamOptions>(
    () => ({
      threadId,
      context: buildRealtimeStreamContext({
        settingsContext: pageState.settings.context,
        customInstructions:
          pageState.settings.personal_space.custom_instructions,
        effectiveReasoningEffort: workspace.effectiveReasoningEffort,
        streamMode: workspace.streamMode,
        effectiveMode: workspace.effectiveMode,
        isProjectCodeMode: workspace.isProjectCodeMode,
        isCodingWorkspaceMode: workspace.isCodingWorkspaceMode,
        projectWorkspacePath: workspace.projectWorkspacePath,
        personalWorkspacePath: workspace.personalWorkspacePath,
        projectAgentMode: pageState.projectAgentModeState.projectAgentMode,
        projectModePreset: workspace.projectModePreset,
        projectSignals: workspace.projectSignals,
        designCapabilities: pageState.embeddedDesign.designCapabilities,
        embeddedDesignChat: pageState.embeddedDesign.embeddedDesignChat,
        embeddedDesignContext: pageState.embeddedDesign.embeddedDesignContext,
        executionEnginePreference: workspace.executionEnginePreference,
        selectedExecutionEngine: workspace.selectedExecutionEngine,
        automationTarget: pageState.automationTargetState.automationTarget,
        collaborationContext: collab.collaborationContext,
        isGroupConversation: collab.isGroupConversation,
        activeGroupTaskContext: workspace.activeGroupTaskContext,
        privateConversation,
        mainPerspectiveAgentId: collab.mainPerspectiveAgentId,
        workLocation: workspace.workLocation,
      }),
      onStart: (startedThreadId) => {
        workspace.rememberExecutionEngineForThread(startedThreadId);
        if (startedThreadId !== threadId) {
          workspace.clearSidebarThreadStatus(threadId);
        }
        workspace.markSidebarThreadRunning(startedThreadId);
        pageState.localStartedThreadIdRef.current = startedThreadId;
        onLocalThreadStart(startedThreadId);
        setIsNewThread(false);
        const targetPath = workspace.threadRouteFor(startedThreadId);
        eventBus.emit("thread:route-sync", {
          href: targetPath,
          threadId: startedThreadId,
        });
        void pageState.qc.invalidateQueries({ queryKey: ["threads", "search"] });
        workspace.stageThreadRoute(targetPath);
      },
      onFinish: () => {
        pageState.localStartedThreadIdRef.current = null;
        onLocalThreadStart(null);
        void pageState.qc.invalidateQueries({ queryKey: ["threads", "search"] });
        void pageState.qc.invalidateQueries({ queryKey: ["engine-usage-summary"] });
        workspace.commitThreadRoute();
      },
    }),
    [
      workspace,
      pageState,
      collab.collaborationContext,
      collab.isGroupConversation,
      collab.mainPerspectiveAgentId,
      privateConversation,
      onLocalThreadStart,
      setIsNewThread,
      threadId,
    ],
  );
  const [
    thread,
    sendMessage,
    isUploading,
    allToolEvents,
    lastTurnToolEvents,
    realtimeApprovals,
  ] = useThreadStream(streamOptions);

  const session = useRealtimeSessionController({
    threadId,
    isNewThread,
    setIsNewThread,
    onLocalThreadStart,
    activeThreadIdRef,
    t,
    locale,
    settings: pageState.settings,
    setSettings: pageState.setSettings,
    models: pageState.models,
    navigate: pageState.navigate,
    effectiveAgentId,
    isEchoAssistant,
    thread,
    sendMessage,
    allToolEvents,
    lastTurnToolEvents,
    loadedItemIds: realtimeApprovals.loadedItemIds,
    artifactsState: pageState.artifactsState,
    pageState,
    collabQueries,
    collab,
    workspace,
  });

  const { embeddedDesignChat } = pageState.embeddedDesign;
  const { showAutomationPanel, setShowAutomationPanel } =
    pageState.utilityPanels;
  const {
    researchJob,
    researchLoading,
    researchError,
    showResearch,
    setResearchJob,
    setResearchError,
    setShowResearch,
  } = pageState.researchState;
  const {
    showResearchHistory,
    setShowResearchHistory,
    showAgentPlan,
    setShowAgentPlan,
    agentWorkbenchTab,
  } = pageState.workbenchSurface;
  const { showAgentWorkbench, closeUnifiedRightPanel } = session;

  const welcomeTeamId = pageState.searchParams.get("welcome_team");
  const headerMemberControl = (
    <RealtimeHeaderMemberControlSlot
      privateConversation={privateConversation}
      isEchoAssistant={isEchoAssistant}
      canManageMembers={collab.canManageHumanInvites}
      isGroupConversation={collab.isGroupConversation}
      threadId={threadId}
      isNewThread={isNewThread}
      embeddedDesignChat={embeddedDesignChat}
      allTaskCollaboratorAgents={collab.allTaskCollaboratorAgents}
      selectedCollaborators={collab.selectedCollaborators}
      selectedCollaboratorIds={collab.selectedCollaboratorIds}
      currentTaskAgentName={currentTaskAgentName}
      teamModeIntent={collab.teamModeIntent}
      collaboratorPickerOpen={collabQueries.collaboratorPickerOpen}
      setCollaboratorPickerOpen={collabQueries.setCollaboratorPickerOpen}
      handleSelectedCollaboratorIdsChange={
        collab.handleSelectedCollaboratorIdsChange
      }
      handleTeamModeIntentChange={collab.handleTeamModeIntentChange}
      visibleCollaborationRoster={collab.visibleCollaborationRoster}
      lastTurnToolEvents={lastTurnToolEvents}
      coworkCollaborationProfiles={collab.coworkCollaborationProfiles}
      collabSession={collabSessionQuery.data}
      resolvedHumanInviteRoomId={collab.resolvedHumanInviteRoomId}
      ensureHumanInviteRoom={collab.ensureHumanInviteRoom}
      setHumanInviteRoomId={collab.setHumanInviteRoomId}
      humanInviteDialogOpen={collab.humanInviteDialogOpen}
      setHumanInviteDialogOpen={collab.setHumanInviteDialogOpen}
      isEnsuringRoom={collabQueries.ensureCollabRoomMutation.isPending}
      isSavingRoster={collabQueries.replaceCoworkRosterMutation.isPending}
      activeAgentId={
        session.showAgentWorkbench && agentWorkbenchTab === "agent"
          ? pageState.workbenchFocus.inspectedWorkbenchAgentId
          : null
      }
    />
  );

  const headerSharedProps = buildChatHeaderSharedProps({
    threadId,
    thread,
    isNewThread,
    isEchoAssistant,
    privateConversation,
    initialPrompt,
    connectedChannels,
    pageState,
    collabQueries,
    collab,
    workspace,
    session,
  });
  const composerProps = buildComposerSectionProps({
    ownerName: displayAgent?.display_name || (currentTaskAgentName === "echo" ? "Echo" : currentTaskAgentName),
    threadId,
    thread,
    isNewThread,
    mounted,
    welcomeTeamId,
    t,
    isUploading,
    isEchoAssistant,
    realtimeApprovals,
    pageState,
    collabQueries,
    collab,
    workspace,
    session,
  });
  const workbenchSurfaceProps = buildWorkbenchSurfaceProps({
    threadId,
    thread,
    effectiveAgentId,
    allToolEvents,
    pageState,
    collab,
    session,
  });

  const composerChannel = useNewComposerChannel(
    threadId,
    JSON.stringify([currentActorScope(user), workspace.composerSeed]),
  );
  return (
    <SubtasksProvider>
      {collab.resolvedHumanInviteRoomId && (
        <Suspense fallback={null}>
          <InviteDialog
            open={collab.humanInviteDialogOpen}
            onOpenChange={collab.setHumanInviteDialogOpen}
            roomId={collab.resolvedHumanInviteRoomId}
            threadId={threadId}
          />
        </Suspense>
      )}
      <ThreadProviders thread={thread} isMock={false}>
        <FileReferenceScope.Provider
          value={{
            threadId: isNewThread ? undefined : threadId,
            basePath:
              workspace.effectiveWorkDir || workspace.personalWorkspacePath,
          }}
        >
          {!embeddedDesignChat && (
            <Suspense fallback={null}>
              <AutomationPreviewHost threadId={threadId} />
            </Suspense>
          )}
          <ToolEffectsProvider
            enabled={
              !isNewThread && canAccessGlobalControlPlane(authStatus, user)
            }
            active={thread.isLoading}
          >
            <CollaborationRealtimeBridge
              canWrite={collab.canWriteConversation}
              roomId={collabSessionQuery.data?.room_id}
              threadId={isNewThread ? null : threadId}
              participantId={collab.realtimeParticipantId}
              displayName={collab.realtimeParticipantName}
              avatar={
                typeof collab.realtimeRoomParticipant?.avatar_url === "string"
                  ? collab.realtimeRoomParticipant.avatar_url
                  : null
              }
            >
              <ChatBox
                artifactPanelMode="external"
                threadId={threadId}
                isNewThread={isNewThread}
                artifactFetchEnabled={threadQueryable}
              >
                <ChatPageLayout
                  composerNeedsAttention={
                    realtimeApprovals.pendingApprovals.length > 0
                  }
                  layoutKey={threadId}
                  isNewThread={isNewThread}
                  pageTitle={
                    pageState.threadIdentity.headerThreadTitle ||
                    thread?.values?.title ||
                    workspace.boundProjectState?.project.name ||
                    initialPrompt ||
                    (isNewThread ? t.sidebar.actionNewTask : "Echo")
                  }
                  header={
                    <RealtimeChatHeader
                      {...headerSharedProps}
                      headerMemberControl={headerMemberControl}
                      headerProjectStatus={
                        !embeddedDesignChat && workspace.boundProjectState ? (
                          <RealtimeProjectStatusBadge
                            boundProjectState={workspace.boundProjectState}
                            defaultProjectMilestoneId={
                              workspace.defaultProjectMilestoneId
                            }
                            canManageHumanInvites={collab.canManageHumanInvites}
                            isDetaching={
                              collabQueries.detachProjectFromGroupMutation
                                .isPending
                            }
                            openProjectWorkbenchForEntity={
                              workspace.openProjectWorkbenchForEntity
                            }
                            handleDetachProjectCapability={
                              workspace.handleDetachProjectCapability
                            }
                          />
                        ) : null
                      }
                      rightPanelMenu={
                        <RightPanelMenu
                          key={`right-panel:${threadId}`}
                          threadId={threadId}
                          workbenchTab={agentWorkbenchTab}
                          onRestoreWorkbench={session.selectAgentWorkbenchTab}
                          activePage={session.activeRightPanel}
                          artifactCount={session.artifactCount}
                          hasAgentWorkbench={session.canOpenAgentWorkbench}
                          hasPlan={session.hasRenderableAgentWorkbench}
                          hasPreview={!!session.previewBlocks}
                          hasResearch={!!researchJob || !!researchError}
                          hasResearchHistory={!!researchJob || !!researchError}
                          onClosePanel={session.closeRightPanel}
                          onOpenAgent={session.openAgentPanel}
                          onOpenArtifacts={session.openArtifactsPanel}
                          onOpenPlan={session.openAgentPlanPanel}
                          onOpenPreview={session.openPreviewPanel}
                          onOpenResearch={session.openResearchPanel}
                          onOpenResearchHistory={
                            session.openResearchHistoryPanel
                          }
                        />
                      }
                      allToolEvents={embeddedDesignChat ? [] : allToolEvents}
                    />
                  }
                  headerClassName={
                    embeddedDesignChat
                      ? "px-3"
                      : !isEchoAssistant
                        ? "md:pl-3"
                        : undefined
                  }
                  messageList={
                    <MessageList
                      key={threadId}
                      className="size-full"
                      threadId={threadId}
                      thread={thread}
                      showResumeSkeleton={!isNewThread}
                      onStop={session.handleStop}
                      isStopping={session.isStopping}
                      onOpenArtifact={session.openWorkbenchArtifact}
                      project={workspace.projectWorkspacePath || null}
                      onSendFollowUp={session.handleSendFollowUp}
                      onRetryTask={session.handleRetryTask}
                      onAuthorizeNetwork={session.handleAuthorizeNetwork}
                      authorizingNetworkTier={
                        session.pendingNetworkRegen?.threadId === threadId
                          ? session.pendingNetworkRegen.tier
                          : null
                      }
                      header={
                        welcomeTeamId && !isNewThread ? (
                          <Suspense fallback={null}>
                            <TeamWelcomeCard
                              teamId={welcomeTeamId}
                              onLoaded={collab.handleWelcomeTeamLoaded}
                            />
                          </Suspense>
                        ) : realtimeApprovals.hasMoreTurns ? (
                          <LoadOlderTurnsBanner
                            onLoad={realtimeApprovals.loadOlderTurns}
                          />
                        ) : null
                      }
                      emptyState={
                        !realtimeApprovals.hasMoreTurns &&
                        !isNewThread &&
                        !thread.isThreadLoading &&
                        !thread.isLoading ? (
                          isEchoAssistant && !thread.error ? (
                            <EchoAssistantEmptyHub
                              commands={composerChannel.commands}
                              onSelectPrompt={(text) => {
                                composerChannel.inject({ text });
                              }}
                              onOpenTeamRoster={() => {
                                requestAutomationPanelTab("team-roster");
                                if (!showAutomationPanel) {
                                  setShowAutomationPanel(true);
                                }
                              }}
                            />
                          ) : (
                            <ConversationEmptyState
                              isGroupConversation={collab.isGroupConversation}
                              comparisonThread={
                                !pageState.isProjectHomeThread &&
                                pageState.threadIdentity.threadIdentityQuery.data?.metadata?.file_comparison === true
                                  ? threadId
                                  : undefined
                              }
                              openComparison={pageState.location.state?.showFileComparison === threadId}
                              hasError={Boolean(thread.error)}
                              onRetry={() => {
                                void thread.refresh();
                              }}
                            />
                          )
                        ) : null
                      }
                      paddingBottom={MESSAGE_LIST_DEFAULT_PADDING_BOTTOM}
                      mode={workspace.effectiveMode}
                      liveToolEvents={
                        embeddedDesignChat ? [] : lastTurnToolEvents
                      }
                      lastTurnToolEvents={
                        embeddedDesignChat ? [] : lastTurnToolEvents
                      }
                      allToolEvents={embeddedDesignChat ? [] : allToolEvents}
                      completedAgentOutput={session.hasCompletedAgentOutput}
                      currentAgent={session.currentAgent}
                      agentRoster={
                        collab.visibleCollaborationEnabled
                          ? collab.messageAgentRoster
                          : undefined
                      }
                      showSenderName={
                        !embeddedDesignChat &&
                        (collab.visibleCollaborationEnabled ||
                          Boolean(collabSessionQuery.data?.room_id) ||
                          pageState.isProjectHomeThread)
                      }
                      projectMessageActions={workspace.projectMessageActions}
                      allowThreadFork={allowThreadFork}
                      timelineEntries={session.conversationTimelineEntries}
                      footer={
                        <>
                          <DelegationDispatchCards events={lastTurnToolEvents} />
                          <Suspense fallback={null}>
                            <TaskDeliveryReview
                              events={lastTurnToolEvents}
                              running={thread.isLoading}
                            />
                          </Suspense>
                          <ProjectProposalNotice
                            threadId={isNewThread ? "new" : threadId}
                            busy={thread.isLoading || !thread.readyForMutations}
                            onReview={session.handleSendFollowUp}
                          />
                          {session.hasCompletedAgentOutput &&
                          session.hasFinalArtifact &&
                          !session.hasReportArtifact ? (
                            <FinalArtifactCompletionNotice
                              entries={session.finalArtifactEntries}
                              onOpen={session.openFinalArtifactPanel}
                            />
                          ) : null}
                        </>
                      }
                    />
                  }
                  inputArea={
                    <ComposerChannelContext.Provider value={composerChannel}>
                      <RealtimeComposerSection {...composerProps} />
                    </ComposerChannelContext.Provider>
                  }
                  secondaryPanel={
                    session.hasSecondaryPanel ? (
                      <Suspense fallback={null}>
                        {isEchoAssistant && showAutomationPanel ? (
                          <RealtimeAutomationSurface
                            setShowAutomationPanel={setShowAutomationPanel}
                          />
                        ) : showResearchHistory ? (
                          <RealtimeResearchHistorySurface
                            activeJobId={researchJob?.job_id}
                            setResearchJob={setResearchJob}
                            setResearchError={setResearchError}
                            setShowResearch={setShowResearch}
                            setShowResearchHistory={setShowResearchHistory}
                          />
                        ) : showResearch && researchJob ? (
                          <RealtimeResearchSurface
                            researchJob={researchJob}
                            researchLoading={researchLoading}
                            researchError={researchError}
                            setShowResearch={setShowResearch}
                          />
                        ) : showResearch && researchError ? (
                          <RealtimeResearchErrorSurface
                            t={t}
                            researchError={researchError}
                            setShowResearch={setShowResearch}
                          />
                        ) : showAgentPlan ? (
                          <PlanPanel
                            className="size-full rounded-none border-0 shadow-none"
                            messages={thread.messages}
                            open
                            onClose={() => setShowAgentPlan(false)}
                          />
                        ) : showAgentWorkbench ? (
                          <RealtimeWorkbenchSurface {...workbenchSurfaceProps} />
                        ) : null}
                      </Suspense>
                    ) : undefined
                  }
                  onSecondaryClose={closeUnifiedRightPanel}
                  secondaryPanelWidth="min(500px, 38vw)"
                />
              </ChatBox>
            </CollaborationRealtimeBridge>
            <Suspense fallback={null}>
              <ChatsDrawer
                open={pageState.chatsDrawerOpen}
                onOpenChange={pageState.setChatsDrawerOpen}
              />
            </Suspense>
          </ToolEffectsProvider>

          {/* Host-injected tool-event observers (e.g. desktop photo search) */}
          {getRealtimeToolEventObservers().map((Observer, index) => (
            <Observer key={index} events={lastTurnToolEvents} />
          ))}
          {/* 流式调试面板 */}
          <Suspense fallback={null}>
            <StreamingDebugger events={allToolEvents} />
          </Suspense>
        </FileReferenceScope.Provider>
      </ThreadProviders>
    </SubtasksProvider>
  );
}
