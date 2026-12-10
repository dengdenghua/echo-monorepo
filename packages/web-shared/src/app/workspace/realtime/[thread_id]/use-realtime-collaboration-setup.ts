import { useMemo, useState, type MutableRefObject } from "react";
import type { NavigateFunction } from "react-router-dom";

import { resolveGroupProjectCapabilityAction } from "@/components/workspace/realtime/group-project-capability";
import type { CoworkRoomMessage } from "@/core/cowork";
import type { useAuth } from "@/providers/AuthProvider";

import { buildCollaborationTurnContext } from "./collaboration-roster-utils";
import type { ThreadRouteState } from "./page-utils";
import type { RealtimeTranslations } from "./realtime-page-types";
import type { useRealtimeDisplayAgent } from "./use-realtime-agent";
import {
  useCanonicalCollabRoom,
  useCollaborationParticipant,
  useCollaborationRoster,
  useGroupPerspective,
  useHumanInviteRoom,
} from "./use-collaboration-roster";
import {
  useCollaborationQueries,
  useCollaboratorSelectionHandlers,
  useCollaboratorSelectionState,
  usePersistedCollaborationRoster,
  useTaskCollaboratorAgents,
  useTaskCollaboratorPresets,
} from "./use-collaborator-selection";
import { useCoworkRosterSync } from "./use-cowork-roster-sync";
import type { useThreadIdentity } from "./use-thread-workspace";

type ThreadIdentityQuery = ReturnType<
  typeof useThreadIdentity
>["threadIdentityQuery"];

export interface UseRealtimeCollaborationSetupArgs {
  threadId: string;
  isNewThread: boolean;
  privateConversation: boolean;
  embeddedDesignChat: boolean;
  isEchoAssistant: boolean;
  activeAgentId: string;
  effectiveAgentId: string;
  displayAgent: ReturnType<typeof useRealtimeDisplayAgent>["displayAgent"];
  currentTaskAgentName: string;
  composerDisplayAgent: ReturnType<typeof useRealtimeDisplayAgent>["composerDisplayAgent"];
  initialPrompt: string;
  user: ReturnType<typeof useAuth>["user"];
  t: RealtimeTranslations;
  routeState: ThreadRouteState | null;
  navigate: NavigateFunction;
  pathname: string;
  search: string;
  threadIdentityQuery: ThreadIdentityQuery;
  localStartedThreadIdRef: MutableRefObject<string | null>;
  queries: ReturnType<typeof useCollaborationQueries>;
}

/**
 * Orchestrates collaborator selection, persisted cowork/collab roster sync,
 * group perspective switching, human invite room creation, and turn context.
 */
export function useRealtimeCollaborationSetup(
  args: UseRealtimeCollaborationSetupArgs,
) {
  const {
    threadId,
    isNewThread,
    privateConversation,
    embeddedDesignChat,
    isEchoAssistant,
    activeAgentId,
    effectiveAgentId,
    displayAgent,
    currentTaskAgentName,
    composerDisplayAgent,
    initialPrompt,
    user,
    t,
    routeState,
    navigate,
    pathname,
    search,
    threadIdentityQuery,
    localStartedThreadIdRef,
    queries,
  } = args;

  const {
    collaboratorPickerOpen,
    setCollaboratorPickerOpen,
    coworkGroupQuery,
    collabSessionQuery,
    boundProjectQuery,
    ensureCollabRoomMutation,
    replaceCoworkRosterMutation,
  } = queries;

  const {
    hasPersistedCollaboration,
    allTaskCollaboratorAgents,
    collaborationMentionMembers,
  } = useTaskCollaboratorAgents({
    collaboratorPickerOpen,
    collabSessionQuery,
    coworkGroupQuery,
  });

  const {
    selectedCollaboratorIds,
    setSelectedCollaboratorIds,
    teamModeIntent,
    setTeamModeIntent,
    groupTaskStrategy,
    setGroupTaskStrategy,
    humanInviteDialogOpen,
    setHumanInviteDialogOpen,
    humanInviteRoomId,
    setHumanInviteRoomId,
    promoteGroupDialogOpen,
    setPromoteGroupDialogOpen,
    collaboratorSelectionTouchedRef,
    responseModeIntentTouchedRef,
    pendingRosterModeRef,
    lastCoworkSyncSignatureRef,
  } = useCollaboratorSelectionState(threadId);

  const {
    selectedCollaborators,
    coworkCollaborationProfiles,
    savedCollaborationRoster,
    persistedCollaboratorIds,
    persistedCollaboratorKey,
    savedCollaborationMode,
  } = usePersistedCollaborationRoster({
    allTaskCollaboratorAgents,
    selectedCollaboratorIds,
    threadIdentityQuery,
    currentTaskAgentName,
    composerDisplayAgent,
    collabSessionQuery,
    coworkGroupQuery,
  });

  const collaboratorSelectionRefs = {
    collaboratorSelectionTouchedRef,
    responseModeIntentTouchedRef,
    setSelectedCollaboratorIds,
    setTeamModeIntent,
  };

  const { applyTaskCollaboratorPreset, handleWelcomeTeamLoaded } =
    useTaskCollaboratorPresets({
      threadId,
      isNewThread,
      privateConversation,
      embeddedDesignChat,
      currentTaskAgentName,
      threadIdentityQuery,
      localStartedThreadIdRef,
      persistedCollaboratorKey,
      persistedCollaboratorIds,
      savedCollaborationMode,
      setCollaboratorPickerOpen,
      ...collaboratorSelectionRefs,
    });

  const { membershipNotice, setMembershipNotice } = useCoworkRosterSync({
    threadId,
    isNewThread,
    boundProjectQuery,
    collabSessionQuery,
    coworkGroupQuery,
    currentTaskAgentName,
    selectedCollaboratorIds,
    teamModeIntent,
    persistedCollaboratorKey,
    persistedCollaboratorIds,
    savedCollaborationMode,
    allTaskCollaboratorAgents,
    replaceCoworkRosterMutation,
    pendingRosterModeRef,
    lastCoworkSyncSignatureRef,
    ...collaboratorSelectionRefs,
  });

  const { handleSelectedCollaboratorIdsChange, handleTeamModeIntentChange } =
    useCollaboratorSelectionHandlers({
      currentTaskAgentName,
      persistedCollaboratorIds,
      savedCollaborationMode,
      pendingRosterModeRef,
      ...collaboratorSelectionRefs,
    });

  const {
    collaborationRoster,
    collaborationEnabled,
    visibleCollaborationRoster,
    messageAgentRoster,
    visibleCollaborationEnabled,
    isGroupConversation,
    collaborationRosterSeats,
  } = useCollaborationRoster({
    threadId,
    isNewThread,
    privateConversation,
    embeddedDesignChat,
    isEchoAssistant,
    effectiveAgentId,
    composerDisplayAgent,
    selectedCollaborators,
    savedCollaborationRoster,
    coworkCollaborationProfiles,
    collabSessionQuery,
    boundProjectQuery,
  });

  const {
    setGroupPerspectiveAgentId,
    groupPerspectiveAgentIds,
    mainPerspectiveAgentId,
    perspectiveDisplayAgent,
    perspectiveComposerAgent,
  } = useGroupPerspective({
    threadId,
    isGroupConversation,
    visibleCollaborationRoster,
    activeAgentId,
    effectiveAgentId,
    displayAgent,
  });

  const {
    collaborationTeamName,
    currentInviteActor,
    currentRoomParticipant,
    canManageHumanInvites,
    canWriteConversation,
    realtimeRoomParticipant,
    realtimeParticipantId,
    realtimeParticipantName,
  } = useCollaborationParticipant({
    boundProjectQuery,
    threadIdentityQuery,
    collabSessionQuery,
    initialPrompt,
    user,
    t,
  });

  const [replyTarget, setReplyTarget] = useState<CoworkRoomMessage | null>(
    null,
  );
  const projectCapabilityAction = resolveGroupProjectCapabilityAction({
    isNewThread,
    isGroupConversation,
    hasBoundProject: Boolean(boundProjectQuery.data),
    canManageGroup: canManageHumanInvites,
  });
  const canPromoteGroupToProject = projectCapabilityAction === "create";

  const collaborationContext = useMemo(() => {
    const base = buildCollaborationTurnContext({
      collaborationEnabled,
      collaborationRoster,
      collaborationTeamName,
      effectiveAgentId,
      selectedCollaborators,
      t,
      teamModeIntent,
      threadId,
      replyTarget,
    });
    if (isNewThread && collaborationEnabled) return { ...base, initialize_group_draft: true };
    if (!collabSessionQuery.data?.room_id) return base;
    return {
      ...base,
      cowork_participant_id: realtimeParticipantId,
      speaker_display_name: realtimeParticipantName,
    };
  }, [
    isNewThread,
    collabSessionQuery.data?.room_id,
    collaborationEnabled,
    collaborationRoster,
    collaborationTeamName,
    effectiveAgentId,
    realtimeParticipantId,
    realtimeParticipantName,
    selectedCollaborators,
    t,
    teamModeIntent,
    threadId,
    replyTarget,
  ]);

  const {
    collaborationRoomMemberPayload,
    collaborationRoomSignature,
    resolvedHumanInviteRoomId,
    ensureHumanInviteRoom,
    handleOpenHumanInvite,
  } = useHumanInviteRoom({
    threadId,
    isNewThread,
    t,
    visibleCollaborationRoster,
    collaborationTeamName,
    teamModeIntent,
    effectiveAgentId,
    ensureCollabRoomMutation,
    collabSessionQuery,
    humanInviteRoomId,
    setHumanInviteRoomId,
    setHumanInviteDialogOpen,
    routeState,
    navigate,
    pathname,
    search,
  });

  useCanonicalCollabRoom({
    threadId,
    isNewThread,
    embeddedDesignChat,
    visibleCollaborationEnabled,
    boundProjectQuery,
    collabSessionQuery,
    ensureCollabRoomMutation,
    collaborationRoomSignature,
    collaborationRoomMemberPayload,
    collaborationTeamName,
    effectiveAgentId,
    teamModeIntent,
    currentTaskAgentName,
    setSelectedCollaboratorIds,
  });

  return {
    hasPersistedCollaboration,
    allTaskCollaboratorAgents,
    collaborationMentionMembers,
    selectedCollaboratorIds,
    teamModeIntent,
    groupTaskStrategy,
    setGroupTaskStrategy,
    humanInviteDialogOpen,
    setHumanInviteDialogOpen,
    setHumanInviteRoomId,
    promoteGroupDialogOpen,
    setPromoteGroupDialogOpen,
    selectedCollaborators,
    coworkCollaborationProfiles,
    applyTaskCollaboratorPreset,
    handleWelcomeTeamLoaded,
    membershipNotice,
    setMembershipNotice,
    handleSelectedCollaboratorIdsChange,
    handleTeamModeIntentChange,
    collaborationRoster,
    collaborationEnabled,
    visibleCollaborationRoster,
    messageAgentRoster,
    visibleCollaborationEnabled,
    isGroupConversation,
    collaborationRosterSeats,
    setGroupPerspectiveAgentId,
    groupPerspectiveAgentIds,
    mainPerspectiveAgentId,
    perspectiveDisplayAgent,
    perspectiveComposerAgent,
    collaborationTeamName,
    currentInviteActor,
    currentRoomParticipant,
    canManageHumanInvites,
    canWriteConversation,
    realtimeRoomParticipant,
    realtimeParticipantId,
    realtimeParticipantName,
    replyTarget,
    setReplyTarget,
    projectCapabilityAction,
    canPromoteGroupToProject,
    collaborationContext,
    collaborationRoomMemberPayload,
    resolvedHumanInviteRoomId,
    ensureHumanInviteRoom,
    handleOpenHumanInvite,
  };
}
