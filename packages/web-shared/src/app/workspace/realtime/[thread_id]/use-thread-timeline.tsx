import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import { toast } from "sonner";

import {
  CoworkRoomTimelineEntry,
  dedupeCoworkRoomMessages,
} from "@/components/workspace/collab";
import type { MessageListTimelineEntry } from "@/components/workspace/messages";
import type { SessionContextStatus } from "@/components/workspace/session-status-sections";
import { ModelSwitchTimelineEntry } from "@/components/workspace/messages/model-switch-timeline-entry";
import type { Message } from "@/core/api/types";
import type { CoworkRoomEntityRef } from "@/core/cowork";
import { useI18n } from "@/core/i18n/hooks";
import { sessionStatusCopy } from "@/core/i18n/locales/session-status";
import {
  resolveKeepRecentTurnsForWindow,
  resolveModelContextWindow,
} from "@/core/models/context-window";
import type { useModels } from "@/core/models/hooks";
import type { Model } from "@/core/models/types";
import {
  loadModelSwitchEvents,
  recordModelSwitchEvent,
  type ModelSwitchEvent,
} from "@/core/threads/model-switch-events";

import { engineContextUsage } from "@/core/threads/engine-token-usage";

import {
  estimateCurrentContextTokens,
  useThreadContextSegments,
  type CompactableThread,
} from "./page-utils";
import type {
  CollabSessionQuery,
  RealtimeThread,
  RealtimeTranslations,
} from "./realtime-page-types";

/** Model switches recorded in this thread, rendered as timeline separators. */
export function useModelSwitchTimeline({
  threadId,
  isNewThread,
  messageCount,
}: {
  threadId: string;
  isNewThread: boolean;
  messageCount: number;
}) {
  const [modelSwitchTimeline, setModelSwitchTimeline] = useState<{
    threadId: string;
    events: ModelSwitchEvent[];
  }>(() => ({
    threadId,
    events: loadModelSwitchEvents(threadId),
  }));
  useEffect(() => {
    setModelSwitchTimeline({
      threadId,
      events: loadModelSwitchEvents(threadId),
    });
  }, [threadId]);
  const modelSwitchTimelineEntries = useMemo<MessageListTimelineEntry[]>(() => {
    const visibleEvents =
      modelSwitchTimeline.threadId === threadId
        ? modelSwitchTimeline.events
        : [];
    return visibleEvents.map((event) => ({
      id: event.id,
      createdAt: event.createdAt,
      content: <ModelSwitchTimelineEntry modelName={event.modelName} />,
    }));
  }, [modelSwitchTimeline, threadId]);
  const handleModelSwitchNotice = useCallback(
    (modelName: string) => {
      if (
        isNewThread ||
        !threadId ||
        threadId === "new" ||
        messageCount === 0
      ) {
        return;
      }
      setModelSwitchTimeline((current) => {
        const currentEvents =
          current.threadId === threadId
            ? current.events
            : loadModelSwitchEvents(threadId);
        return {
          threadId,
          events: recordModelSwitchEvent(threadId, currentEvents, {
            modelName,
            afterMessageCount: messageCount,
          }),
        };
      });
    },
    [isNewThread, messageCount, threadId],
  );
  return { modelSwitchTimelineEntries, handleModelSwitchNotice };
}

/** Linked-room messages and model switches interleaved into the conversation. */
export function useConversationTimelineEntries({
  collabSessionQuery,
  loadedItemIds,
  messages,
  currentInviteActor,
  roomTimelineMessageActions,
  openProjectWorkbenchForEntity,
  modelSwitchTimelineEntries,
}: {
  collabSessionQuery: CollabSessionQuery;
  loadedItemIds: string[] | undefined;
  messages: Message[];
  currentInviteActor: string;
  roomTimelineMessageActions: ComponentProps<
    typeof CoworkRoomTimelineEntry
  >["messageActions"];
  openProjectWorkbenchForEntity: (entity?: CoworkRoomEntityRef) => void;
  modelSwitchTimelineEntries: MessageListTimelineEntry[];
}) {
  const visibleRoomMessages = useMemo(
    () =>
      dedupeCoworkRoomMessages(
        collabSessionQuery.data?.room_messages ?? [],
        loadedItemIds ?? messages.map(message => message.id).filter((id): id is string => Boolean(id)),
      ),
    [collabSessionQuery.data?.room_messages, loadedItemIds, messages],
  );
  const roomTimelineEntries = useMemo(
    () =>
      visibleRoomMessages.map((message) => ({
        id: `${message.room_id ?? collabSessionQuery.data?.room_id ?? "room"}:${message.seq}`,
        createdAt: message.ts,
        content: (
          <CoworkRoomTimelineEntry
            message={message}
            participants={collabSessionQuery.data?.room_participants ?? []}
            currentParticipantId={currentInviteActor}
            messageActions={roomTimelineMessageActions}
            onEntityClick={openProjectWorkbenchForEntity}
            className="my-1"
          />
        ),
      })),
    [
      collabSessionQuery.data?.room_id,
      collabSessionQuery.data?.room_participants,
      currentInviteActor,
      openProjectWorkbenchForEntity,
      roomTimelineMessageActions,
      visibleRoomMessages,
    ],
  );
  return useMemo<MessageListTimelineEntry[]>(
    () => [...roomTimelineEntries, ...modelSwitchTimelineEntries], [modelSwitchTimelineEntries, roomTimelineEntries],
  );
}

/** Context-window size, usage estimate, segments and manual compaction. */
export function useContextWindow({
  threadId,
  isNewThread,
  thread,
  models,
  modelName,
  t,
}: {
  threadId: string;
  /** A pending id the server has not created yet; nothing to measure. */
  isNewThread: boolean;
  thread: RealtimeThread;
  models: ReturnType<typeof useModels>["models"];
  modelName: string | undefined;
  t: RealtimeTranslations;
}) {
  const [isCompressingContext, setIsCompressingContext] = useState(false);
  const queryClient = useQueryClient();
  const isExplicitModel = Boolean(modelName && modelName !== "auto");
  const selectedModel = useMemo<Model | undefined>(() => {
    const matchFromList = (list: Model[]) =>
      list.find(
        (model) =>
          model.selection_id === modelName ||
          model.name === modelName ||
          model.id === modelName ||
          model.model === modelName,
      );
    const customMatch = matchFromList(models);
    if (customMatch) return customMatch;
    if (isExplicitModel && modelName) {
      for (const prefix of [
        ["coder", "codex"],
        ["dsh-models"],
        ["antigravity-models"],
        ["codebuddy-models"],
      ]) {
        const queries = queryClient.getQueriesData<Model[] | { models?: Model[] }>({
          queryKey: prefix,
        });
        for (const [, data] of queries) {
          const list = Array.isArray(data)
            ? data
            : Array.isArray(data?.models)
              ? data.models
              : [];
          const engineMatch = matchFromList(list);
          if (engineMatch) return engineMatch;
        }
      }
      return { id: modelName, name: modelName, model: modelName, display_name: modelName };
    }
    return models[0];
  }, [isExplicitModel, modelName, models, queryClient]);
  const compressCopy = sessionStatusCopy(useI18n().locale);
  // Codex reports how full its window really is; that beats any estimate.
  const engineUsage = useMemo(() => engineContextUsage(thread.tokenUsage), [thread.tokenUsage]);
  const {
    segments: itemizedSegments,
    localSegments,
    measured: breakdownMeasured,
    activeModel: breakdownActiveModel,
    contextWindow: breakdownContextWindow,
    autoCompactTokens: breakdownAutoCompactTokens,
    keepRecentTurns: breakdownKeepRecentTurns,
  } = useThreadContextSegments(
    isNewThread ? null : threadId,
    thread.messages,
    thread.lastTurnStatus,
    t,
  );
  const breakdownMatchesSelection = useMemo(() => {
    if (!isExplicitModel) return true;
    if (!breakdownActiveModel || !selectedModel) return false;
    const probe = breakdownActiveModel.trim().toLowerCase();
    return [
      selectedModel.selection_id,
      selectedModel.name,
      selectedModel.id,
      selectedModel.model,
    ].some((v) => typeof v === "string" && v.trim().toLowerCase() === probe);
  }, [breakdownActiveModel, isExplicitModel, selectedModel]);
  const engineMatchesSelection =
    !isExplicitModel || !breakdownActiveModel || breakdownMatchesSelection;
  const maxContextTokens = useMemo(
    () =>
      (engineMatchesSelection ? engineUsage?.contextWindow : null) ??
      (breakdownMatchesSelection ? breakdownContextWindow : null) ??
      resolveModelContextWindow(selectedModel),
    [
      breakdownContextWindow,
      breakdownMatchesSelection,
      engineMatchesSelection,
      engineUsage,
      selectedModel,
    ],
  );
  const keepRecentTurns = useMemo(
    () =>
      (breakdownMatchesSelection ? breakdownKeepRecentTurns : null) ??
      resolveKeepRecentTurnsForWindow(maxContextTokens),
    [breakdownKeepRecentTurns, breakdownMatchesSelection, maxContextTokens],
  );
  const autoCompactTokens = useMemo(
    () =>
      (breakdownMatchesSelection ? breakdownAutoCompactTokens : null) ??
      Math.round(maxContextTokens * 0.9),
    [breakdownAutoCompactTokens, breakdownMatchesSelection, maxContextTokens],
  );
  const contextMeasured = breakdownMeasured || engineUsage !== null;
  const authoritativeTotal = useMemo(() => {
    if (engineUsage) return engineUsage.contextTokens;
    if (breakdownMeasured) {
      return itemizedSegments.reduce((sum, segment) => sum + segment.tokens, 0);
    }
    return null;
  }, [breakdownMeasured, engineUsage, itemizedSegments]);
  // Fit the itemized estimate inside the engine's total; the rest is the
  // engine's own instructions and tools.
  const contextSegments = useMemo(() => {
    if (authoritativeTotal === null || authoritativeTotal <= 0) {
      return itemizedSegments;
    }
    const baseSegments =
      itemizedSegments.length > 1
        ? itemizedSegments
        : localSegments.length > 0
          ? localSegments
          : itemizedSegments;
    const itemized = baseSegments.reduce((sum, segment) => sum + segment.tokens, 0);
    const scale = itemized > authoritativeTotal ? authoritativeTotal / itemized : 1;
    const fitted = baseSegments.map((segment) => ({
      ...segment,
      tokens: Math.round(segment.tokens * scale),
    }));
    const rest =
      authoritativeTotal - fitted.reduce((sum, segment) => sum + segment.tokens, 0);
    return rest > 0
      ? [
          ...fitted,
          {
            label: compressCopy.engineContext,
            tokens: rest,
            color: "bg-muted-foreground/50",
          },
        ]
      : fitted;
  }, [authoritativeTotal, compressCopy.engineContext, itemizedSegments, localSegments]);
  const turnCount = useMemo(() => thread.messages.filter((message) => message.type === "human").length, [thread.messages]);
  // The visible-message estimate misses the system prompt and tools; a
  // measured breakdown counts them, so the total never trails its own bar.
  const contextTokens = useMemo(
    () =>
      authoritativeTotal ??
      Math.max(
        estimateCurrentContextTokens(thread.messages),
        contextSegments.reduce((sum, segment) => sum + segment.tokens, 0),
      ),
    [authoritativeTotal, contextSegments, thread.messages],
  );
  // "auto" (or nothing) routes per turn, so no single model name is true.
  const modelLabel =
    !modelName || modelName === "auto"
      ? null
      : (models.find((model) => model.selection_id === modelName || model.name === modelName || model.id === modelName)?.display_name ?? modelName);
  const compactThread = (thread as typeof thread & CompactableThread).compact;
  const handleCompressContext = useCallback(async () => {
    if (!compactThread || isCompressingContext) {
      if (!compactThread) {
        toast.error(compressCopy.compressUnavailable);
      }
      return;
    }
    setIsCompressingContext(true);
    try {
      const usagePct =
        maxContextTokens > 0
          ? Math.round((contextTokens / maxContextTokens) * 100)
          : 0;
      const result = await compactThread({ force: usagePct >= 50 });
      if (result.compacted) {
        const formatTok = (n: number) =>
          n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}`;
        const savings =
          result.beforeTokens != null && result.afterTokens != null
            ? `${formatTok(result.beforeTokens)} → ${formatTok(result.afterTokens)}${result.supersededCount ? ` (${result.supersededCount} turns)` : ""}`
            : undefined;
        toast.success(
          t.contextCompressor?.autoCompressed ?? "Context compressed",
          savings ? { description: savings } : undefined,
        );
        return;
      }
      const kept =
        result.keepRecent != null && result.turnCount != null
          ? compressCopy.tooFewTurns(result.turnCount, result.keepRecent)
          : compressCopy.nothingToCompress;
      toast.message(
        t.contextCompressor?.compressContext ?? "Compress context",
        {
          description:
            result.reason === "below_keep_recent"
              ? kept
              : (result.reason ?? kept),
        },
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : compressCopy.compressFailed,
      );
    } finally {
      setIsCompressingContext(false);
    }
  }, [
    compactThread,
    compressCopy,
    contextTokens,
    isCompressingContext,
    maxContextTokens,
    t.contextCompressor,
  ]);
  // The header status menu's 上下文 section, as one stable object.
  const sessionContext = useMemo<SessionContextStatus>(
    () => ({
      contextTokens,
      maxContextTokens,
      contextSegments,
      isCompressingContext,
      onCompressContext: handleCompressContext,
      modelLabel,
      turnCount,
      measured: contextMeasured,
      keepRecentTurns,
      autoCompactTokens,
    }),
    [
      autoCompactTokens,
      contextMeasured,
      contextSegments,
      contextTokens,
      handleCompressContext,
      isCompressingContext,
      keepRecentTurns,
      maxContextTokens,
      modelLabel,
      turnCount,
    ],
  );
  return {
    isCompressingContext,
    maxContextTokens,
    contextTokens,
    contextSegments,
    sessionContext,
    handleCompressContext,
  };
}
