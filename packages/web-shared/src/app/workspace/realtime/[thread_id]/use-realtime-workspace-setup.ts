import { useEffect, useState, type MutableRefObject } from "react";
import type { NavigateFunction } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";

import type { ProjectFullState } from "@/components/workspace/agent-workbench-panel/project-os-tab";
import type { TeamMode } from "@/components/workspace/team-mode-picker";
import type { CoworkRoomMessage } from "@/core/cowork";
import { useThreadWorkLocation } from "@/core/execution/work-location";
import { useDeferredRouteCommit } from "@/core/router/use-deferred-route-commit";
import { useExecutionEngine } from "@/core/threads/use-execution-engine";
import { useHistoryDraft } from "@/core/threads/use-history-draft";
import type { useAuth } from "@/providers/AuthProvider";

import { firstString, normalizeReasoningEffortForUi } from "./page-utils";
import type {
  RealtimeSettings,
  RealtimeSettingsSetter,
  StateSetter,
} from "./realtime-page-types";
import type { useHumanInviteRoom } from "./use-collaboration-roster";
import type { useCollaborationQueries } from "./use-collaborator-selection";
import { useConversationMode } from "./use-project-agent-mode";
import {
  useProjectCapabilityDetach,
  useProjectMessageActions,
  useProjectWorkbenchOpener,
  useRoomTimelineMessageActions,
} from "./use-project-room-actions";
import {
  useActiveAgentSync,
  type useRealtimeAgentRoute,
} from "./use-realtime-agent";
import type { useRealtimeCollaborationSetup } from "./use-realtime-collaboration-setup";
import {
  resolveWorkspaceScope,
  useThreadIdentity,
  useThreadWorkspace,
  useWorkDirSelection,
} from "./use-thread-workspace";
import { useThreadRouting } from "./use-turn-lifecycle";
import type { WorkbenchSurfaceSetters } from "./use-workbench-surface";

type CollaborationRoomMemberPayload = ReturnType<
  typeof useHumanInviteRoom
>["collaborationRoomMemberPayload"];

export interface UseRealtimeWorkspaceSetupArgs {
  threadId: string;
  isNewThread: boolean;
  authLoading: boolean;
  user: ReturnType<typeof useAuth>["user"];
  t: Parameters<typeof useProjectCapabilityDetach>[0]["t"];
  localStartedThreadIdRef: MutableRefObject<string | null>;
  threadWorkspaceQuery: ReturnType<typeof useThreadWorkspace>["threadWorkspaceQuery"];
  threadIdentityQuery: ReturnType<typeof useThreadIdentity>["threadIdentityQuery"];
  workDir: ReturnType<typeof useThreadWorkspace>["workDir"];
  handleWorkDirChange: ReturnType<typeof useThreadWorkspace>["handleWorkDirChange"];
  hintedWorkspacePath: string;
  settings: RealtimeSettings;
  setSettings: RealtimeSettingsSetter;
  embeddedDesignChat: boolean;
  embeddedDesignProject: string;
  embeddedCreationSpace: string;
  embeddedCreativeProject: string;
  embeddedDesignParentOrigin: string;
  locationSearch: string;
  activeAgentId: string;
  effectiveAgentId: string;
  isEchoAssistant: boolean;
  isAgentRoute: boolean;
  isRealtimeRoute: boolean;
  routeAgentName: ReturnType<typeof useRealtimeAgentRoute>["routeAgentName"];
  queryAgentName: ReturnType<typeof useRealtimeAgentRoute>["queryAgentName"];
  privateConversation: boolean;
  memoryMode: ReturnType<typeof useRealtimeAgentRoute>["memoryMode"];
  initialPrompt: string;
  projectAgentMode: Parameters<typeof useConversationMode>[0]["projectAgentMode"];
  projectDetection: Parameters<typeof useConversationMode>[0]["projectDetection"];
  groupTaskStrategy: Parameters<typeof useConversationMode>[0]["groupTaskStrategy"];
  collaborationEnabled: boolean;
  isGroupConversation: boolean;
  teamModeIntent: TeamMode;
  collaborationTeamName: string;
  collaborationRoomMemberPayload: CollaborationRoomMemberPayload;
  currentInviteActor: Parameters<typeof useProjectMessageActions>[0]["currentInviteActor"];
  currentRoomParticipant: Parameters<typeof useProjectMessageActions>[0]["currentRoomParticipant"];
  canManageHumanInvites: boolean;
  canWriteConversation: boolean;
  mainPerspectiveAgentId: string;
  perspectiveDisplayAgent: ReturnType<
    typeof useRealtimeCollaborationSetup
  >["perspectiveDisplayAgent"];
  applyTaskCollaboratorPreset: Parameters<typeof useActiveAgentSync>[0]["applyTaskCollaboratorPreset"];
  setReplyTarget: StateSetter<CoworkRoomMessage | null>;
  workbenchSurfaceSetters: WorkbenchSurfaceSetters;
  queries: ReturnType<typeof useCollaborationQueries>;
  navigate: NavigateFunction;
  qc: QueryClient;
}

/**
 * Resolves workspace directory scope, conversation mode, execution engine,
 * thread routing, history draft seed, and project/room message actions.
 */
export function useRealtimeWorkspaceSetup(args: UseRealtimeWorkspaceSetupArgs) {
  const {
    threadId,
    isNewThread,
    authLoading,
    user,
    t,
    localStartedThreadIdRef,
    threadWorkspaceQuery,
    threadIdentityQuery,
    workDir,
    handleWorkDirChange,
    hintedWorkspacePath,
    settings,
    setSettings,
    embeddedDesignChat,
    embeddedDesignProject,
    embeddedCreationSpace,
    embeddedCreativeProject,
    embeddedDesignParentOrigin,
    locationSearch,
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
    projectAgentMode,
    projectDetection,
    groupTaskStrategy,
    collaborationEnabled,
    isGroupConversation,
    teamModeIntent,
    collaborationTeamName,
    collaborationRoomMemberPayload,
    currentInviteActor,
    currentRoomParticipant,
    canManageHumanInvites,
    canWriteConversation,
    mainPerspectiveAgentId,
    perspectiveDisplayAgent,
    applyTaskCollaboratorPreset,
    setReplyTarget,
    workbenchSurfaceSetters,
    queries,
    navigate,
    qc,
  } = args;

  const {
    boundProjectQuery,
    collabSessionQuery,
    confirmProjectDetach,
    detachProjectFromGroupMutation,
    ensureCollabRoomMutation,
    postCollabRoomMessageMutation,
    applyRoomMessageProjectActionMutation,
  } = queries;

  const effectiveReasoningEffort = normalizeReasoningEffortForUi(
    settings.context.reasoning_effort,
  );
  const {
    effectiveWorkDir,
    projectWorkspacePath,
    personalWorkspacePath,
    isProjectCodeMode,
  } = resolveWorkspaceScope({
    threadId,
    isNewThread,
    localStartedThreadIdRef,
    isPending: threadWorkspaceQuery.isPending,
    hintedWorkspacePath,
    workDir,
    personalSpaceRoot: settings.personal_space.default_folder,
    embeddedDesignChat,
    embeddedCreationSpace,
    perspectiveDisplayAgent,
    mainPerspectiveAgentId,
  });

  const modeState = useConversationMode({
    isProjectCodeMode,
    projectWorkspacePath,
    projectDetection,
    projectAgentMode,
    groupTaskStrategy,
    effectiveAgentId,
    isEchoAssistant,
    routeMode: settings.context.mode,
    isAgentRoute,
    isRealtimeRoute,
    collaborationEnabled,
  });

  const [workLocation, setWorkLocation] = useThreadWorkLocation(threadId);
  const executionSelection = useExecutionEngine({
    threadId,
    parentThreadId:
      firstString(threadIdentityQuery.data?.metadata?.parent_thread_id) ||
      undefined,
    principal: user?.actor_id || user?.user_id || "local",
    roleBackend: perspectiveDisplayAgent?.capabilities?.execution_backend,
    codingTask: false,
    modelName: settings.context.model_name,
    orchestrated: collaborationEnabled,
    nativeTopology: collaborationEnabled && teamModeIntent === "cluster",
    enabled: !embeddedDesignChat && !authLoading,
  });

  const routing = useThreadRouting({
    activeAgentId,
    embeddedDesignChat,
    embeddedDesignProject,
    embeddedCreationSpace,
    embeddedCreativeProject,
    embeddedDesignParentOrigin,
    locationSearch,
  });

  const openWorkDirInNewTask = useWorkDirSelection({
    isNewThread,
    effectiveAgentId,
    effectiveWorkDir,
    hintedWorkspacePath,
    handleWorkDirChange,
  });

  const [composerSeed, setComposerSeed] = useState(initialPrompt);
  useHistoryDraft(threadId, setComposerSeed);

  const boundProjectState: ProjectFullState | null | undefined =
    boundProjectQuery.data;
  const openProjectWorkbenchForEntity = useProjectWorkbenchOpener({
    boundProjectState,
    ...workbenchSurfaceSetters,
  });
  const handleDetachProjectCapability = useProjectCapabilityDetach({
    threadId,
    isNewThread,
    t,
    boundProjectQuery,
    boundProjectState,
    canManageHumanInvites,
    confirmProjectDetach,
    detachProjectFromGroupMutation,
    setAgentWorkbenchTab: workbenchSurfaceSetters.setAgentWorkbenchTab,
    setAgentWorkbenchManuallyOpened:
      workbenchSurfaceSetters.setAgentWorkbenchManuallyOpened,
  });
  const {
    projectMilestoneOptions,
    defaultProjectMilestoneId,
    projectMessageActions,
  } = useProjectMessageActions({
    threadId,
    isNewThread,
    boundProjectQuery,
    boundProjectState,
    collabSessionQuery,
    currentInviteActor,
    currentRoomParticipant,
    collaborationRoomMemberPayload,
    collaborationTeamName,
    effectiveAgentId,
    teamModeIntent,
    ensureCollabRoomMutation,
    postCollabRoomMessageMutation,
    applyRoomMessageProjectActionMutation,
    openProjectWorkbenchForEntity,
  });
  const roomTimelineMessageActions = useRoomTimelineMessageActions({
    threadId,
    canWriteConversation,
    boundProjectQuery,
    boundProjectState,
    collabSessionQuery,
    projectMilestoneOptions,
    defaultProjectMilestoneId,
    openProjectWorkbenchForEntity,
    setReplyTarget,
    setComposerSeed,
  });
  const { stageRoute: stageThreadRoute, commitRoute: commitThreadRoute } =
    useDeferredRouteCommit(threadId);

  useEffect(() => {
    if (initialPrompt) setComposerSeed(initialPrompt);
  }, [initialPrompt]);

  useActiveAgentSync({
    isNewThread,
    routeAgentName,
    queryAgentName,
    privateConversation,
    activeAgentId,
    effectiveAgentId,
    isGroupConversation,
    mainPerspectiveAgentId,
    memoryMode,
    settings,
    setSettings,
    applyTaskCollaboratorPreset,
    navigate,
    qc,
  });

  return {
    effectiveReasoningEffort,
    effectiveWorkDir,
    projectWorkspacePath,
    personalWorkspacePath,
    isProjectCodeMode,
    ...modeState,
    workLocation,
    setWorkLocation,
    executionSelection,
    selectedExecutionEngine: executionSelection.engine,
    executionEnginePreference: executionSelection.preference,
    rememberExecutionEngineForThread: executionSelection.rememberForThread,
    ...routing,
    openWorkDirInNewTask,
    composerSeed,
    setComposerSeed,
    boundProjectState,
    openProjectWorkbenchForEntity,
    handleDetachProjectCapability,
    defaultProjectMilestoneId,
    projectMessageActions,
    roomTimelineMessageActions,
    stageThreadRoute,
    commitThreadRoute,
  };
}
