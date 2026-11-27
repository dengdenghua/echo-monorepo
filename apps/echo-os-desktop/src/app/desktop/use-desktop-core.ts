import { useDesktopWorkspaces } from "@/appliance/use-desktop-workspaces";
import { type WindowGeometry } from "@/appliance/use-desktop-windows";
import type { BrowserSearchRequest } from "@/app/browser/page";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { useModuleAvailabilitySnapshot } from "@/core/modules/enabled-modules";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";
import { readPersistedDesktopMode, type DesktopMode, type IntentSuggestion } from "@/appliance/intent-desktop-surface";
import { useAmbientSuggestions } from "@/hooks/use-ambient-suggestions";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { pendingApprovalCount } from "@/appliance/task-approval-consent";
import { type DesktopAutomationBinding } from "@/appliance/desktop-automation-target-picker";
import { loadAutomationTarget, saveAutomationTarget } from "@/core/automation/target";
import { fetchServiceHealth, type ServiceHealthStatus } from "@/appliance/diagnostics";
import { useDeviceDirectory } from "@/appliance/device-directory";
import { dismissCrossScreenHandoff, pushCrossScreenHandoff, useCrossScreenHandoffs } from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import { actorScopedStorageKey, readActorScopedStorageValue } from "@/core/auth/scoped-storage";
import { loadMCPConfig } from "@/core/mcp/api";
import { useAuth } from "@/providers/AuthProvider";
import { useDebounce } from "@/hooks";
import type { NativeDesktopItem, NativeNotification, NativeWindow } from "@/types/electron";
import { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import { hasDeviceOperatorAccess } from "@/appliance/auth";
import { useAgentDesktopHealth } from "@/appliance/agent-health";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";
import { type TrashEntry } from "@/appliance/files";
import { useAgents } from "@/core/agents/hooks";
import { canonicalAgentId } from "@/core/agents/aliases";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import { useEchoTaskProjection, type EchoTaskProjection } from "@/appliance/task-space";
import { systemAppForWindow, systemAppWindow, useSystemAppWindow, type SystemAppId } from "@/appliance/system-app-window";
import { computeWindowPresetGeometry } from "@/appliance/app-window";
import { type WindowSwitcherItem } from "@/appliance/window-switcher-hud";
import { type OfficeLayoutPreset } from "@/appliance/macos-shell";
import { type DesktopApp, type DesktopCategory, filterVisibleDesktopApps, countActiveMcpServers } from "./desktop-catalog";

export type AuthSnapshot = ReturnType<typeof useAuth>;
export interface AuthenticatedDesktopShellProps {
  authStatus: AuthSnapshot["authStatus"];
  authError: AuthSnapshot["authError"];
  user: AuthSnapshot["user"];
  isAuthenticated: boolean;
  authLoading: boolean;
  logoutSession: AuthSnapshot["logout"];
  applianceAuthRequired: boolean | null;
  applianceRole: "operator" | "member" | null;
  onSignedOut: () => void;
}

export function useDesktopCore({
  authStatus,
  authError,
  user,
  isAuthenticated,
  authLoading,
  logoutSession,
  applianceAuthRequired,
  applianceRole,
  onSignedOut,
}: AuthenticatedDesktopShellProps) {
const navigate = useNavigate();
  const [desktopSearchParams] = useSearchParams();
  const isTvPreview = desktopSearchParams.get("tv_preview") === "1";
  const {
    spotlightOpen,
    launchpadOpen,
    controlCenterOpen,
    notificationsOpen,
    liquidGlassOpen,
    aboutOpen,
    setOverlay,
    toggleOverlay,
    closeTransient,
  } = useDesktopOverlays();
  const [query, setQuery] = useState("");
  const [appOpenChoice, setAppOpenChoice] = useState<DesktopApp | null>(null);
  const [nativeNotifications, setNativeNotifications] = useState<
    NativeNotification[]
  >([]);
  const [notificationServiceAvailable, setNotificationServiceAvailable] =
    useState(false);
  const [accountSecuritySection, setAccountSecuritySection] =
    useState<AccountSecuritySection>("account");
  const [agentSettingsSection, setAgentSettingsSection] =
    useState<OsAgentSettingsSection>("models");
  const [desktopMenu, setDesktopMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [nativeWindowMenu, setNativeWindowMenu] = useState<{
    x: number;
    y: number;
    appName: string;
    window: NativeWindow;
  } | null>(null);
  const [nativeDesktopItems, setNativeDesktopItems] = useState<
    NativeDesktopItem[]
  >([]);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
  const [desktopCategory, setDesktopCategory] =
    useState<DesktopCategory["key"]>("all");
  const [desktopSearch, setDesktopSearch] = useState("");
  const organizerEnabled = true;
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: NativeDesktopItem;
  } | null>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mousePassthroughRef = useRef(false);

  const debouncedSearch = useDebounce(desktopSearch, 200);

  // Electron 外壳:桌面透明穿透模式(显示真实系统桌面);
  // 非 Electron(浏览器 / NAS)则铺自有极光壁纸。
  const isElectronShell =
    typeof window !== "undefined" && !!window.echo?.isElectron;

  const isDeviceOperator = hasDeviceOperatorAccess(
    applianceAuthRequired,
    true,
    applianceRole,
  );
  // 挂载 AuthenticatedDesktopShell 时系统会话已通过校验。
  useWorkbenchAvailabilitySync(true);
  const workbenchAvailability = useModuleAvailabilitySnapshot();
  const visibleDesktopApps = useMemo(
    () => filterVisibleDesktopApps(isDeviceOperator, workbenchAvailability),
    [isDeviceOperator, workbenchAvailability],
  );
  const agentDesktopHealth = useAgentDesktopHealth(true);
  const {
    projection: taskProjection,
    loading: taskProjectionLoading,
    error: taskProjectionError,
    refresh: refreshTaskProjection,
    takeover: takeoverTaskProjection,
    resumeExecution: resumeTaskProjection,
    decideApproval: decideTaskApproval,
    rerun: rerunTaskProjection,
  } = useEchoTaskProjection(true);
  // 桌面意图面只用后端的 Agent 名册，不在前端预置 Agent。
  const { agents: agentRoster } = useAgents({
    enabled: true,
  });
  const desktopAgents = useMemo(() => {
    const order = WHITE_GHOST_AGENT_ORDER as readonly string[];
    return [...agentRoster]
      .sort((a, b) => {
        const ai = order.indexOf(canonicalAgentId(a.name));
        const bi = order.indexOf(canonicalAgentId(b.name));
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      })
      .map((agent) => ({
        id: agent.name,
        name: agent.display_name || agent.name,
        icon: agent.icon,
        avatarUrl: agent.avatar_url ?? undefined,
        description: agent.description,
      }));
  }, [agentRoster]);
  // 从桌面任务卡片打开任务空间时，要展开的那个任务。
  const [taskSpaceFocus, setTaskSpaceFocus] = useState<{
    taskId: string;
  } | null>(null);
  const actor = currentActorId();
  const [desktopAutomationBinding, setDesktopAutomationBinding] =
    useState<DesktopAutomationBinding>(() => {
      const saved = loadAutomationTarget("new");
      return saved ? { kind: "target", target: saved } : null;
    });
  const [operatorPipOpen, setOperatorPipOpen] = useState(false);
  const [automationSetupOpen, setAutomationSetupOpen] = useState(false);
  const [activeAutomationThreadId, setActiveAutomationThreadId] = useState<
    string | null
  >(null);
  const handleAutomationBindingChange = useCallback(
    (next: DesktopAutomationBinding) => {
      setDesktopAutomationBinding(next);
      saveAutomationTarget(
        "new",
        next?.kind === "target" ? next.target : null,
      );
    },
    [],
  );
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
    document.documentElement.dataset.echoFocusMode = focusMode ? "true" : "false";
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
  // 桌面窗口:系统应用直接渲染 React 内容，第三方应用才使用 iframe。
  const {
    windows,
    minimized,
    focusedWin,
    geometries,
    stack: windowStack,
    openWindow,
    closeWindow,
    minimizeWindow,
    restoreWindow,
    focusWindow,
    openWorkspace,
    updateWindowGeometry,
  } = useDesktopWorkspaces(useCallback(() => setDesktopMode("workspace"), []));
  const hasForegroundWindow = useMemo(
    () => windows.some((win) => !minimized.has(win.id)),
    [minimized, windows],
  );
  const ensureWorkbenchWindow = useCallback(
    (geometry: WindowGeometry) => {
      const existing = windows.find((entry) => Boolean(entry.workspaceRoute));
      if (existing) {
        focusWindow(existing.id);
        updateWindowGeometry(existing.id, geometry);
        return existing.id;
      }
      openWorkspace(taskWorkspaceRoute({}), {
        title: "工作台",
        geometry,
      });
      return null;
    },
    [focusWindow, openWorkspace, updateWindowGeometry, windows],
  );
  const applyOfficeLayoutPreset = useCallback(
    (preset: OfficeLayoutPreset) => {
      setDesktopMode("workspace");
      if (preset === "coding") {
        const leftGeom = computeWindowPresetGeometry("left");
        const rightGeom = computeWindowPresetGeometry("right");
        ensureWorkbenchWindow(leftGeom);
        openWindow(systemAppWindow("browser"), rightGeom);
        toast.info("已切换：编程双栏（工作台 + 浏览器）");
        return;
      }
      if (preset === "research") {
        const leftGeom = computeWindowPresetGeometry("left");
        const rightGeom = computeWindowPresetGeometry("right");
        ensureWorkbenchWindow(leftGeom);
        openWindow(systemAppWindow("files"), rightGeom);
        toast.info("已切换：调研双栏（工作台 + 文件）");
        return;
      }
      setFocusMode(true);
      const maxGeom = computeWindowPresetGeometry("maximize");
      ensureWorkbenchWindow(maxGeom);
      toast.info("已切换：极简专注（全屏工作台）");
    },
    [ensureWorkbenchWindow, openWindow],
  );
  const closeSystemAppRef = useRef<(app: SystemAppId) => void>(() => {});
  const [switcherState, setSwitcherState] = useState<{
    open: boolean;
    items: WindowSwitcherItem[];
    selectedIndex: number;
  }>({
    open: false,
    items: [],
    selectedIndex: 0,
  });
  const describeWindowSubtitle = useCallback(
    (
      win: (typeof windows)[number],
      sys: ReturnType<typeof systemAppForWindow>,
    ): string => {
      if (win.workspaceRoute) {
        if (win.workspaceRoute.startsWith("/workspace/realtime/new")) {
          return "新对话 · AI 工作台";
        }
        if (win.workspaceRoute.startsWith("/workspace/realtime/")) {
          return "进行中对话 · AI 工作台";
        }
        if (win.workspaceRoute.startsWith("/workspace/settings")) {
          return "工作台设置";
        }
        return "AI 工作台";
      }
      if (sys === "browser") return "AI 浏览器";
      if (sys === "files") return "文件管理器";
      if (sys === "photos") return "本地照片";
      if (sys === "settings") return "系统设置";
      if (sys === "task-space") return "任务空间";
      if (sys === "hub") return "应用中心";
      if (sys === "storage-center") return "存储中心";
      if (sys === "device-link") return "设备互联";
      if (sys === "activity-monitor") return "活动监视器";
      if (sys === "decision-inbox") return "审批收件箱";
      if (/^https?:\/\//i.test(win.url)) {
        try {
          return new URL(win.url).hostname;
        } catch {
          return "网页应用";
        }
      }
      return "应用窗口";
    },
    [],
  );
  const buildWindowSwitcherItems = useCallback((): WindowSwitcherItem[] => {
    const byId = new Map(windows.map((entry) => [entry.id, entry]));
    const orderedIds = [
      ...[...windowStack].reverse().filter((id) => byId.has(id)),
      ...windows
        .map((entry) => entry.id)
        .filter((id) => !windowStack.includes(id)),
    ];
    const visibleFirst = [
      ...orderedIds.filter((id) => !minimized.has(id)),
      ...orderedIds.filter((id) => minimized.has(id)),
    ];
    return visibleFirst.map((id) => {
      const win = byId.get(id)!;
      const sys = systemAppForWindow(win.id);
      const kind: WindowSwitcherItem["kind"] = win.workspaceRoute
        ? "workspace"
        : sys === "browser"
          ? "browser"
          : sys === "files"
            ? "files"
            : "app";
      return {
        id: win.id,
        title: win.title,
        subtitle: describeWindowSubtitle(win, sys),
        kind,
        minimized: minimized.has(win.id),
        active: focusedWin === win.id && !minimized.has(win.id),
      };
    });
  }, [describeWindowSubtitle, focusedWin, minimized, windowStack, windows]);

  // 系统应用（文件、照片、Hub……）都是桌面窗口：开关读写的是窗口管理器，
  // 打开即创建或唤起窗口，关闭即关窗，不再是互斥的全屏面板。
  // NAS 文件管理器(原生路线;Electron 寄生模式仍用透明桌面整理抽屉)。
  const [fileManagerOpen, setFileManagerOpen] = useSystemAppWindow(
    "files",
    windows,
    openWindow,
    closeWindow,
  );
  const [photosOpen, setPhotosOpen] = useSystemAppWindow(
    "photos",
    windows,
    openWindow,
    closeWindow,
  );
  const [taskSpaceOpen, setTaskSpaceOpen] = useSystemAppWindow(
    "task-space",
    windows,
    openWindow,
    closeWindow,
  );
  const [decisionInboxOpen, setDecisionInboxOpen] = useSystemAppWindow(
    "decision-inbox",
    windows,
    openWindow,
    closeWindow,
  );
  const [showWidget, setShowWidget] = useSystemAppWindow(
    "activity-monitor",
    windows,
    openWindow,
    closeWindow,
  );
  const [accountSecurityOpen, setAccountSecurityOpen] = useSystemAppWindow(
    "settings",
    windows,
    openWindow,
    closeWindow,
  );
  const [settingsBusy, setSettingsBusy] = useState(false);
  useEffect(() => {
    if (
      !isDeviceOperator &&
      !["appearance", "wallpaper", "models", "agent"].includes(
        accountSecuritySection,
      )
    ) {
      setAccountSecuritySection("appearance");
    }
  }, [accountSecuritySection, isDeviceOperator]);
  const [browserOpen, setBrowserOpen] = useSystemAppWindow(
    "browser",
    windows,
    openWindow,
    closeWindow,
  );
  const [browserSearchRequest, setBrowserSearchRequest] =
    useState<BrowserSearchRequest | null>(null);
  const browserSearchRevision = useRef(0);
  const openBrowser = useCallback(
    (query?: string) => {
      if (query?.trim()) {
        setBrowserSearchRequest({
          query: query.trim(),
          revision: ++browserSearchRevision.current,
        });
      }
      setBrowserOpen(true);
    },
    [setBrowserOpen],
  );
  const [photoSearchRequest, setPhotoSearchRequest] = useState<{
    query: string;
    selectedPath?: string;
  } | null>(null);
  const [fileOpenRequest, setFileOpenRequest] = useState<{
    path: string;
    selectedPath?: string;
  } | null>(null);
  const [fileOpenTrash, setFileOpenTrash] = useState(false);
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);
  const [trashMenu, setTrashMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dockHover, setDockHover] = useState(false);
  const dockHideTimerRef = useRef<number | null>(null);
  const dockContainerRef = useRef<HTMLDivElement>(null);

  const revealDock = useCallback(() => {
    if (dockHideTimerRef.current !== null) {
      window.clearTimeout(dockHideTimerRef.current);
      dockHideTimerRef.current = null;
    }
    setDockHover(true);
  }, []);

  const scheduleHideDock = useCallback(() => {
    if (dockHideTimerRef.current !== null) {
      window.clearTimeout(dockHideTimerRef.current);
    }
    dockHideTimerRef.current = window.setTimeout(() => {
      dockHideTimerRef.current = null;
      setDockHover(false);
    }, 280);
  }, []);

  useEffect(() => {
    return () => {
      if (dockHideTimerRef.current !== null) {
        window.clearTimeout(dockHideTimerRef.current);
      }
    };
  }, []);

  const dockRevealed =
    dockHover ||
    launchpadOpen ||
    trashMenu !== null ||
    nativeWindowMenu !== null;

  useLayoutEffect(() => {
    const nav =
      dockContainerRef.current?.querySelector<HTMLElement>(".mac-dock");
    if (!nav) return;
    if (dockRevealed) {
      nav.dataset.dockRevealed = "true";
    } else {
      delete nav.dataset.dockRevealed;
    }
  }, [authLoading, dockRevealed]);

  const { status: deviceDirectoryStatus } = useDeviceDirectory(isDeviceOperator);
  const linkedDevices = useMemo(
    () => deviceDirectoryStatus?.devices ?? [],
    [deviceDirectoryStatus],
  );
  const onlineAndroidDeviceCount = useMemo(
    () =>
      linkedDevices.filter(
        (device) => device.online && device.platform === "android",
      ).length,
    [linkedDevices],
  );

  const [serviceHealth, setServiceHealth] =
    useState<ServiceHealthStatus | null>(null);
  useEffect(() => {
    if (!isDeviceOperator) {
      setServiceHealth(null);
      return;
    }
    let alive = true;
    const probeServices = () => {
      fetchServiceHealth()
        .then((status) => {
          if (alive) setServiceHealth(status);
        })
        .catch(() => {
          if (alive) setServiceHealth(null);
        });
    };
    probeServices();
    const timer = window.setInterval(probeServices, 45_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isDeviceOperator]);

  const [trustedMcpCount, setTrustedMcpCount] = useState(0);
  useEffect(() => {
    let alive = true;
    loadMCPConfig()
      .then((config) => {
        if (alive) setTrustedMcpCount(countActiveMcpServers(config));
      })
      .catch(() => {
        if (alive) setTrustedMcpCount(0);
      });
    return () => {
      alive = false;
    };
  }, []);

  const incomingTvHandoffs = useCrossScreenHandoffs("tv-to-desktop", actor);
  const [memorySentinelOpen, setMemorySentinelOpen] = useState(false);
  const intentInsertTextRef = useRef<((snippet: string) => void) | null>(null);

  const handleHandoffTaskToTV = useCallback(
    (task: EchoTaskProjection) => {
      if (!task.threadId) return;
      pushCrossScreenHandoff(
        {
          direction: "desktop-to-tv",
          threadId: task.threadId,
          title: task.title,
          summary: task.summary,
        },
        actor,
      );
      toast.success("已投送到客厅大屏，切到娱乐模式即可继续");
    },
    [actor],
  );

  const handleDismissTvHandoff = useCallback(
    (handoffId: string) => {
      dismissCrossScreenHandoff(handoffId, actor);
    },
    [actor],
  );

  const {
    bucket: ambientBucket,
    setStatus: setAmbientSuggestionStatus,
    generate: generateAmbientSuggestions,
  } = useAmbientSuggestions(".", {
    locale: "zh-CN",
  });

  const handleAcceptDesktopSuggestion = useCallback(
    (suggestion: IntentSuggestion) => {
      if (suggestion.ambientId) {
        void setAmbientSuggestionStatus(
          suggestion.ambientId,
          "accepted",
        ).catch(() => {});
      }
    },
    [setAmbientSuggestionStatus],
  );

  const handleDismissDesktopSuggestion = useCallback(
    (suggestion: IntentSuggestion) => {
      if (suggestion.ambientId) {
        void setAmbientSuggestionStatus(
          suggestion.ambientId,
          "dismissed",
        ).catch(() => {});
      }
    },
    [setAmbientSuggestionStatus],
  );
  return { authStatus, authError, user, isAuthenticated, authLoading, logoutSession, applianceAuthRequired, applianceRole, onSignedOut, navigate, desktopSearchParams, isTvPreview, spotlightOpen, launchpadOpen, controlCenterOpen, notificationsOpen, liquidGlassOpen, aboutOpen, setOverlay, toggleOverlay, closeTransient, query, setQuery, appOpenChoice, setAppOpenChoice, nativeNotifications, setNativeNotifications, notificationServiceAvailable, setNotificationServiceAvailable, accountSecuritySection, setAccountSecuritySection, agentSettingsSection, setAgentSettingsSection, desktopMenu, setDesktopMenu, nativeWindowMenu, setNativeWindowMenu, nativeDesktopItems, setNativeDesktopItems, desktopDrawerOpen, setDesktopDrawerOpen, desktopCategory, setDesktopCategory, desktopSearch, setDesktopSearch, organizerEnabled, dragOverCategory, setDragOverCategory, loadingItems, setLoadingItems, itemsError, setItemsError, contextMenu, setContextMenu, drawerRef, closeButtonRef, mousePassthroughRef, debouncedSearch, isElectronShell, isDeviceOperator, workbenchAvailability, visibleDesktopApps, agentDesktopHealth, taskProjection, taskProjectionLoading, taskProjectionError, refreshTaskProjection, takeoverTaskProjection, resumeTaskProjection, decideTaskApproval, rerunTaskProjection, agentRoster, desktopAgents, taskSpaceFocus, setTaskSpaceFocus, actor, desktopAutomationBinding, setDesktopAutomationBinding, operatorPipOpen, setOperatorPipOpen, automationSetupOpen, setAutomationSetupOpen, activeAutomationThreadId, setActiveAutomationThreadId, handleAutomationBindingChange, desktopMode, setDesktopMode, focusMode, setFocusMode, desktopModeActorRef, toggleFocusMode, windows, minimized, focusedWin, geometries, windowStack, openWindow, closeWindow, minimizeWindow, restoreWindow, focusWindow, openWorkspace, updateWindowGeometry, hasForegroundWindow, ensureWorkbenchWindow, applyOfficeLayoutPreset, closeSystemAppRef, switcherState, setSwitcherState, describeWindowSubtitle, buildWindowSwitcherItems, fileManagerOpen, setFileManagerOpen, photosOpen, setPhotosOpen, taskSpaceOpen, setTaskSpaceOpen, decisionInboxOpen, setDecisionInboxOpen, showWidget, setShowWidget, accountSecurityOpen, setAccountSecurityOpen, settingsBusy, setSettingsBusy, browserOpen, setBrowserOpen, browserSearchRequest, setBrowserSearchRequest, browserSearchRevision, openBrowser, photoSearchRequest, setPhotoSearchRequest, fileOpenRequest, setFileOpenRequest, fileOpenTrash, setFileOpenTrash, trashEntries, setTrashEntries, trashMenu, setTrashMenu, dockHover, setDockHover, dockHideTimerRef, dockContainerRef, revealDock, scheduleHideDock, dockRevealed, deviceDirectoryStatus, linkedDevices, onlineAndroidDeviceCount, serviceHealth, setServiceHealth, trustedMcpCount, setTrustedMcpCount, incomingTvHandoffs, memorySentinelOpen, setMemorySentinelOpen, intentInsertTextRef, handleHandoffTaskToTV, handleDismissTvHandoff, ambientBucket, setAmbientSuggestionStatus, generateAmbientSuggestions, handleAcceptDesktopSuggestion, handleDismissDesktopSuggestion };
}
export type DesktopCoreState = ReturnType<typeof useDesktopCore>;
