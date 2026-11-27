import { useDesktopWorkspaceRequest } from "@/appliance/use-desktop-workspace-request";
import { useDesktopBrowserRequest } from "@/appliance/use-desktop-browser-request";
import { BROWSER_OPEN_URL_REQUEST_EVENT } from "@/components/browser/browser-store";
import { useDesktopAction } from "@/appliance/use-desktop-action";
import { revealFileRequest } from "@/appliance/desktop-actions";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { DEFAULT_INTENT_SUGGESTIONS, type IntentSuggestion } from "@/appliance/intent-desktop-surface";
import { resolveEchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { toast } from "sonner";
import { type ApprovalConsent } from "@/appliance/task-approval-consent";
import { useDesktopIntelligence } from "@/appliance/use-desktop-intelligence";
import { type ApplianceApp } from "@/appliance/apps";
import { useDesktopAppearance } from "@/appliance/use-desktop-appearance";
import { useLiquidGlassPointer } from "@/appliance/use-liquid-glass-pointer";
import { useSystemControls } from "@/appliance/use-system-controls";
import { useSystemUpdates } from "@/appliance/use-system-updates";
import { findNativeSystemSettingsApp } from "@/appliance/apps-native";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";
import { normalizeSettingsSection } from "@/components/workspace/settings/settings-sections";
import { listTrash } from "@/appliance/files";
import { resolveSystemSettingsSurface } from "@/appliance/system-settings-surface";
import { systemAppForWindow, useSystemAppWindow } from "@/appliance/system-app-window";
import { dispatchWindowTile } from "@/appliance/app-window";
import { loadAgentWorkspaceConfig, RELAY_CONTEXT_TO_WORKBENCH_EVENT, type RelayContextToWorkbenchPayload } from "@/appliance/agent-workspace";
import { eventBus } from "@/core/events";
import type { LinkedDevice } from "@/appliance/device-link";
const PhoneMirrorApp = lazy(() =>
  import("@/appliance/phone-mirror-app").then((m) => ({
    default: m.PhoneMirrorApp,
  })),
);
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { IS_NATIVE_DESKTOP } from "./desktop-catalog";

import type { DesktopCoreState } from "./use-desktop-core";

export function useDesktopWindows(prev: DesktopCoreState) {
  const { authStatus, authError, isAuthenticated, authLoading, logoutSession, onSignedOut, spotlightOpen, notificationsOpen, aboutOpen, setOverlay, toggleOverlay, closeTransient, query, setNativeNotifications, setNotificationServiceAvailable, accountSecuritySection, setAccountSecuritySection, setAgentSettingsSection, setDesktopDrawerOpen, isElectronShell, isDeviceOperator, taskProjection, desktopAgents, actor, desktopMode, setDesktopMode, toggleFocusMode, windows, minimized, focusedWin, geometries, openWindow, closeWindow, minimizeWindow, restoreWindow, openWorkspace, closeSystemAppRef, switcherState, setSwitcherState, buildWindowSwitcherItems, fileManagerOpen, setFileManagerOpen, setPhotosOpen, accountSecurityOpen, setAccountSecurityOpen, openBrowser, setPhotoSearchRequest, setFileOpenRequest, fileOpenTrash, setFileOpenTrash, trashEntries, setTrashEntries, linkedDevices, serviceHealth, incomingTvHandoffs, ambientBucket, setAmbientSuggestionStatus, generateAmbientSuggestions } = prev;
const desktopSuggestions = useMemo(() => {
    const contextual: IntentSuggestion[] = [];
    if (incomingTvHandoffs.length > 0) {
      const handoff = incomingTvHandoffs[0]!;
      contextual.push({
        label: `接力客厅任务 · ${handoff.title}`,
        prompt:
          handoff.prompt ||
          `继续处理从客厅大屏接力过来的任务：${handoff.title}${handoff.summary ? `（${handoff.summary}）` : ""}`,
        icon: { icon: "monitor", tone: "lagoon" },
      });
    }
    if (
      serviceHealth &&
      (serviceHealth.state === "warning" ||
        serviceHealth.state === "critical" ||
        serviceHealth.alerts.total > 0)
    ) {
      contextual.push({
        label: `排查系统服务告警 (${serviceHealth.alerts.total})`,
        prompt: `帮我检查系统服务健康告警（共 ${serviceHealth.alerts.total} 项${serviceHealth.alerts.codes.length > 0 ? `：${serviceHealth.alerts.codes.join(", ")}` : ""}），解释原因并给出恢复建议`,
        icon: { icon: "shield", tone: "amber" },
      });
    }
    if (trashEntries.length > 0) {
      contextual.push({
        label: `清理废纸篓 (${trashEntries.length})`,
        prompt: `帮我检查废纸篓里的 ${trashEntries.length} 个项目，确认哪些可以安全清理`,
        icon: { icon: "trash-full", tone: "graphite" },
      });
    }
    const onlineDevice =
      linkedDevices.find((device) => device.online) ?? linkedDevices[0];
    if (onlineDevice) {
      const deviceName =
        [onlineDevice.brand, onlineDevice.model].filter(Boolean).join(" ") ||
        onlineDevice.id;
      contextual.push({
        label: `协同 ${deviceName}`,
        prompt: `查看已连接设备 ${deviceName} 的状态，并检查最近可同步的照片或文件`,
        icon: { icon: "phone", tone: "ocean" },
      });
    }
    const failedCount = taskProjection?.counts.failed ?? 0;
    if (failedCount > 0) {
      contextual.push({
        label: `排查 ${failedCount} 个失败任务`,
        prompt: `帮我检查最近失败的 ${failedCount} 个任务，总结原因并给出恢复建议`,
        icon: { icon: "pulse", tone: "coral" },
      });
    }
    const ambientSuggestions: IntentSuggestion[] = (
      ambientBucket?.suggestions ?? []
    )
      .filter((item) => item.status === "pending")
      .slice(0, 2)
      .map((item) => ({
        label: item.title,
        prompt: item.prompt,
        icon: resolveEchoEntityIcon({
          id: item.id,
          name: item.title,
          kind: "skill",
        }),
        badge: "AI 提案",
        source: "ambient" as const,
        ambientId: item.id,
      }));
    return [
      ...contextual,
      ...ambientSuggestions,
      ...DEFAULT_INTENT_SUGGESTIONS,
    ];
  }, [
    ambientBucket?.suggestions,
    incomingTvHandoffs,
    linkedDevices,
    serviceHealth,
    taskProjection?.counts.failed,
    trashEntries.length,
  ]);

  const dismissAmbientSuggestion = useCallback(
    (ambientId: string) => setAmbientSuggestionStatus(ambientId, "dismissed"),
    [setAmbientSuggestionStatus],
  );
  const refreshAmbientSuggestions = useCallback(
    () =>
      generateAmbientSuggestions(desktopAgents[0]?.id ?? "general", {
        locale: "zh-CN",
      }),
    [desktopAgents, generateAmbientSuggestions],
  );
  const {
    ephemeralResultTask,
    setEphemeralResultTask,
    ephemeralReadyTask,
    proactiveWhisper,
    refreshingInsights,
    handleDismissEphemeralTask,
    handleDismissProactiveWhisper,
    handleRefreshProactiveInsights,
  } = useDesktopIntelligence({
    actor,
    tasks: taskProjection?.tasks,
    failedCount: taskProjection?.counts.failed ?? 0,
    incomingTvHandoffs,
    serviceHealth,
    trashCount: trashEntries.length,
    ambientSuggestions: ambientBucket?.suggestions,
    dismissAmbientSuggestion,
    refreshAmbientSuggestions,
  });

  const [desktopApprovalConsent, setDesktopApprovalConsent] =
    useState<ApprovalConsent | null>(null);
  const [desktopApprovalBusy, setDesktopApprovalBusy] = useState(false);
  const desktopApprovalBusyRef = useRef(false);
  const desktopMountedRef = useRef(true);
  useEffect(() => {
    desktopMountedRef.current = true;
    return () => {
      desktopMountedRef.current = false;
    };
  }, []);

  const refreshTrashEntries = useCallback(() => {
    listTrash()
      .then((res) => setTrashEntries(res?.entries || []))
      .catch(() => setTrashEntries([]));
  }, []);

  useEffect(() => {
    refreshTrashEntries();
    const timer = window.setInterval(refreshTrashEntries, 20_000);
    return () => window.clearInterval(timer);
  }, [refreshTrashEntries]);

  // 文件窗口常驻，"打开废纸篓"是一次性请求：交给已挂载的文件窗口后立即复位，
  // 下一次点击废纸篓才能再次触发。
  useEffect(() => {
    if (!fileOpenTrash || !fileManagerOpen) return;
    const timer = window.setTimeout(() => setFileOpenTrash(false), 0);
    return () => window.clearTimeout(timer);
  }, [fileManagerOpen, fileOpenTrash]);

  const handleOpenTrash = useCallback(() => {
    setFileOpenTrash(true);
    setFileManagerOpen(true);
    playSystemSound("pop");
  }, [setFileManagerOpen]);

  const handleEmptyTrash = useCallback(() => {
    if (trashEntries.length === 0) {
      toast.info("废纸篓已是空的");
      return;
    }
    setFileOpenTrash(true);
    setFileManagerOpen(true);
  }, [setFileManagerOpen, trashEntries.length]);

  const {
    theme: desktopTheme,
    setTheme: handleSelectDesktopTheme,
    toggleTheme: handleToggleDesktopTheme,
    liquidGlassStyle,
    liquidGlassIntensity,
    liquidGlassTuning,
    setLiquidGlassStyle,
    setLiquidGlassIntensity,
    patchLiquidGlassTuning,
    wallpaper,
    setWallpaper,
    cycleWallpaper: cycleWallpaperAppearance,
    resetLiquidGlass,
    liquidGlassVariables,
    liquidGlassUsesNativeDefaults,
  } = useDesktopAppearance();
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.echoDesktopTheme = desktopTheme;
    return () => {
      delete document.documentElement.dataset.echoDesktopTheme;
    };
  }, [desktopTheme]);
  const liquidGlassPointer = useLiquidGlassPointer();
  useDesktopAction(true, (action) => {
    if (action.type === "photos.search" || action.type === "photos.reveal") {
      setPhotoSearchRequest({
        query: action.query,
        ...(action.type === "photos.reveal"
          ? { selectedPath: action.path }
          : {}),
      });
      setPhotosOpen(true);
    } else {
      setFileOpenRequest(
        action.type === "files.reveal"
          ? revealFileRequest(action.path)
          : { path: action.path },
      );
      setFileManagerOpen(true);
    }
  });
  const [storageCenterOpen, setStorageCenterOpen] = useSystemAppWindow(
    "storage-center",
    windows,
    openWindow,
    closeWindow,
  );
  const [deviceLinkOpen, setDeviceLinkOpen] = useSystemAppWindow(
    "device-link",
    windows,
    openWindow,
    closeWindow,
  );
  // 从「手机镜像」进入时，设备连接先说明有没有可镜像的手机。
  const [deviceLinkIntent, setDeviceLinkIntent] = useState<
    "devices" | "phone-mirror"
  >("devices");
  const [hubOpen, setHubOpen] = useSystemAppWindow(
    "hub",
    windows,
    openWindow,
    closeWindow,
  );
  const [pendingAppControl, setPendingAppControl] = useState<{
    operation: "start" | "stop";
    app: ApplianceApp;
  } | null>(null);
  const openFiles = () => {
    if (IS_NATIVE_DESKTOP) setFileManagerOpen(true);
    else if (isElectronShell) setDesktopDrawerOpen(true);
    else setFileManagerOpen(true);
  };
  // useCallback：本函数被窗口快捷键 effect 依赖，且作为 onOpenSpotlight 下传。
  // 记忆化后引用稳定，effect 不会每次渲染都重挂监听，子组件也不会被无谓刷新。
  const openSpotlight = useCallback(() => {
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("liquidGlass", false);
    setOverlay("launchpad", false);
    setOverlay("spotlight", true);
  }, [setOverlay]);
  const toggleControlCenter = () => {
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("controlCenter");
  };
  const toggleNotifications = () => {
    setOverlay("controlCenter", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("notifications");
  };
  // 打开流光玻璃面板前先收起其他浮层，避免出现多层浮层叠加。
  const openLiquidGlass = () => {
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", true);
  };
  const openSystemSettingsSection = (section: AccountSecuritySection) => {
    const personalSections = new Set<AccountSecuritySection>([
      "appearance",
      "wallpaper",
      "models",
      "agent",
    ]);
    if (!isDeviceOperator && !personalSections.has(section)) {
      toast.info("家庭成员不能修改设备级设置");
      return;
    }
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("about", false);
    const openEchoSettings = () => {
      setAccountSecuritySection(section);
      setAccountSecurityOpen(true);
    };
    const nativeAppsApi = window.echo?.apps;
    if (
      nativeAppsApi &&
      resolveSystemSettingsSurface(!!nativeAppsApi, {
        platform: window.echo?.platform,
        nativeShell: systemControls?.nativeShell === true,
      }) === "native"
    ) {
      void nativeAppsApi
        .list()
        .then(async (apps) => {
          const settingsApp = findNativeSystemSettingsApp(apps);
          if (!settingsApp) {
            throw new Error("原生 KDE 系统设置未安装");
          }
          const result = await nativeAppsApi.launch(settingsApp.id);
          if (!result.ok) {
            throw new Error(result.error || "原生系统设置启动失败");
          }
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : "原生系统设置启动失败";
          toast.error(`${message}，已打开内置设置`);
          openEchoSettings();
        });
      return;
    }
    openEchoSettings();
  };
  const openSystemSettings = () =>
    openSystemSettingsSection(isDeviceOperator ? "account" : "appearance");
  const openStorageSettings = () => openSystemSettingsSection("storage");
  const openSystemAgentSettings = useCallback(
    (section: OsAgentSettingsSection = "models") => {
      setAgentSettingsSection(section);
      setAccountSecuritySection(
        section === "models"
          ? "models"
          : section === "appearance"
            ? "appearance"
            : "agent",
      );
      setAccountSecurityOpen(true);
    },
    [setAccountSecurityOpen],
  );

  useEffect(() => {
    const open = (event: Event) => {
      const requestedRaw =
        event instanceof CustomEvent &&
        typeof event.detail?.section === "string"
          ? event.detail.section
          : "models";
      const requested = normalizeSettingsSection(requestedRaw);
      // The AI browser's start page asks for the signed-in account.
      if (requested === "account") {
        if (!isDeviceOperator) {
          toast.info("家庭成员不能修改设备级设置");
          return;
        }
        setAccountSecuritySection("account");
        setAccountSecurityOpen(true);
        return;
      }
      openSystemAgentSettings(requested as OsAgentSettingsSection);
    };
    window.addEventListener("echo:open-system-settings", open);
    return () => window.removeEventListener("echo:open-system-settings", open);
  }, [isDeviceOperator, openSystemAgentSettings, setAccountSecurityOpen]);

  const [missionControlOpen, setMissionControlOpen] = useState(false);

  // 触控板多指捏合 (Pinch) 与两指滚动快速唤起调度中心
  const handleDesktopWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("[data-desktop-interactive]"))
        return;
      if (e.ctrlKey) {
        if (e.deltaY < -12 && !missionControlOpen) {
          setMissionControlOpen(true);
          playSystemSound("whoosh");
        } else if (e.deltaY > 12 && missionControlOpen) {
          setMissionControlOpen(false);
          playSystemSound("whoosh");
        }
      }
    },
    [missionControlOpen],
  );
  useDesktopWorkspaceRequest({
    ready:
      !authLoading &&
      (authStatus?.enabled === false || isAuthenticated),
    onOpen: openWorkspace,
  });
  const browserSessionReady =
    !authLoading &&
    !authError &&
    (authStatus?.enabled === false || isAuthenticated);
  useDesktopBrowserRequest({ ready: browserSessionReady, onOpen: openBrowser });
  useEffect(() => {
    if (!browserSessionReady) return;
    const open = () => openBrowser();
    window.addEventListener(BROWSER_OPEN_URL_REQUEST_EVENT, open);
    return () =>
      window.removeEventListener(BROWSER_OPEN_URL_REQUEST_EVENT, open);
  }, [browserSessionReady, openBrowser]);

  useEffect(() => {
    // 只读取同源存储配置；Agent 工作台本身已经内建。
    void loadAgentWorkspaceConfig();
  }, []);

  const {
    systemControls,
    availableSystemActions,
    pendingSystemAction,
    systemActionBusy,
    systemActionError,
    applySystemControl,
    lockScreen,
    requestSystemAction,
    cancelSystemAction,
    confirmSystemAction,
    webSession,
  } = useSystemControls({
    webLogout: async () => {
      await logoutSession();
      onSignedOut();
      toast.success("已退出登录");
    },
    closeTransientPanels: () => {
      closeTransient();
    },
  });
  const {
    capabilities: systemUpdateCapabilities,
    status: systemUpdateStatus,
    busy: systemUpdateBusy,
    refresh: refreshSystemUpdate,
    apply: applySystemUpdate,
  } = useSystemUpdates({
    surfaceOpen:
      aboutOpen ||
      (accountSecurityOpen && accountSecuritySection === "general"),
  });

  const refreshNativeNotifications = useCallback(async () => {
    const notifications = window.echo?.notifications;
    if (!notifications) {
      setNotificationServiceAvailable(false);
      setNativeNotifications([]);
      return;
    }
    try {
      const result = await notifications.list();
      setNotificationServiceAvailable(result.ok);
      if (result.ok) setNativeNotifications(result.notifications);
    } catch (error) {
      setNotificationServiceAvailable(false);
      console.warn("[echo] native notification refresh failed", error);
    }
  }, []);

  useEffect(() => {
    if (!window.echo?.notifications) return;
    void refreshNativeNotifications();
    const tick = () => {
      // 页面不可见时暂停轮询，回到前台立即补一次，避免后台空转
      if (document.hidden) return;
      void refreshNativeNotifications();
    };
    const timer = window.setInterval(tick, notificationsOpen ? 1_500 : 5_000);
    return () => window.clearInterval(timer);
  }, [notificationsOpen, refreshNativeNotifications]);

  const dismissNativeNotification = async (notificationId: number) => {
    const notifications = window.echo?.notifications;
    if (!notifications) return;
    const result = await notifications.close(notificationId).catch(() => ({
      ok: false,
      error: "系统通知服务不可用",
    }));
    if (!result.ok) {
      toast.error(result.error || "通知清除失败");
      return;
    }
    setNativeNotifications((current) =>
      current.filter((notification) => notification.id !== notificationId),
    );
  };

  const clearNativeNotifications = async () => {
    const notifications = window.echo?.notifications;
    if (!notifications) return;
    const result = await notifications.clear().catch(() => ({
      ok: false,
      error: "系统通知服务不可用",
    }));
    if (!result.ok) {
      toast.error(result.error || "通知清除失败");
      return;
    }
    setNativeNotifications([]);
  };

  const relayContextToWorkbench = useCallback(
    (payload: RelayContextToWorkbenchPayload) => {
      const prompt = payload.prompt?.trim();
      if (!prompt) return;
      setDesktopMode("workspace");
      const existing = windows.find((entry) =>
        Boolean(entry.workspaceRoute?.startsWith("/workspace/realtime")),
      );
      if (existing) {
        restoreWindow(existing.id);
        eventBus.emit("composer:insert-mention", { text: prompt });
        playSystemSound("snap");
        toast.success("已带入工作台输入框");
        return;
      }
      openWorkspace(
        taskWorkspaceRoute({
          prompt,
          agentId: payload.agentId,
        }),
        { title: payload.title ?? "工作台" },
      );
      playSystemSound("snap");
      toast.success("已在工作台打开上下文草稿");
    },
    [openWorkspace, restoreWindow, windows],
  );

  useEffect(() => {
    const onRelayContext = (event: Event) => {
      const detail = (
        event as CustomEvent<RelayContextToWorkbenchPayload>
      ).detail;
      if (detail) relayContextToWorkbench(detail);
    };
    window.addEventListener(RELAY_CONTEXT_TO_WORKBENCH_EVENT, onRelayContext);
    return () =>
      window.removeEventListener(
        RELAY_CONTEXT_TO_WORKBENCH_EVENT,
        onRelayContext,
      );
  }, [relayContextToWorkbench]);

  useEffect(() => {
    const onCommandPalette = () => {
      if (spotlightOpen) {
        setOverlay("spotlight", false);
      } else {
        openSpotlight();
      }
    };
    window.addEventListener("echo:command-palette", onCommandPalette);
    return () =>
      window.removeEventListener("echo:command-palette", onCommandPalette);
  }, [openSpotlight, setOverlay, spotlightOpen]);

  useEffect(() => {
    if (!switcherState.open) return;
    const commitSwitcher = () => {
      const selected = switcherState.items[switcherState.selectedIndex];
      setSwitcherState({ open: false, items: [], selectedIndex: 0 });
      if (selected) {
        restoreWindow(selected.id);
        playSystemSound("snap");
      }
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Alt") {
        commitSwitcher();
      }
    };
    const onBlur = () => {
      setSwitcherState({ open: false, items: [], selectedIndex: 0 });
    };
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [restoreWindow, switcherState]);

  useEffect(() => {
    const onSystemShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (switcherState.open) {
        const len = switcherState.items.length;
        if (event.code === "Tab" || event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          if (len === 0) return;
          const step = event.shiftKey || event.key === "ArrowLeft" ? -1 : 1;
          setSwitcherState((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + step + prev.items.length) % prev.items.length,
          }));
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          const selected = switcherState.items[switcherState.selectedIndex];
          setSwitcherState({ open: false, items: [], selectedIndex: 0 });
          if (selected) {
            restoreWindow(selected.id);
            playSystemSound("snap");
          }
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSwitcherState({ open: false, items: [], selectedIndex: 0 });
          return;
        }
      }
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      )
        return;
      const targetEl = event.target as HTMLElement | null;
      const isEditableTarget = Boolean(
        targetEl &&
          (targetEl.tagName === "INPUT" ||
            targetEl.tagName === "TEXTAREA" ||
            targetEl.tagName === "SELECT" ||
            targetEl.isContentEditable),
      );
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "KeyF"
      ) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "Tab" &&
        windows.length > 0
      ) {
        event.preventDefault();
        const items = buildWindowSwitcherItems();
        if (items.length > 0) {
          const initialIndex =
            items.length > 1 ? (event.shiftKey ? items.length - 1 : 1) : 0;
          setSwitcherState({
            open: true,
            items,
            selectedIndex: initialIndex,
          });
        }
        return;
      }
      if (
        event.altKey &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "left");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "right");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "maximize");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (geometries?.[focusedWin]?.maximized) {
            dispatchWindowTile(focusedWin, "restore");
            playSystemSound("snap");
          } else {
            minimizeWindow(focusedWin);
            playSystemSound("whoosh");
          }
          return;
        }
        if (event.code === "KeyW") {
          event.preventDefault();
          const sys = systemAppForWindow(focusedWin);
          if (sys) closeSystemAppRef.current(sys);
          else closeWindow(focusedWin);
          playSystemSound("toggle");
          return;
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.code === "Space") {
        event.preventDefault();
        if (spotlightOpen) setOverlay("spotlight", false);
        else openSpotlight();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === "KeyK"
      ) {
        event.preventDefault();
        if (spotlightOpen) {
          setOverlay("spotlight", false);
          return;
        }
        const hasCoveringWindow =
          desktopMode === "workspace" &&
          windows.some((win) => !minimized.has(win.id));
        const intentInput = document.querySelector<HTMLElement>(
          '[data-testid="desktop-intent-input"]',
        );
        if (
          !hasCoveringWindow &&
          intentInput &&
          document.activeElement !== intentInput
        ) {
          intentInput.focus();
          return;
        }
        openSpotlight();
        return;
      }
      if (
        event.ctrlKey &&
        (event.metaKey || event.altKey) &&
        event.code === "KeyQ"
      ) {
        event.preventDefault();
        void lockScreen();
        return;
      }
      if (event.key === "F3" || (event.ctrlKey && event.key === "ArrowUp")) {
        event.preventDefault();
        setMissionControlOpen((prev) => !prev);
        return;
      }
      if (event.key !== "Escape") return;
      setMissionControlOpen(false);
      closeTransient();
    };
    window.addEventListener("keydown", onSystemShortcut);
    return () => window.removeEventListener("keydown", onSystemShortcut);
  }, [
    buildWindowSwitcherItems,
    closeTransient,
    closeWindow,
    desktopMode,
    focusedWin,
    geometries,
    lockScreen,
    minimizeWindow,
    minimized,
    openSpotlight,
    restoreWindow,
    setOverlay,
    spotlightOpen,
    switcherState,
    toggleFocusMode,
    windows,
  ]);

  const openPhoneMirror = (device: LinkedDevice) => {
    if (!isDeviceOperator || !device.online || device.platform !== "android")
      return;
    setDeviceLinkOpen(false);
    const id = `phone-mirror:${device.id}`;
    openWindow({
      id,
      title: `${[device.brand, device.model].filter(Boolean).join(" ") || device.id} · 手机协同`,
      url: "/phone-mirror",
      integratedChrome: true,
      content: (
        <Suspense fallback={null}>
          <PhoneMirrorApp deviceId={device.id} onClose={() => closeWindow(id)} />
        </Suspense>
      ),
    });
  };
  return { ...prev, desktopSuggestions, dismissAmbientSuggestion, refreshAmbientSuggestions, ephemeralResultTask, setEphemeralResultTask, ephemeralReadyTask, proactiveWhisper, refreshingInsights, handleDismissEphemeralTask, handleDismissProactiveWhisper, handleRefreshProactiveInsights, desktopApprovalConsent, setDesktopApprovalConsent, desktopApprovalBusy, setDesktopApprovalBusy, desktopApprovalBusyRef, desktopMountedRef, refreshTrashEntries, handleOpenTrash, handleEmptyTrash, desktopTheme, handleSelectDesktopTheme, handleToggleDesktopTheme, liquidGlassStyle, liquidGlassIntensity, liquidGlassTuning, setLiquidGlassStyle, setLiquidGlassIntensity, patchLiquidGlassTuning, wallpaper, setWallpaper, cycleWallpaperAppearance, resetLiquidGlass, liquidGlassVariables, liquidGlassUsesNativeDefaults, liquidGlassPointer, storageCenterOpen, setStorageCenterOpen, deviceLinkOpen, setDeviceLinkOpen, deviceLinkIntent, setDeviceLinkIntent, hubOpen, setHubOpen, pendingAppControl, setPendingAppControl, openFiles, openSpotlight, toggleControlCenter, toggleNotifications, openLiquidGlass, openSystemSettingsSection, openSystemSettings, openStorageSettings, openSystemAgentSettings, missionControlOpen, setMissionControlOpen, handleDesktopWheel, browserSessionReady, systemControls, availableSystemActions, pendingSystemAction, systemActionBusy, systemActionError, applySystemControl, lockScreen, requestSystemAction, cancelSystemAction, confirmSystemAction, webSession, systemUpdateCapabilities, systemUpdateStatus, systemUpdateBusy, refreshSystemUpdate, applySystemUpdate, refreshNativeNotifications, dismissNativeNotification, clearNativeNotifications, relayContextToWorkbench, openPhoneMirror };
}
export type DesktopWindowsState = ReturnType<typeof useDesktopWindows>;
