import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import { useThread } from "@/components/workspace/messages/context";
import { currentActorId } from "@/core/auth/api";

import {
  ArtifactLoadError,
  loadArtifactContent,
  loadArtifactContentFromToolCall,
  loadOriginalFileContent,
  loadToolCallInfo,
} from "./loader";
import { parseWorkspaceOutputRef } from "./utils";

export function useArtifactContent({
  filepath,
  threadId,
  enabled,
}: {
  filepath: string;
  threadId: string;
  enabled?: boolean;
}) {
  const isWriteFile = useMemo(() => {
    return filepath.startsWith("write-file:");
  }, [filepath]);
  const { thread, isMock } = useThread();
  const content = useMemo(() => {
    if (isWriteFile) {
      return loadArtifactContentFromToolCall({ url: filepath, thread });
    }
    return null;
  }, [filepath, isWriteFile, thread]);

  const isScopedOutput = Boolean(parseWorkspaceOutputRef(filepath));
  const isOriginalSource = !isWriteFile && !isMock && !isScopedOutput;
  const actor = currentActorId();

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["artifact", actor, filepath, threadId, isMock],
    queryFn: () => {
      return loadArtifactContent({ filepath, threadId, isMock });
    },
    enabled,
    refetchInterval:
      !isWriteFile && thread.isLoading && enabled !== false ? 1200 : false,
    staleTime: isOriginalSource ? 0 : 5 * 60 * 1000,
    gcTime: isOriginalSource ? 0 : 5 * 60 * 1000,
    retry: (failureCount, failure) => {
      if (failure instanceof ArtifactLoadError) {
        if (failure.status === 404) return failureCount < 4;
        if (
          failure.status === 401 ||
          failure.status === 403 ||
          failure.status === 413
        ) {
          return false;
        }
      }
      return failureCount < 1;
    },
    retryDelay: (attempt) => Math.min(250 * 2 ** attempt, 1500),
  });
  const wasRunningRef = useRef(thread.isLoading);
  useEffect(() => {
    const justFinished = wasRunningRef.current && !thread.isLoading;
    wasRunningRef.current = thread.isLoading;
    if (justFinished && !isWriteFile && enabled !== false) {
      void refetch();
    }
  }, [enabled, isWriteFile, refetch, thread.isLoading]);
  const recheckingOriginal = isOriginalSource && (isFetching || Boolean(error));
  return {
    content: isWriteFile
      ? content
      : recheckingOriginal
        ? undefined
        : data?.content,
    url: isWriteFile ? undefined : recheckingOriginal ? undefined : data?.url,
    contentType: isWriteFile
      ? undefined
      : recheckingOriginal
        ? undefined
        : data?.contentType,
    isBinary: isWriteFile
      ? false
      : recheckingOriginal
        ? false
        : Boolean(data?.isBinary),
    isLoading: isOriginalSource ? isLoading || isFetching : isLoading,
    error,
    refetch,
  };
}

export function useArtifactDiff({
  filepath,
  threadId,
  enabled,
}: {
  filepath: string;
  threadId?: string;
  enabled?: boolean;
}) {
  const isWriteFile = useMemo(() => {
    return filepath.startsWith("write-file:");
  }, [filepath]);
  const { thread } = useThread();

  const toolCallInfo = useMemo(() => {
    if (!isWriteFile) return null;
    return loadToolCallInfo({ url: filepath, thread });
  }, [filepath, isWriteFile, thread]);

  const filePath = toolCallInfo?.path;

  const { data: originalContent, isLoading: isLoadingOriginal } = useQuery({
    queryKey: ["artifact-original", filePath, threadId],
    queryFn: () => loadOriginalFileContent(filePath!, threadId),
    enabled: enabled && isWriteFile && !!filePath,
    staleTime: 5 * 60 * 1000,
  });

  const newContent = useMemo(() => {
    if (!toolCallInfo) return "";
    if (toolCallInfo.name === "str_replace" && toolCallInfo.oldStr) {
      const original = originalContent ?? "";
      return original.replace(toolCallInfo.oldStr, toolCallInfo.newStr ?? "");
    }
    return toolCallInfo.content ?? "";
  }, [toolCallInfo, originalContent]);

  return {
    originalContent: originalContent ?? "",
    newContent,
    toolCallInfo,
    isDiffAvailable: isWriteFile && !!filePath,
    isLoading: isLoadingOriginal,
  };
}
