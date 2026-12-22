import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  persistDesktopMode,
  readPersistedDesktopMode,
  type DesktopMode,
} from "@/appliance/intent-desktop-surface";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { pendingApprovalCount } from "@/appliance/task-approval-consent";
import type { EchoTaskProjectionResponse } from "@/appliance/task-space";

export function useDesktopMode({
  actor,
  taskProjection,
}: {
  actor: string;
  taskProjection: EchoTaskProjectionResponse | null;
}) {
  const [desktopMode, setDesktopModeState] = useState<DesktopMode>(
    () => readPersistedDesktopMode() ?? "pure",
  );
  const setDesktopMode = useCallback(
    (value: DesktopMode | ((prev: DesktopMode) => DesktopMode)) => {
      setDesktopModeState((prev) => {
        const next = typeof value === "function" ? value(prev) : value;
        persistDesktopMode(next);
        return next;
      });
    },
    [],
  );
  const [focusMode, setFocusMode] = useState<boolean>(
    () =>
      readActorScopedStorageValue("echo:desktop-focus-mode:v1", actor) ===
      "true",
  );
  const desktopModeActorRef = useRef(actor);
  const desktopModeRef = useRef(desktopMode);
  desktopModeRef.current = desktopMode;
  const preFocusDesktopModeRef = useRef<DesktopMode | null>(null);

  useEffect(() => {
    if (desktopModeActorRef.current === actor) return;
    desktopModeActorRef.current = actor;
    setDesktopModeState(readPersistedDesktopMode() ?? "pure");
    setFocusMode(
      readActorScopedStorageValue("echo:desktop-focus-mode:v1", actor) ===
        "true",
    );
  }, [actor]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        actorScopedStorageKey("echo:desktop-focus-mode:v1", actor),
        focusMode ? "true" : "false",
      );
    } catch {
      // ignore storage quota / private mode failures
    }
    document.documentElement.dataset.echoFocusMode = focusMode
      ? "true"
      : "false";
    return () => {
      delete document.documentElement.dataset.echoFocusMode;
    };
  }, [actor, focusMode]);

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      if (next) {
        preFocusDesktopModeRef.current = desktopModeRef.current;
      } else {
        const restoreMode = preFocusDesktopModeRef.current;
        preFocusDesktopModeRef.current = null;
        if (restoreMode === "workspace" && desktopModeRef.current !== "workspace") {
          setDesktopModeState("workspace");
          persistDesktopMode("workspace");
        }
      }
      toast.info(next ? "已开启深度专注" : "已退出深度专注", {
        description: next
          ? "已自动隐藏桌面图标、背景卡片与桌宠 (⌥⇧F)"
          : "已恢复桌面图标与桌宠显示 (⌥⇧F)",
      });
      return next;
    });
  }, []);

  useEffect(() => {
    if (!taskProjection || readPersistedDesktopMode() !== null) return;
    if (
      (taskProjection.counts.active ?? 0) > 0 ||
      pendingApprovalCount(taskProjection) > 0
    ) {
      setDesktopModeState("workspace");
    }
  }, [taskProjection]);

  const handleToggleDesktopMode = useCallback(() => {
    setDesktopModeState((prev) => {
      const next = prev === "pure" ? "workspace" : "pure";
      persistDesktopMode(next);
      toast.info(
        next === "pure"
          ? "已收起窗口，进入简洁桌面"
          : "已恢复多窗口工作台",
        { duration: 1600 },
      );
      return next;
    });
  }, []);

  return {
    desktopMode,
    setDesktopMode,
    focusMode,
    setFocusMode,
    toggleFocusMode,
    handleToggleDesktopMode,
  };
}
