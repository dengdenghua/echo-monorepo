import { useI18nContext } from "@/core/i18n/context";
import { roomActionCopy } from "@/core/i18n/locales/room-actions";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";

import type { ProjectFullState } from "@/components/workspace/agent-workbench-panel/project-os-tab";
import type { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { detachGroupProjectCapability } from "@/components/workspace/realtime/group-project-capability";
import type { TeamMode } from "@/components/workspace/team-mode-picker";
import type {
  CoworkMessageProjectActionInput,
  CoworkRoomEntityRef,
  CoworkRoomMessage,
  useApplyCollabRoomMessageProjectAction,
  useEnsureCollabRoom,
  usePostCollabRoomMessage,
} from "@/core/cowork";
import type { useDetachProjectFromGroup } from "@/core/projects/hooks";

import type {
  BoundProjectQuery,
  CollabSessionQuery,
  RealtimeTranslations,
  StateSetter,
} from "./realtime-page-types";
import type { useHumanInviteRoom } from "./use-collaboration-roster";
import type { WorkbenchSurfaceSetters } from "./use-workbench-surface";

type BoundProjectState = ProjectFullState | null | undefined;


/** Opens the workbench's project tab, optionally focusing one project entity. */
export function useProjectWorkbenchOpener({
  boundProjectState,
  closeSpecialUtilityPanels,
  setArtifactsOpen,
  setShowResearch,
  setShowAgentPlan,
  setShowResearchHistory,
  setAgentWorkbenchManuallyOpened,
  setAgentWorkbenchTab,
  setAgentWorkbenchTabTouched,
}: WorkbenchSurfaceSetters & { boundProjectState: BoundProjectState }) {
  return useCallback(
    (entity?: CoworkRoomEntityRef) => {
      closeSpecialUtilityPanels();
      setArtifactsOpen(false);
      setShowAgentPlan(false);
      setShowResearchHistory(false);
      setShowResearch(false);

      setAgentWorkbenchManuallyOpened(true);
      setAgentWorkbenchTab("project");
      setAgentWorkbenchTabTouched(true);
      if (entity && typeof window !== "undefined") {
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent("echo:project-entity-focus", {
              detail: {
                ...entity,
                project_id: entity.project_id ?? boundProjectState?.project.id,
              },
            }),
          );
        }, 0);
      }
    },
    [
      boundProjectState?.project.id,
      closeSpecialUtilityPanels,
      setAgentWorkbenchManuallyOpened,
      setAgentWorkbenchTab,
      setAgentWorkbenchTabTouched,
      setArtifactsOpen,
      setShowAgentPlan,
      setShowResearch,
      setShowResearchHistory,
    ],
  );
}

/** Detaches the bound project from this group after explicit confirmation. */
export function useProjectCapabilityDetach({
  threadId,
  isNewThread,
  t,
  boundProjectQuery,
  boundProjectState,
  canManageHumanInvites,
  confirmProjectDetach,
  detachProjectFromGroupMutation,
  setAgentWorkbenchTab,
  setAgentWorkbenchManuallyOpened,
}: {
  threadId: string;
  isNewThread: boolean;
  t: RealtimeTranslations;
  boundProjectQuery: BoundProjectQuery;
  boundProjectState: BoundProjectState;
  canManageHumanInvites: boolean;
  confirmProjectDetach: ReturnType<typeof useConfirmDialog>["confirm"];
  detachProjectFromGroupMutation: ReturnType<typeof useDetachProjectFromGroup>;
  setAgentWorkbenchTab: WorkbenchSurfaceSetters["setAgentWorkbenchTab"];
  setAgentWorkbenchManuallyOpened: StateSetter<boolean>;
}) {
  return useCallback(async () => {
    if (!boundProjectState || !canManageHumanInvites || isNewThread) return;
    const expectedProjectId = boundProjectState.project.id;
    const confirmed = await confirmProjectDetach({
      title: t.projectCapability.detachConfirmTitle,
      description: t.projectCapability.detachConfirmDescription,
      confirmLabel: t.projectCapability.detachConfirmAction,
      destructive: true,
    });
    if (!confirmed) return;

    const outcome = await detachGroupProjectCapability({
      expectedProjectId,
      requestDetach: ({ force, expectedProjectId: guardedProjectId }) =>
        detachProjectFromGroupMutation.mutateAsync({
          threadId,
          expectedProjectId: guardedProjectId,
          force,
        }),
      confirmForce: () =>
        confirmProjectDetach({
          title: t.projectCapability.forceDetachConfirmTitle,
          description: t.projectCapability.forceDetachConfirmDescription,
          confirmLabel: t.projectCapability.forceDetachConfirmAction,
          destructive: true,
        }),
    });
    if (outcome === "cancelled") {
      toast.info(t.projectCapability.detachCancelled);
      return;
    }
    if (outcome === "binding-changed") {
      toast.error(t.projectCapability.detachBindingChanged);
      return;
    }
    if (outcome === "failed") {
      toast.error(t.projectCapability.detachFailed);
      return;
    }

    await boundProjectQuery.refetch().catch(() => undefined);
    setAgentWorkbenchTab("agent");
    setAgentWorkbenchManuallyOpened(false);

    toast.success(t.projectCapability.detached);
  }, [
    boundProjectQuery,
    boundProjectState,
    canManageHumanInvites,
    confirmProjectDetach,
    detachProjectFromGroupMutation,
    isNewThread,
    setAgentWorkbenchManuallyOpened,
    setAgentWorkbenchTab,
    t.projectCapability,
    threadId,
  ]);
}

interface ProjectMessageActionsInput {
  threadId: string;
  isNewThread: boolean;
  boundProjectQuery: BoundProjectQuery;
  boundProjectState: BoundProjectState;
  collabSessionQuery: CollabSessionQuery;
  currentInviteActor: string;
  currentRoomParticipant: { display_name?: string } | undefined;
  collaborationRoomMemberPayload: ReturnType<
    typeof useHumanInviteRoom
  >["collaborationRoomMemberPayload"];
  collaborationTeamName: string;
  effectiveAgentId: string;
  teamModeIntent: TeamMode;
  ensureCollabRoomMutation: ReturnType<typeof useEnsureCollabRoom>;
  postCollabRoomMessageMutation: ReturnType<typeof usePostCollabRoomMessage>;
  applyRoomMessageProjectActionMutation: ReturnType<
    typeof useApplyCollabRoomMessageProjectAction
  >;
  openProjectWorkbenchForEntity: (entity?: CoworkRoomEntityRef) => void;
}

/**
 * Message → project actions (link milestone, create item, record decision,
 * publish artifact) offered on thread messages of a project group.
 */
export function useProjectMessageActions({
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
}: ProjectMessageActionsInput) {
  const copy = roomActionCopy(useI18nContext().locale);
  const projectMilestoneOptions = useMemo(
    () =>
      (boundProjectState?.milestones ?? []).map((milestone) => ({
        id: milestone.id,
        name: milestone.name,
        status: milestone.status,
      })),
    [boundProjectState?.milestones],
  );
  const defaultProjectMilestoneId = useMemo(() => {
    if (!boundProjectState) return undefined;
    return (
      boundProjectState.project.current_ms ??
      boundProjectState.milestones.find(
        (milestone) => milestone.status !== "done",
      )?.id ??
      boundProjectState.milestones[0]?.id
    );
  }, [boundProjectState]);
  const roomMessageMetadataBySourceId = useMemo(() => {
    const metadataById: Record<string, CoworkRoomMessage["metadata"]> = {};
    for (const message of collabSessionQuery.data?.room_messages ?? []) {
      const sourceId = message.metadata?.source_message_id;
      if (sourceId) metadataById[sourceId] = message.metadata;
    }
    return metadataById;
  }, [collabSessionQuery.data?.room_messages]);
  const handleThreadMessageProjectAction = useCallback(
    async (
      input: CoworkMessageProjectActionInput,
      message: CoworkRoomMessage,
    ) => {
      const project = boundProjectState?.project;
      if (!project) throw new Error(copy.unbound);
      if (isNewThread || !threadId || threadId === "new") {
        throw new Error(copy.createGroup);
      }

      if (!collabSessionQuery.data?.room_id) {
        await ensureCollabRoomMutation.mutateAsync({
          threadId,
          input: {
            id: `collab-${threadId}`,
            name: collaborationTeamName,
            members: collaborationRoomMemberPayload,
            leaderId:
              collaborationRoomMemberPayload[0]?.name ?? effectiveAgentId,
            mode: teamModeIntent,
          },
        });
      }

      const sourceMessageId = message.metadata?.source_message_id ??
        `thread:${threadId}:${message.seq}`;
      const sameSource = (item: CoworkRoomMessage) =>
        item.metadata?.source_message_id === sourceMessageId;
      // The live thread can render a teammate's message before the room
      // query catches up. Resolve its canonical sequence before posting a
      // new mirror. Never re-author the teammate's message as this actor.
      const existingMessage =
        collabSessionQuery.data?.room_messages.find(sameSource) ??
        (await collabSessionQuery.refetch({ throwOnError: true })).data?.room_messages.find(sameSource);
      const posted = existingMessage ? { message: existingMessage, seq: existingMessage.seq } : await postCollabRoomMessageMutation.mutateAsync({
        threadId,
        input: {
          text: message.text.trim() || copy.message,
          participant_id: currentInviteActor,
          display_name: currentRoomParticipant?.display_name || currentInviteActor,
          source_message_id: sourceMessageId,
        },
      });
      const messageSeq = posted.message?.seq ?? posted.seq;
      const normalizedInput: CoworkMessageProjectActionInput = {
        ...input,
        project_id: project.id,
        ...(input.action === "publish_artifact"
          ? {
              artifact: {
                ...(input.artifact ?? {}),
                source_message_seq: messageSeq,
              },
            }
          : {}),
      };
      const response = await applyRoomMessageProjectActionMutation.mutateAsync({
        threadId,
        messageSeq,
        input: normalizedInput,
      });
      await boundProjectQuery.refetch();
      openProjectWorkbenchForEntity(response.target);
      toast.success(
        response.replayed
          ? copy.exists
          : copy[input.action],
      );
    },
    [
      copy,
      applyRoomMessageProjectActionMutation,
      boundProjectQuery,
      boundProjectState?.project,
      collabSessionQuery.data?.room_id,
      collabSessionQuery.data?.room_messages,
      collabSessionQuery.refetch,
      currentInviteActor,
      currentRoomParticipant?.display_name,
      collaborationRoomMemberPayload,
      collaborationTeamName,
      effectiveAgentId,
      ensureCollabRoomMutation,
      isNewThread,
      openProjectWorkbenchForEntity,
      postCollabRoomMessageMutation,
      teamModeIntent,
      threadId,
    ],
  );
  const projectMessageActions = useMemo(
    () =>
      boundProjectState
        ? {
            threadId,
            projectId: boundProjectState.project.id,
            milestones: projectMilestoneOptions,
            defaultMilestoneId: defaultProjectMilestoneId,
            messageMetadataBySourceId: roomMessageMetadataBySourceId,
            onActionRequest: handleThreadMessageProjectAction,
            onActionError: (error: Error) => {
              toast.error(error.message || copy.failed);
            },
          }
        : undefined,
    [
      copy,
      boundProjectState,
      defaultProjectMilestoneId,
      handleThreadMessageProjectAction,
      projectMilestoneOptions,
      roomMessageMetadataBySourceId,
      threadId,
    ],
  );
  return { projectMilestoneOptions, defaultProjectMilestoneId, projectMessageActions };
}

/** Reply / @-mention / project actions on room messages in the timeline. */
export function useRoomTimelineMessageActions({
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
}: {
  threadId: string;
  canWriteConversation: boolean;
  boundProjectQuery: BoundProjectQuery;
  boundProjectState: BoundProjectState;
  collabSessionQuery: CollabSessionQuery;
  projectMilestoneOptions: ReturnType<
    typeof useProjectMessageActions
  >["projectMilestoneOptions"];
  defaultProjectMilestoneId: string | undefined;
  openProjectWorkbenchForEntity: (entity?: CoworkRoomEntityRef) => void;
  setReplyTarget: StateSetter<CoworkRoomMessage | null>;
  setComposerSeed: StateSetter<string>;
}) {
  const copy = roomActionCopy(useI18nContext().locale);
  return useMemo(
    () => ({
      disabled: !canWriteConversation,
      onReply: (message: CoworkRoomMessage) => {
        setReplyTarget(message);
        const quoted = message.text.replace(/\s+/g, " ").trim().slice(0, 160);
        setComposerSeed(`> ${quoted}\n\n`);
      },
      onMentionAuthor: (message: CoworkRoomMessage) => {
        const member = collabSessionQuery.data?.roster.find(
          (candidate) => candidate.id === message.participant_id,
        );
        const mention =
          member && member.kind !== "human" && message.participant_id
            ? `@agent:${message.participant_id}`
            : `@${message.display_name || message.participant_id || copy.member}`;
        setComposerSeed(`${mention} `);
      },
      ...(boundProjectState
        ? {
            threadId,
            projectId: boundProjectState.project.id,
            milestones: projectMilestoneOptions,
            defaultMilestoneId: defaultProjectMilestoneId,
            onActionApplied: (
              response: { target?: CoworkRoomEntityRef } | undefined,
              input: CoworkMessageProjectActionInput,
            ) => {
              void boundProjectQuery.refetch();
              if (response?.target) {
                openProjectWorkbenchForEntity(response.target);
              }
              toast.success(copy[input.action]);
            },
            onActionError: (error: Error) => {
              toast.error(error.message || copy.failed);
            },
          }
        : {}),
    }),
    [
      copy,
      boundProjectQuery,
      boundProjectState,
      collabSessionQuery.data?.roster,
      canWriteConversation,
      defaultProjectMilestoneId,
      openProjectWorkbenchForEntity,
      projectMilestoneOptions,
      setComposerSeed,
      setReplyTarget,
      threadId,
    ],
  );
}
