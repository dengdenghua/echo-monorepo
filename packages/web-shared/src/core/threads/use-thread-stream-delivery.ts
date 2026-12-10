import { objectLike } from "@/core/utils/guards";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { getAPIClient } from "@/core/api";
import { ensureCollabRoom, replaceCoworkRoster } from "@/core/cowork/api";
import { coderQueryKeys, type CoderModelProfile } from "@/core/coder/api";
import { useI18n } from "@/core/i18n/hooks";
import {
  permissionRuntimeConfig,
  type ApprovalPolicy,
  type SandboxPolicy,
} from "@/core/permissions";
import type { UseRealtimeThreadValue } from "@/core/realtime";
import { executionEnginePreference } from "@/core/realtime/execution-policy";
import { getStreamErrorMessage } from "@/core/threads/errors";
import type { AgentThreadState } from "@/core/threads/types";
import type { PromptInputMessage } from "@/core/uploads";

import {
  extractImageFiles,
  fallbackFileAttachmentsAsync,
  uploadPromptInputFiles,
} from "./attachment-upload";
import { parseCodexComposerModeMarker } from "./codex-composer-mode";
import {
  acknowledgedClientMessageIds,
  dispatchNewConfirmedMessages,
  mergeOptimisticHumanMessages,
  newClientMessageId,
  optimisticMessageReducer,
  type OptimisticMessageAction,
  type PendingOutboundMessage,
  RETRY_PENDING_MESSAGE_EVENT,
} from "./optimistic-messages";
import { buildOutboundMetadataContext } from "./outbound-context";
import { STEER_RECEIPT_EVENT } from "./task-interaction";

export interface ThreadEpoch {
  threadId: string;
  generation: number;
}

export interface ScopedValue<T> extends ThreadEpoch {
  value: T;
}

export interface ScopedOptimisticMessages extends ThreadEpoch {
  messages: PendingOutboundMessage[];
}

export function isSameThreadEpoch(
  left: ThreadEpoch,
  right: ThreadEpoch,
): boolean {
  return (
    left.threadId === right.threadId && left.generation === right.generation
  );
}

export type SendMessageFn = (
  threadId: string,
  message: PromptInputMessage,
  ...args: unknown[]
) => void;

export interface UseThreadStreamDeliveryArgs {
  threadId: string;
  threadEpoch: ThreadEpoch;
  isCurrentThreadEpoch: (epoch: ThreadEpoch) => boolean;
  readyForMutations: boolean;
  isLoading: boolean;
  runningTurnId: string | undefined;
  queuesGroup: boolean;
  mapped: AgentThreadState;
  model?: string;
  modelControlCache: QueryClient | undefined;
  modelControlPrincipal: string;
  context?: unknown;
  permissionRuntime: ReturnType<typeof permissionRuntimeConfig>;
  effectiveApprovalPolicy: ApprovalPolicy;
  effectiveSandboxPolicy: SandboxPolicy;
  startTurn: UseRealtimeThreadValue["startTurn"];
  steer: UseRealtimeThreadValue["steer"];
}

export function useThreadStreamDelivery(args: UseThreadStreamDeliveryArgs) {
  const {
    threadId,
    threadEpoch,
    isCurrentThreadEpoch,
    readyForMutations,
    isLoading,
    runningTurnId,
    queuesGroup,
    mapped,
    model,
    modelControlCache,
    modelControlPrincipal,
    context,
    permissionRuntime,
    effectiveApprovalPolicy,
    effectiveSandboxPolicy,
    startTurn,
    steer,
  } = args;

  const { t } = useI18n();
  const [uploadingState, setUploadingState] = useState<ScopedValue<boolean>>(
    () => ({ ...threadEpoch, value: false }),
  );
  const [sendErrorState, setSendErrorState] = useState<
    ScopedValue<string | null>
  >(() => ({ ...threadEpoch, value: null }));
  const [optimisticState, setOptimisticState] =
    useState<ScopedOptimisticMessages>(() => ({
      ...threadEpoch,
      messages: [],
    }));
  const isUploading = isSameThreadEpoch(uploadingState, threadEpoch)
    ? uploadingState.value
    : false;
  const sendError = isSameThreadEpoch(sendErrorState, threadEpoch)
    ? sendErrorState.value
    : null;
  const pendingOutboundMessages = useMemo(
    () =>
      isSameThreadEpoch(optimisticState, threadEpoch)
        ? optimisticState.messages
        : [],
    [optimisticState, threadEpoch],
  );
  const pendingOutboundRef = useRef<ScopedOptimisticMessages>({
    ...threadEpoch,
    messages: pendingOutboundMessages,
  });
  pendingOutboundRef.current = {
    ...threadEpoch,
    messages: pendingOutboundMessages,
  };

  const setUploadingForEpoch = useCallback(
    (epoch: ThreadEpoch, value: boolean) => {
      if (!isCurrentThreadEpoch(epoch)) return;
      setUploadingState((current) => {
        if (!isCurrentThreadEpoch(epoch)) return current;
        return isSameThreadEpoch(current, epoch) && current.value === value
          ? current
          : { ...epoch, value };
      });
    },
    [isCurrentThreadEpoch],
  );
  const setSendErrorForEpoch = useCallback(
    (epoch: ThreadEpoch, value: string | null) => {
      if (!isCurrentThreadEpoch(epoch)) return;
      setSendErrorState((current) => {
        if (!isCurrentThreadEpoch(epoch)) return current;
        return isSameThreadEpoch(current, epoch) && current.value === value
          ? current
          : { ...epoch, value };
      });
    },
    [isCurrentThreadEpoch],
  );
  const updateOptimisticMessages = useCallback(
    (epoch: ThreadEpoch, action: OptimisticMessageAction) => {
      if (!isCurrentThreadEpoch(epoch)) return;
      // Keep an eager mirror so two submits in the same render frame cannot
      // both believe they are the first unacknowledged turn/start.
      const current = pendingOutboundRef.current;
      const base = isSameThreadEpoch(current, epoch) ? current.messages : [];
      const messages = optimisticMessageReducer(base, action);
      pendingOutboundRef.current = { ...epoch, messages };
      setOptimisticState((previous) => {
        if (!isCurrentThreadEpoch(epoch)) return previous;
        const previousMessages = isSameThreadEpoch(previous, epoch)
          ? previous.messages
          : [];
        const nextMessages = optimisticMessageReducer(previousMessages, action);
        if (
          isSameThreadEpoch(previous, epoch) &&
          nextMessages === previous.messages
        ) {
          return previous;
        }
        return { ...epoch, messages: nextMessages };
      });
    },
    [isCurrentThreadEpoch],
  );

  // Purge stale send-failure/upload/optimistic state on thread change.
  useEffect(() => {
    setSendErrorForEpoch(threadEpoch, null);
    setUploadingForEpoch(threadEpoch, false);
    updateOptimisticMessages(threadEpoch, { type: "reset" });
  }, [
    setSendErrorForEpoch,
    setUploadingForEpoch,
    threadEpoch,
    updateOptimisticMessages,
  ]);

  // Clear transport failure banner only after both layers are authoritative again.
  useEffect(() => {
    if (readyForMutations) {
      setSendErrorForEpoch(threadEpoch, null);
    }
  }, [readyForMutations, setSendErrorForEpoch, threadEpoch]);

  const transportReady = readyForMutations;
  useEffect(() => {
    if (!transportReady) {
      updateOptimisticMessages(threadEpoch, {
        type: "transport-ready",
        ready: false,
      });
    }
  }, [threadEpoch, transportReady, updateOptimisticMessages]);

  const acknowledgedOutboundIds = useMemo(
    () => acknowledgedClientMessageIds(mapped.messages),
    [mapped.messages],
  );
  const confirmedTrackerRef = useRef({ threadEpoch, ids: new Set<string>() });
  useEffect(() => {
    if (
      dispatchNewConfirmedMessages(
        confirmedTrackerRef.current,
        threadEpoch,
        threadId,
        acknowledgedOutboundIds,
      )
    ) {
      updateOptimisticMessages(threadEpoch, {
        type: "acknowledge",
        clientMessageIds: acknowledgedOutboundIds,
      });
    }
  }, [
    acknowledgedOutboundIds,
    threadEpoch,
    threadId,
    updateOptimisticMessages,
  ]);

  const visibleMessages = useMemo(
    () =>
      mergeOptimisticHumanMessages(mapped.messages, pendingOutboundMessages),
    [mapped.messages, pendingOutboundMessages],
  );

  const isAwaitingTurnStart = pendingOutboundMessages.some(
    (message) =>
      message.intent === "start" && message.deliveryState === "sending",
  );

  const inFlightDeliveriesRef = useRef<Set<string>>(new Set());

  const deliverOutbound = useCallback(
    (outbound: PendingOutboundMessage) => {
      const deliveryEpoch = threadEpoch;
      if (!isCurrentThreadEpoch(deliveryEpoch)) return;
      if (inFlightDeliveriesRef.current.has(outbound.clientMessageId)) return;
      inFlightDeliveriesRef.current.add(outbound.clientMessageId);
      const rawText = outbound.message.text.trim();
      const parsedComposerMode = parseCodexComposerModeMarker(rawText);
      const text = parsedComposerMode.text.trim();
      const files = outbound.message.files;
      const hasFileUploads = files.length > 0;
      updateOptimisticMessages(deliveryEpoch, {
        type: "set-delivery",
        clientMessageId: outbound.clientMessageId,
        deliveryState: "sending",
      });
      void (async () => {
        try {
          if (!isCurrentThreadEpoch(deliveryEpoch)) return;
          setSendErrorForEpoch(deliveryEpoch, null);
          if (outbound.intent === "steer") {
            if (!runningTurnId || runningTurnId !== outbound.targetTurnId) {
              throw new Error(t.conversation.steeringTurnUnavailable);
            }
            if (files.length > 0) {
              throw new Error(
                "Files cannot be added while the current task is running; send a text correction or stop first.",
              );
            }
            if (!isCurrentThreadEpoch(deliveryEpoch)) return;
            await steer({ input: text, itemId: outbound.clientMessageId });
            if (!isCurrentThreadEpoch(deliveryEpoch)) return;
            window.dispatchEvent(
              new CustomEvent(STEER_RECEIPT_EVENT, {
                detail: {
                  threadId: outbound.threadId,
                  clientMessageId: outbound.clientMessageId,
                },
              }),
            );
            return;
          }
          if (isLoading && !queuesGroup) {
            throw new Error(t.conversation.previousMessagePending);
          }
          setUploadingForEpoch(deliveryEpoch, hasFileUploads);
          try {
            const attachments =
              outbound.threadId && outbound.threadId !== "new"
                ? await uploadPromptInputFiles(outbound.threadId, files)
                : await fallbackFileAttachmentsAsync(files);
            if (!isCurrentThreadEpoch(deliveryEpoch)) return;
            const rawContext = objectLike(context) ?? {};
            if (rawContext.initialize_group_draft === true) {
              const ids = [
                rawContext.agent_name,
                ...(Array.isArray(rawContext.task_agent_refs)
                  ? rawContext.task_agent_refs
                  : []),
              ].filter(
                (id): id is string =>
                  typeof id === "string" && Boolean(id.trim()),
              );
              const selectedMode = rawContext.response_mode_override;
              const mode =
                selectedMode === "chat" || selectedMode === "swarm"
                  ? selectedMode
                  : "cluster";
              const draft = await getAPIClient().threads.create({
                draft_id: outbound.threadId,
              });
              if (draft.thread_id !== outbound.threadId)
                throw new Error("未能建立当前群聊，请刷新后重试。");
              if (!isCurrentThreadEpoch(deliveryEpoch)) return;
              await replaceCoworkRoster(outbound.threadId, {
                agent_ids: [...new Set(ids)],
                mode,
              });
              if (!isCurrentThreadEpoch(deliveryEpoch)) return;
              await ensureCollabRoom(outbound.threadId, {
                name: String(rawContext.team_name || ""),
                members: ids.map((name) => ({ name })),
                leaderId: ids[0],
                mode,
              });
              if (!isCurrentThreadEpoch(deliveryEpoch)) return;
            }
            const currentModelProfile =
              modelControlCache?.getQueryData<CoderModelProfile>(
                coderQueryKeys(modelControlPrincipal).profile,
              );
            const budgetModel =
              rawContext.model_scope === "task"
                ? model
                : currentModelProfile?.effective_model || model;
            const { metadataContext, reasoningEffort, topologyId, projectCwd } =
              buildOutboundMetadataContext({
                rawContext,
                model,
                budgetModel,
                modelControlPrincipal,
                composerMode: parsedComposerMode.mode,
                permissionRuntime,
              });
            setUploadingForEpoch(deliveryEpoch, false);
            if (!isCurrentThreadEpoch(deliveryEpoch)) return;
            await startTurn({
              input: text,
              executionEngine: executionEnginePreference(
                rawContext.execution_engine_preference,
              ),
              ...(projectCwd ? { cwd: projectCwd } : {}),
              clientItemId: outbound.clientMessageId,
              attachments,
              approvalPolicy: effectiveApprovalPolicy,
              sandboxPolicy: effectiveSandboxPolicy,
              ...(permissionRuntime.planningMode ? { planningMode: true } : {}),
              ...(parsedComposerMode.mode === "plan" ||
              parsedComposerMode.mode === "spec"
                ? { planningMode: true }
                : {}),
              ...(model ? { model } : {}),
              ...(reasoningEffort ? { effort: reasoningEffort } : {}),
              ...(topologyId ? { topologyId } : {}),
              metadata: {
                context: metadataContext,
              },
            });
            if (!isCurrentThreadEpoch(deliveryEpoch)) return;
          } finally {
            setUploadingForEpoch(deliveryEpoch, false);
          }
        } finally {
          inFlightDeliveriesRef.current.delete(outbound.clientMessageId);
        }
      })().catch((err) => {
        if (!isCurrentThreadEpoch(deliveryEpoch)) return;
        const errorMessage = getStreamErrorMessage(
          err,
          t.streaming?.networkLost ?? "Connection unavailable.",
        );
        setSendErrorForEpoch(deliveryEpoch, errorMessage);
        updateOptimisticMessages(deliveryEpoch, {
          type: "set-delivery",
          clientMessageId: outbound.clientMessageId,
          deliveryState: "failed",
          error: errorMessage,
        });
        if (hasFileUploads) {
          toast.error(errorMessage);
        }
        if (typeof window !== "undefined") {
          void extractImageFiles(files)
            .catch(() => [])
            .then((images) => {
              if (!isCurrentThreadEpoch(deliveryEpoch)) return;
              window.dispatchEvent(
                new CustomEvent("echo:send-failed", {
                  detail: {
                    threadId: outbound.threadId,
                    clientMessageId: outbound.clientMessageId,
                    text: rawText,
                    images,
                  },
                }),
              );
            });
        }
      });
    },
    [
      startTurn,
      steer,
      isCurrentThreadEpoch,
      isLoading,
      runningTurnId,
      effectiveApprovalPolicy,
      effectiveSandboxPolicy,
      model,
      modelControlPrincipal,
      modelControlCache,
      context,
      queuesGroup,
      threadEpoch,
      permissionRuntime,
      t.conversation.previousMessagePending,
      t.conversation.steeringTurnUnavailable,
      t.streaming?.networkLost,
      setSendErrorForEpoch,
      setUploadingForEpoch,
      updateOptimisticMessages,
    ],
  );

  useEffect(() => {
    if (!transportReady) return;
    if (!isCurrentThreadEpoch(threadEpoch)) return;
    const pending = pendingOutboundRef.current;
    if (!isSameThreadEpoch(pending, threadEpoch)) return;
    const queued = pending.messages.filter(
      (message) => message.deliveryState === "queued",
    );
    for (const outbound of queued) {
      deliverOutbound(outbound);
    }
  }, [deliverOutbound, isCurrentThreadEpoch, threadEpoch, transportReady]);

  useEffect(() => {
    const handleRetry = (
      event: CustomEvent<{
        threadId?: string | null;
        clientMessageId?: string | null;
      }>,
    ) => {
      const detail = event.detail;
      if (!isCurrentThreadEpoch(threadEpoch)) return;
      if (detail?.threadId && detail.threadId !== threadId) return;
      const clientMessageId = detail?.clientMessageId;
      if (!clientMessageId) return;
      const currentPending = pendingOutboundRef.current;
      if (!isSameThreadEpoch(currentPending, threadEpoch)) return;
      const pending = currentPending.messages.find(
        (message) =>
          message.clientMessageId === clientMessageId &&
          message.deliveryState === "failed",
      );
      if (!pending) return;
      const waitingForFirstTurnReceipt = currentPending.messages.some(
        (message) =>
          message.clientMessageId !== clientMessageId &&
          message.deliveryState !== "failed",
      );
      if (waitingForFirstTurnReceipt && !queuesGroup) {
        setSendErrorForEpoch(
          threadEpoch,
          t.conversation.previousMessagePending,
        );
        return;
      }
      if (pending.intent === "start" && isLoading && !queuesGroup) {
        setSendErrorForEpoch(
          threadEpoch,
          t.conversation.previousMessagePending,
        );
        return;
      }
      if (
        pending.intent === "steer" &&
        (!runningTurnId || runningTurnId !== pending.targetTurnId)
      ) {
        setSendErrorForEpoch(
          threadEpoch,
          t.conversation.steeringTurnUnavailable,
        );
        return;
      }
      deliverOutbound(pending);
    };
    window.addEventListener(RETRY_PENDING_MESSAGE_EVENT, handleRetry);
    return () => {
      window.removeEventListener(RETRY_PENDING_MESSAGE_EVENT, handleRetry);
    };
  }, [
    deliverOutbound,
    isCurrentThreadEpoch,
    isLoading,
    runningTurnId,
    queuesGroup,
    setSendErrorForEpoch,
    t.conversation.previousMessagePending,
    t.conversation.steeringTurnUnavailable,
    threadEpoch,
    threadId,
  ]);

  const sendMessage = useCallback<SendMessageFn>(
    (_threadId, message) => {
      const sendEpoch = threadEpoch;
      if (!isCurrentThreadEpoch(sendEpoch)) return;
      const rawText = (message?.text ?? "").trim();
      const parsedComposerMode = parseCodexComposerModeMarker(rawText);
      const displayText = parsedComposerMode.text.trim();
      const files = message.files ?? [];
      if (!displayText && files.length === 0) return;
      const effectiveThreadId =
        _threadId && _threadId !== "new" ? _threadId : threadId;
      const outbound: PendingOutboundMessage = {
        clientMessageId: newClientMessageId(message.clientMessageId),
        threadId: effectiveThreadId,
        intent: runningTurnId && !queuesGroup ? "steer" : "start",
        ...(runningTurnId && !queuesGroup
          ? { targetTurnId: runningTurnId }
          : {}),
        message: { text: rawText, files },
        displayText,
        createdAt: new Date().toISOString(),
        afterMessageId: mapped.messages.at(-1)?.id ?? null,
        deliveryState: transportReady ? "sending" : "queued",
      };
      const currentPending = pendingOutboundRef.current;
      const pendingMessages = isSameThreadEpoch(currentPending, sendEpoch)
        ? currentPending.messages
        : [];
      const waitingForFirstTurnReceipt =
        !isLoading &&
        pendingMessages.some((pending) => pending.deliveryState !== "failed");
      if (waitingForFirstTurnReceipt && !queuesGroup) {
        const errorMessage = t.conversation.previousMessagePending;
        const failed = {
          ...outbound,
          deliveryState: "failed" as const,
          error: errorMessage,
        };
        updateOptimisticMessages(sendEpoch, {
          type: "enqueue",
          message: failed,
        });
        setSendErrorForEpoch(sendEpoch, errorMessage);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("echo:send-failed", {
              detail: {
                threadId: effectiveThreadId,
                clientMessageId: outbound.clientMessageId,
                text: rawText,
                images: [],
              },
            }),
          );
        }
        return;
      }
      updateOptimisticMessages(sendEpoch, {
        type: "enqueue",
        message: outbound,
      });
      if (transportReady) {
        deliverOutbound(outbound);
      }
    },
    [
      deliverOutbound,
      isCurrentThreadEpoch,
      isLoading,
      runningTurnId,
      queuesGroup,
      setSendErrorForEpoch,
      t.conversation.previousMessagePending,
      threadEpoch,
      threadId,
      transportReady,
      updateOptimisticMessages,
      mapped.messages,
    ],
  );

  return {
    isUploading,
    sendError,
    setSendErrorForEpoch,
    visibleMessages,
    isAwaitingTurnStart,
    sendMessage,
  };
}
