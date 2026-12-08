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
  const [desktopMode, setDesktopMode] = useState<DesktopMode>(
    () => readPersistedDesktopMode() ?? "pure",
  );
  const [focusMode, setFocusMode] = useState<boolean>(
    () =>
      readActorScopedStorageValue("echo:desktop-focus-mode:v1", actor) ===
      "true",
  );
  const desktopModeActorRef = useRef(actor);

  useEffect(() => {
    if (desktopModeActorRef.current === actor) return;
    desktopModeActorRef.current = actor;
    setDesktopMode(readPersistedDesktopMode() ?? "pure");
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
      toast.info(next ? "已开启专注办公模式" : "已退出专注办公模式", {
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
      setDesktopMode("workspace");
    }
  }, [taskProjection]);

  const handleToggleDesktopMode = useCallback(() => {
    setDesktopMode((prev) => {
      const next = prev === "pure" ? "workspace" : "pure";
      persistDesktopMode(next);
      toast.info(
        next === "pure"
          ? "已进入意图纯净态，工作区窗口已收起"
          : "已恢复多窗口工作台",
        {
          description:
            next === "pure"
              ? "点击空白壁纸或按空格键可随时恢复窗口"
              : "点击空白壁纸或按空格键可返回意图纯净态",
        },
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
