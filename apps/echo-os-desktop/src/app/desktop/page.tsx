import { useDesktopWorkspaces } from "@/appliance/use-desktop-workspaces";
import {
  loadPersistedOpenWindows,
  persistOpenWindows,
  type PersistedDesktopWindowRef,
  type WindowGeometry,
} from "@/appliance/use-desktop-windows";
import { getDesktopWorkAreaSync } from "@/appliance/desktop-screen-bounds";
import { useDesktopWorkspaceRequest } from "@/appliance/use-desktop-workspace-request";
import { useDesktopBrowserRequest } from "@/appliance/use-desktop-browser-request";
import { BROWSER_OPEN_URL_REQUEST_EVENT } from "@/components/browser/browser-store";
import type { BrowserSearchRequest } from "@/app/browser/page";
import { useDesktopAction } from "@/appliance/use-desktop-action";
import { revealFileRequest } from "@/appliance/desktop-actions";
import { DesktopSystemAppContent } from "@/appliance/desktop-system-app-content";
import { chooseShellMode } from "@/core/router/shell-mode";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import {
  findWorkbenchApp,
  isLocalDatabaseRoute,
  workbenchRoutePath,
} from "@/core/workbench/apps";
import { workbenchRoute } from "@/core/router/desktop-workspace-route";
import { useModuleAvailabilitySnapshot } from "@/core/modules/enabled-modules";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";
import { AiNetworkPulse } from "@/appliance/ai-network-pulse";
import {
  DEFAULT_INTENT_SUGGESTIONS,
  IntentDesktopSurface,
  persistDesktopMode,
  readPersistedDesktopMode,
  type DesktopMode,
  type IntentSuggestion,
} from "@/appliance/intent-desktop-surface";
import type { InstantDesktopAction } from "@/appliance/intent-actions";
import { resolveEchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { useAmbientSuggestions } from "@/hooks/use-ambient-suggestions";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AppWindowIcon,
  ArchiveIcon,
  CpuIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  FolderInputIcon,
  ImageIcon,
  Loader2Icon,
  ListChecksIcon,
  MonitorSmartphoneIcon,
  ShieldCheckIcon,
  PictureInPicture2Icon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { OrganizerResult, useDesktopOrganizer } from "./organizer-result";
import {
  APPROVAL_SESSION_CHANGED,
  APPROVAL_SESSION_CHANGED_AFTER_SUBMIT,
  APPROVAL_TASK_INTERRUPTED,
  APPROVAL_UNVERIFIABLE,
  approvalConsentSessionCurrent,
  approvalDecisionErrorMessage,
  assertApprovalConsent,
  captureApprovalConsent,
  isDecidableApproval,
  isInterruptedApproval,
  pendingApprovalCount,
  type ApprovalConsent,
} from "@/appliance/task-approval-consent";
const TaskApprovalDialog = lazy(() =>
  import("@/appliance/task-approval-dialog").then((m) => ({
    default: m.TaskApprovalDialog,
  })),
);
const DesktopOperatorPip = lazy(() =>
  import("@/appliance/desktop-operator-pip").then((m) => ({
    default: m.DesktopOperatorPip,
  })),
);
import {
  formatAutomationBindingLabel,
  type DesktopAutomationBinding,
} from "@/appliance/desktop-automation-target-picker";
import {
  loadAutomationTarget,
  saveAutomationTarget,
} from "@/core/automation/target";
const AmbientMemorySentinelSheet = lazy(() =>
  import("@/appliance/ambient-memory-sentinel-sheet").then((m) => ({
    default: m.AmbientMemorySentinelSheet,
  })),
);
const EphemeralResultSurface = lazy(() =>
  import("@/appliance/ephemeral-result-surface").then((m) => ({
    default: m.EphemeralResultSurface,
  })),
);
const AutomationSetupDrawer = lazy(() =>
  import("@/appliance/automation-setup-drawer").then((m) => ({
    default: m.AutomationSetupDrawer,
  })),
);
import { parseEphemeralResult } from "@/appliance/ephemeral-result-parser";
import type { ProactiveWhisper } from "@/appliance/proactive-ambient-engine";
import { useDesktopAuthSession } from "@/appliance/use-desktop-auth-session";
import { useDesktopIntelligence } from "@/appliance/use-desktop-intelligence";
import {
  fetchServiceHealth,
  type ServiceHealthStatus,
} from "@/appliance/diagnostics";
import { useDeviceDirectory } from "@/appliance/device-directory";
import {
  dismissCrossScreenHandoff,
  pushCrossScreenHandoff,
  useCrossScreenHandoffs,
  type CrossScreenHandoff,
} from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { loadMCPConfig } from "@/core/mcp/api";
import { uploadFiles } from "@/core/uploads/api";

import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { useDebounce } from "@/hooks";
import type {
  NativeDesktopItem,
  NativeNotification,
  NativeWindow,
} from "@/types/electron";
import {
  applianceAppsForDock,
  applianceAppsForLibrary,
  appOpenUrl,
  fetchApplianceApps,
  startApplianceApp,
  stopApplianceApp,
  useApplianceApps,
  type ApplianceApp,
} from "@/appliance/apps";
import { Dock, DockItem } from "@/appliance/dock";
import {
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  desktopWallpaperSources,
} from "@/appliance/desktop-wallpaper";
import { useDesktopAppearance } from "@/appliance/use-desktop-appearance";
import { useLiquidGlassPointer } from "@/appliance/use-liquid-glass-pointer";
import { useSystemControls } from "@/appliance/use-system-controls";
import { useSystemUpdates } from "@/appliance/use-system-updates";
import { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import { MacNativeLiquidGlass } from "@/appliance/native-liquid-glass";
import {
  findNativeFileManagerApp,
  findNativeSystemSettingsApp,
  isNativeSystemSettingsApp,
  nativeWindowMatchesApp,
  useNativeApps,
} from "@/appliance/apps-native";
import {
  hasDeviceOperatorAccess,
  type ApplianceAuthStatus,
} from "@/appliance/auth";
import { requestHighRiskApproval } from "@/appliance/approval";
import { useAgentDesktopHealth } from "@/appliance/agent-health";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";
import { normalizeSettingsSection } from "@/components/workspace/settings/settings-sections";
import { ApplianceSessionGate } from "@/appliance/login";
import { listTrash, type TrashEntry } from "@/appliance/files";
import { MacDockTrash } from "@/appliance/mac-dock-trash";
import { EchoMark } from "@/components/brand/echo-mark";
import type { HubApp } from "@/appliance/hub";
import { OPEN_ECHO_HUB_EVENT } from "@/core/apps/app-presentation";
import { resolveSystemSettingsSurface } from "@/appliance/system-settings-surface";
import { useAgents } from "@/core/agents/hooks";
import { canonicalAgentId } from "@/core/agents/aliases";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  decideEchoTaskApproval,
  startEchoTask,
  useEchoTaskProjection,
  type EchoTaskProjection,
} from "@/appliance/task-space";
import { taskStatusView } from "@/appliance/task-presentation";
import { DockTaskRail } from "@/appliance/dock-task-rail";
import {
  SystemAppWindowProvider,
  systemAppForWindow,
  systemAppWindow,
  useSystemAppWindow,
  type SystemAppId,
} from "@/appliance/system-app-window";
import {
  AppWindow,
  computeWindowPresetGeometry,
  dispatchWindowTile,
} from "@/appliance/app-window";
import type { WindowSwitcherItem } from "@/appliance/window-switcher-hud";
import {
  loadAgentWorkspaceConfig,
  RELAY_CONTEXT_TO_WORKBENCH_EVENT,
  resolveAgentAppUrl,
  type RelayContextToWorkbenchPayload,
} from "@/appliance/agent-workspace";
import { desktopAgentDraft } from "@/appliance/desktop-agent-context";
import { eventBus } from "@/core/events";
import {
  MAC_SYSTEM_APPS,
  MacDesktopIcon,
  MacMenuBar,
} from "@/appliance/shell/mac-shell-core";
import {
  MacAppIcon,
  MacDesktopWallpaperArtwork,
} from "@/appliance/shell/mac-app-icon";
import {
  MacDynamicPill,
  type DynamicPillLiveTask,
} from "@/appliance/shell/mac-dynamic-pill";
import type { MacActionableNotificationItem } from "@/appliance/shell/mac-control-center";
import { MacWorkspaceDropdown } from "@/appliance/shell/mac-workspace-dropdown";
import type {
  MacShellApp,
  OfficeLayoutPreset,
} from "@/appliance/shell/mac-shell-types";
import type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
} from "@/appliance/shell/mac-spotlight";
const MacSpotlight = lazy(() =>
  import("@/appliance/shell/mac-spotlight").then((m) => ({
    default: m.MacSpotlight,
  })),
);
const MacLaunchpad = lazy(() =>
  import("@/appliance/shell/mac-launchpad").then((m) => ({
    default: m.MacLaunchpad,
  })),
);
const MacControlCenter = lazy(() =>
  import("@/appliance/shell/mac-control-center").then((m) => ({
    default: m.MacControlCenter,
  })),
);
const MacNotificationCenter = lazy(() =>
  import("@/appliance/shell/mac-control-center").then((m) => ({
    default: m.MacNotificationCenter,
  })),
);
const MacLiquidGlassPanel = lazy(() =>
  import("@/appliance/shell/mac-system-dialogs").then((m) => ({
    default: m.MacLiquidGlassPanel,
  })),
);
const MacAboutDialog = lazy(() =>
  import("@/appliance/shell/mac-system-dialogs").then((m) => ({
    default: m.MacAboutDialog,
  })),
);
import {
  ARCHIVE_FOLDER_MAP,
  buildOrderedDesktopShellApps,
  CORE_DOCK_APP_ROUTES,
  countActiveMcpServers,
  DESKTOP_APPS,
  DESKTOP_CATEGORIES,
  DESKTOP_WORKBENCH_APP,
  ECHO_APP_STORE_ID,
  filterVisibleDesktopApps,
  getDesktopItemCategory,
  groupDesktopItems,
  IS_NATIVE_DESKTOP,
  OPERATOR_ONLY_APP_ROUTES,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
  stageWorkbenchComposerFiles,
  type DesktopApp,
  type DesktopCategory,
} from "./desktop-apps-registry";
import {
  ApprovalCountBadge,
  DesktopLoginGate,
} from "./desktop-login-gate";

export {
  buildOrderedDesktopShellApps,
  CORE_DOCK_APP_ROUTES,
  DESKTOP_APPS,
  filterVisibleDesktopApps,
  OPERATOR_ONLY_APP_ROUTES,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
};
import type { LinkedDevice } from "@/appliance/device-link";
const PhoneMirrorApp = lazy(() =>
  import("@/appliance/phone-mirror-app").then((m) => ({
    default: m.PhoneMirrorApp,
  })),
);
import {
  pushCrossDeviceClipboard,
  type CrossDeviceClipboardItem,
} from "@/appliance/super-device-clipboard";
import { readIntentHistory } from "@/appliance/intent-history";
import { SuperDeviceHandoffBanner } from "@/appliance/super-device-handoff-banner";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";

const OPEN_EDGE_SUPERHUB_EVENT = "echo:open-edge-superhub";
const MacLiquidGlassOptics = lazy(() =>
  import("@/appliance/liquid-glass-optics").then((m) => ({
    default: m.MacLiquidGlassOptics,
  })),
);
const MacLiquidGlassWebGL = lazy(() =>
  import("@/appliance/liquid-glass-webgl").then((m) => ({
    default: m.MacLiquidGlassWebGL,
  })),
);
const EdgeSuperHubDrawer = lazy(() =>
  import("@/appliance/edge-superhub-drawer").then((m) => ({
    default: m.EdgeSuperHubDrawer,
  })),
);
const UniversalEdgeControl = lazy(() =>
  import("@/appliance/universal-edge-control").then((m) => ({
    default: m.UniversalEdgeControl,
  })),
);
const SuperDevicePopover = lazy(() =>
  import("@/appliance/super-device-popover").then((m) => ({
    default: m.SuperDevicePopover,
  })),
);

const OPEN_DESKTOP_START_GUIDE_EVENT = "echo:open-desktop-start-guide";
const DesktopStartGuide = lazy(() =>
  import("@/appliance/desktop-start-guide").then((m) => ({
    default: m.DesktopStartGuide,
  })),
);
const AppOpenChoice = lazy(() =>
  import("@/appliance/app-open-choice").then((m) => ({
    default: m.AppOpenChoice,
  })),
);
const LocalDatabaseApp = lazy(() =>
  import("@/appliance/local-database-app").then((m) => ({
    default: m.LocalDatabaseApp,
  })),
);
const HighRiskApprovalDialog = lazy(() =>
  import("@/appliance/high-risk-approval-dialog").then((m) => ({
    default: m.HighRiskApprovalDialog,
  })),
);
const WindowSwitcherHud = lazy(() =>
  import("@/appliance/window-switcher-hud").then((m) => ({
    default: m.WindowSwitcherHud,
  })),
);
const MacSystemActionDialog = lazy(() =>
  import("@/appliance/shell/mac-system-action-dialog").then((m) => ({
    default: m.MacSystemActionDialog,
  })),
);
const MissionControl = lazy(() =>
  import("@/appliance/mission-control").then((m) => ({
    default: m.MissionControl,
  })),
);

type AuthSnapshot = ReturnType<typeof useAuth>;

interface AuthenticatedDesktopShellProps {
  authStatus: AuthSnapshot["authStatus"];
  authError: AuthSnapshot["authError"];
  user: AuthSnapshot["user"];
  isAuthenticated: AuthSnapshot["isAuthenticated"];
  authLoading: AuthSnapshot["isLoading"];
  logoutSession: AuthSnapshot["logout"];
  applianceAuthRequired: boolean | null;
  applianceRole: ApplianceAuthStatus["role"];
  onSignedOut: () => void;
}

function AuthenticatedDesktopShell({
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
  const [launchpadMounted, setLaunchpadMounted] = useState(launchpadOpen);
  useEffect(() => {
    if (launchpadOpen) setLaunchpadMounted(true);
  }, [launchpadOpen]);
  const [query, setQuery] = useState("");
  const [appOpenChoice, setAppOpenChoice] = useState<DesktopApp | null>(null);
  const [nativeNotifications, setNativeNotifications] = useState<
    NativeNotification[]
  >([]);
  const [dismissedDesktopNotifIds, setDismissedDesktopNotifIds] = useState<
    string[]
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
      if (preset === "phone-collab") {
        const leftGeom = computeWindowPresetGeometry("left");
        const rightGeom = computeWindowPresetGeometry("right");
        ensureWorkbenchWindow(leftGeom);
        const existingPhone = windows.find((entry) =>
          entry.id.startsWith("phone-mirror:"),
        );
        const targetWinId = existingPhone?.id || "phone-mirror:collab";
        openWindow(
          {
            id: targetWinId,
            title: existingPhone?.title || "手机协同",
            url: "/phone-mirror",
            integratedChrome: true,
            content: (
              <Suspense fallback={null}>
                <PhoneMirrorApp
                  onClose={() => closeWindow(targetWinId)}
                  onRelayToWorkbench={relayContextToWorkbench}
                  onOpenDeviceLink={() => {
                    setDeviceLinkIntent("phone-mirror");
                    setDeviceLinkOpen(true);
                  }}
                />
              </Suspense>
            ),
          },
          rightGeom,
        );
        toast.info("已切换：手机协同双栏（工作台 + 手机）");
        return;
      }
      setFocusMode(true);
      const maxGeom = computeWindowPresetGeometry("maximize");
      ensureWorkbenchWindow(maxGeom);
      toast.info("已切换：极简专注（全屏工作台）");
    },
    [closeWindow, ensureWorkbenchWindow, openWindow, windows],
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
  const [stagedHubItems, setStagedHubItems] = useState<
    readonly CrossDeviceClipboardItem[]
  >([]);
  const stagedHubPreview = useMemo(
    () =>
      stagedHubItems
        .slice(0, 3)
        .map((item) => item.fileName || item.text)
        .filter(Boolean)
        .join(" / "),
    [stagedHubItems],
  );
  const recentIntentPrompt = useMemo(
    () => readIntentHistory(actor)[0] ?? null,
    [actor, taskProjection?.counts.active, taskProjection?.counts.completed],
  );

  const {
    ephemeralResultTask,
    setEphemeralResultTask,
    ephemeralReadyTask,
    proactiveWhisper,
    ambientContextCards,
    contextNodes,
    refreshingInsights,
    recordDesktopContext,
    removeDesktopContextNode,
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
    stagedHubCount: stagedHubItems.length,
    stagedHubPreview,
    recentIntentPrompt,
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
    adaptiveAccent,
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
  const [superDeviceOpen, setSuperDeviceOpen] = useState(false);
  const [superDeviceMounted, setSuperDeviceMounted] =
    useState(superDeviceOpen);
  useEffect(() => {
    if (superDeviceOpen) setSuperDeviceMounted(true);
  }, [superDeviceOpen]);
  const onlinePhoneCount = onlineAndroidDeviceCount;
  const superDeviceTriggerStub = (
    <div className="relative">
      <button
        type="button"
        data-testid="super-device-trigger"
        className={cn("mac-status-icon relative", superDeviceOpen && "is-active")}
        aria-label="超级终端"
        aria-expanded={superDeviceOpen}
        title="超级终端 · 3D 空间流转与多屏协同"
        onMouseEnter={() => void import("@/appliance/super-device-popover")}
        onClick={() => {
          setSuperDeviceMounted(true);
          setSuperDeviceOpen(true);
        }}
      >
        <MonitorSmartphoneIcon className="size-[15px]" aria-hidden />
        {onlinePhoneCount > 0 && (
          <span
            aria-hidden
            className="absolute right-1 top-1 size-1.5 rounded-full bg-emerald-500 ring-1 ring-background"
          />
        )}
      </button>
    </div>
  );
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
    setDismissedDesktopNotifIds((prev) =>
      Array.from(
        new Set([...prev, ...desktopEventNotifications.map((item) => item.id)]),
      ),
    );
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
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        !event.shiftKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        const quadMap: Record<string, Parameters<typeof dispatchWindowTile>[1]> = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "top",
          ArrowDown: "bottom",
          KeyU: "top-left",
          KeyI: "top-right",
          KeyJ: "bottom-left",
          KeyK: "bottom-right",
          KeyC: "center",
          Enter: "maximize",
        };
        const mode = quadMap[event.code] ?? quadMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
      }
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
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isEditableTarget &&
        focusedWin
      ) {
        const shiftTileMap: Record<
          string,
          Parameters<typeof dispatchWindowTile>[1]
        > = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "maximize",
          ArrowDown: "center",
        };
        const mode = shiftTileMap[event.code] ?? shiftTileMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        !event.shiftKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        const quadMap: Record<string, Parameters<typeof dispatchWindowTile>[1]> = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "top",
          ArrowDown: "bottom",
          KeyU: "top-left",
          KeyI: "top-right",
          KeyJ: "bottom-left",
          KeyK: "bottom-right",
          KeyC: "center",
          Enter: "maximize",
        };
        const mode = quadMap[event.code] ?? quadMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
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
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        !event.shiftKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        const quadMap: Record<string, Parameters<typeof dispatchWindowTile>[1]> = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "top",
          ArrowDown: "bottom",
          KeyU: "top-left",
          KeyI: "top-right",
          KeyJ: "bottom-left",
          KeyK: "bottom-right",
          KeyC: "center",
          Enter: "maximize",
        };
        const mode = quadMap[event.code] ?? quadMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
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
          <PhoneMirrorApp
            deviceId={device.id}
            onClose={() => closeWindow(id)}
            onRelayToWorkbench={relayContextToWorkbench}
            onOpenDeviceLink={() => {
              setDeviceLinkIntent("phone-mirror");
              setDeviceLinkOpen(true);
            }}
          />
        </Suspense>
      ),
    });
  };

  const openApp = (app: DesktopApp, routeOverride?: string) => {
    const registeredApp = findWorkbenchApp(app.route);
    if (
      registeredApp?.delivery === "remote" &&
      workbenchAvailability?.get(registeredApp.moduleId) !== true
    ) {
      toast.info("应用尚未安装、已停用或状态未确认，请在应用中心查看。");
      return;
    }
    if (
      !isDeviceOperator &&
      OPERATOR_ONLY_APP_ROUTES.has(workbenchRoutePath(app.route))
    ) {
      toast.info("家庭成员不能打开设备级管理工具");
      return;
    }
    if (app.route === "/browser") {
      void recordDesktopContext({
        kind: "window",
        label: app.name || "AI 浏览器",
        source: "desktop-window",
        appHint: "browser",
      });
      openBrowser();
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/photos") {
      void recordDesktopContext({
        kind: "window",
        label: app.name || "相册",
        source: "desktop-window",
        appHint: "photos",
      });
      setPhotosOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/tv") {
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      navigate(chooseShellMode("tv"));
      return;
    }
    if (app.route === "/storage-center") {
      setStorageCenterOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/phone-mirror") {
      setDeviceLinkIntent("phone-mirror");
      setDeviceLinkOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/device-link") {
      setDeviceLinkIntent("devices");
      setDeviceLinkOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/hub") {
      void recordDesktopContext({
        kind: "window",
        label: app.name || "应用中心",
        source: "desktop-window",
        appHint: "hub",
      });
      setHubOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    void recordDesktopContext({
      kind: "window",
      label: app.name || app.route,
      source: "desktop-window",
      appHint: workbenchRoutePath(app.route).slice(1) || "workspace",
      uri: app.route,
    });
    if (workbenchRoutePath(app.route) === "/workspace") {
      openSystemSettings();
      return;
    }
    if (isLocalDatabaseRoute(app.route)) {
      const route = routeOverride || app.route;
      openWindow({
        id: `agent-app:${route}`,
        title: app.name,
        url: resolveAgentAppUrl(route),
        content: (
          <Suspense fallback={null}>
            <LocalDatabaseApp
              initialRoute={route}
              onOpenWorkbench={openWorkspace}
            />
          </Suspense>
        ),
      });
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    // Agent 工作台类应用直接作为 React 内容开进桌面窗口。
    if (app.windowed) {
      openWorkspace(routeOverride || app.route, { title: app.name });
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    navigate(app.route);
  };

  const chooseAppPresentation = (
    app: DesktopApp,
    options?: { ask?: boolean },
  ) => {
    if (shouldOpenDesktopAppDirectly(app.route, options)) {
      openApp(app);
      return;
    }
    setOverlay("launchpad", false);
    setOverlay("spotlight", false);
    setAppOpenChoice(app);
  };

  // Echo OS:Dock 的"本地应用"段只接真实数据(Docker 应用注册器)。
  // API 不可用或没有应用时保持为空，不能用不可启动的占位图标伪报能力。
  const { apps: applianceApps, refresh: refreshApplianceApps } =
    useApplianceApps(true);
  // 原生 shell:本地已装应用(仅 Electron 会话 shell;web 端为空,Dock 不变)。
  const reportNativeAppLaunchError = useCallback(
    (message: string) => toast.error(message),
    [],
  );
  const {
    apps: nativeApps,
    windows: nativeWindows,
    open: openNativeApp,
    focus: focusNativeWindow,
    minimize: minimizeNativeWindow,
    close: closeNativeWindow,
  } = useNativeApps({
    onLaunchError: reportNativeAppLaunchError,
  });
  const appStoreApp = nativeApps.find((app) => app.id === ECHO_APP_STORE_ID);
  const nativeFileManagerApp = findNativeFileManagerApp(nativeApps);
  const dockNativeApps = nativeApps.filter(
    (app) =>
      app.id !== ECHO_APP_STORE_ID &&
      app.id !== nativeFileManagerApp?.id &&
      !isNativeSystemSettingsApp(app),
  );
  const openAppStore = useCallback(() => {
    setHubOpen(true);
  }, [setHubOpen]);
  useEffect(() => {
    const openHubFromCatalog = () => openAppStore();
    window.addEventListener(OPEN_ECHO_HUB_EVENT, openHubFromCatalog);
    return () =>
      window.removeEventListener(OPEN_ECHO_HUB_EVENT, openHubFromCatalog);
  }, [openAppStore]);
  const openFinder = () => {
    if (nativeFileManagerApp) {
      openNativeApp(nativeFileManagerApp);
      return;
    }
    openFiles();
  };
  const libraryApplianceApps = useMemo(
    () => applianceAppsForLibrary(applianceApps),
    [applianceApps],
  );
  const dockApplianceApps = useMemo(
    () => applianceAppsForDock(applianceApps),
    [applianceApps],
  );
  const openApplianceApp = (app: ApplianceApp) => {
    if (app.state !== "running") {
      if (!isDeviceOperator) {
        toast.info("请让设备管理员先启动这个应用");
        return;
      }
      setPendingAppControl({ operation: "start", app });
      return;
    }
    const url = appOpenUrl(app);
    // 原生路线:开成桌面内窗口;Electron 寄生模式仍走新标签(无窗口系统)。
    if (!url) return;
    if (IS_NATIVE_DESKTOP || !isElectronShell) {
      openWindow({ id: app.id, title: app.name, url });
    } else {
      window.open(url, "_blank", "noopener");
    }
  };

  const executeInstantDesktopAction = (
    action: InstantDesktopAction,
  ): boolean => {
    switch (action.kind) {
      case "open-tv":
        navigate(chooseShellMode("tv"));
        return true;
      case "open-settings":
        setDesktopMode("workspace");
        openSystemSettingsSection(
          action.settingsSection ??
            (isDeviceOperator ? "account" : "appearance"),
        );
        return true;
      case "open-finder":
        setDesktopMode("workspace");
        openFinder();
        return true;
      case "open-photos":
        setDesktopMode("workspace");
        setPhotosOpen(true);
        return true;
      case "search-photos":
        setDesktopMode("workspace");
        if (action.payload) {
          setPhotoSearchRequest({ query: action.payload });
        }
        setPhotosOpen(true);
        return true;
      case "open-hub":
        setDesktopMode("workspace");
        setHubOpen(true);
        return true;
      case "open-browser":
        setDesktopMode("workspace");
        openBrowser();
        return true;
      case "search-browser":
      case "open-url":
        setDesktopMode("workspace");
        openBrowser(action.payload);
        return true;
      case "open-launchpad":
        setOverlay("launchpad", true);
        return true;
      case "theme-dark":
        handleSelectDesktopTheme("theme-glass");
        return true;
      case "theme-light":
        handleSelectDesktopTheme("theme-white");
        return true;
      case "open-workspace-mode":
        persistDesktopMode("workspace");
        setDesktopMode("workspace");
        toast.success("已展开多窗口任务视图");
        return true;
      case "layout-coding":
        applyOfficeLayoutPreset("coding");
        return true;
      case "layout-research":
        applyOfficeLayoutPreset("research");
        return true;
      case "layout-focus":
        applyOfficeLayoutPreset("focus");
        return true;
      case "open-computer-console":
        setDesktopMode("workspace");
        openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
        return true;
      case "open-automation-setup":
        setAutomationSetupOpen(true);
        return true;
      case "open-latest-result": {
        const ready =
          ephemeralReadyTask ??
          taskProjection?.tasks.find(
            (task) =>
              task.displayStatus === "completed" &&
              Boolean(parseEphemeralResult(task)),
          ) ??
          null;
        if (ready) {
          setEphemeralResultTask(ready);
        } else {
          setTaskSpaceOpen(true);
        }
        return true;
      }
      default:
        return false;
    }
  };

  const confirmAppControl = async (password: string) => {
    if (!pendingAppControl) return;
    const { app, operation } = pendingAppControl;
    const approval = await requestHighRiskApproval(
      operation === "start" ? "app.start" : "app.stop",
      app.id,
      password,
    );
    if (operation === "start") {
      await startApplianceApp(app.id, approval.approvalToken);
    } else {
      await stopApplianceApp(app.id, approval.approvalToken);
      closeWindow(app.id);
    }
    refreshApplianceApps();
    setPendingAppControl(null);
    toast.success(`${app.name} 已${operation === "start" ? "启动" : "停止"}`);
  };

  const resolveHubApplianceApp = async (
    hubApp: HubApp,
  ): Promise<ApplianceApp | null> => {
    const containerId = hubApp.installation.containerId;
    if (!containerId) return null;
    const cached = applianceApps.find((app) => app.id === containerId);
    if (cached) return cached;
    try {
      const latest = await fetchApplianceApps();
      if (!latest.available) return null;
      return latest.apps.find((app) => app.id === containerId) ?? null;
    } catch {
      return null;
    }
  };

  const openHubApplianceApp = async (hubApp: HubApp) => {
    const app = await resolveHubApplianceApp(hubApp);
    if (!app) {
      refreshApplianceApps();
      toast.error("应用入口仍在同步，请刷新 Hub 后重试");
      return;
    }
    setHubOpen(false);
    openApplianceApp(app);
  };

  const isAppWindowOpen = (route: string) =>
    windows.some((win) => {
      if (win.id === `agent-app:${route}`) return true;
      const path = (win.workspaceRoute ?? win.url).split(/[?#]/)[0];
      return route === "/workspace/realtime/new"
        ? path?.startsWith("/workspace/realtime/")
        : path === route.split(/[?#]/)[0];
    });

  const activeTaskCount = taskProjection?.counts.active ?? 0;
  const decidableApprovalCount = pendingApprovalCount(taskProjection);
  const waitingApprovalCount =
    decidableApprovalCount > 0
      ? decidableApprovalCount
      : (taskProjection?.counts.waitingApproval ?? 0);

  const dismissDesktopEventNotification = useCallback((id: string) => {
    setDismissedDesktopNotifIds((prev) =>
      prev.includes(id) ? prev : [...prev, id],
    );
  }, []);

  const dynamicPillLiveTasks = useMemo<DynamicPillLiveTask[]>(() => {
    const tasks = taskProjection?.tasks ?? [];
    return tasks
      .filter(
        (task) =>
          isDecidableApproval(task) ||
          task.status === "waiting_approval" ||
          ACTIVE_TASK_STATUSES.includes(task.status) ||
          FAILED_TASK_STATUSES.includes(task.status),
      )
      .slice(0, 5)
      .map((task) => {
        const view = taskStatusView(task);
        const agentName =
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          task.agentId ??
          undefined;
        const needsApproval =
          isDecidableApproval(task) || task.status === "waiting_approval";
        const tone: DynamicPillLiveTask["tone"] = needsApproval
          ? "amber"
          : FAILED_TASK_STATUSES.includes(task.status)
            ? "rose"
            : "core";
        return {
          id: task.id,
          title: task.title,
          statusLabel: view.label,
          agentName,
          tone,
          needsApproval,
        };
      });
  }, [desktopAgents, taskProjection?.tasks]);

  const desktopEventNotifications = useMemo<
    MacActionableNotificationItem[]
  >(() => {
    const dismissed = new Set(dismissedDesktopNotifIds);
    const items: MacActionableNotificationItem[] = [];
    const fallbackNow = new Date().toISOString();

    if (waitingApprovalCount > 0) {
      const approvalId = `approval-queue-${waitingApprovalCount}`;
      if (!dismissed.has(approvalId)) {
        items.push({
          id: approvalId,
          appName: "安全审批",
          summary: `${waitingApprovalCount} 项高风险操作待你批准`,
          body: "打开任务空间确认或拒绝操作授权",
          updatedAt: fallbackNow,
          tone: "amber",
          actionLabel: "打开审批",
          onAction: () => openTaskSpace(),
          onDismiss: () => dismissDesktopEventNotification(approvalId),
        });
      }
    }

    const noteworthyTasks = (taskProjection?.tasks ?? [])
      .filter(
        (task) =>
          isDecidableApproval(task) ||
          task.status === "waiting_approval" ||
          FAILED_TASK_STATUSES.includes(task.status) ||
          ACTIVE_TASK_STATUSES.includes(task.status),
      )
      .slice(0, 4);

    for (const task of noteworthyTasks) {
      const cardId = `task-${task.id}`;
      if (dismissed.has(cardId)) continue;
      const view = taskStatusView(task);
      const needsApproval =
        isDecidableApproval(task) || task.status === "waiting_approval";
      const isFailed = FAILED_TASK_STATUSES.includes(task.status);
      const cleanTitle = task.title.trim();
      const cleanSummary = task.summary?.trim() ?? "";
      const cleanReason = task.terminalReason?.trim() ?? "";
      const dedupedBody =
        cleanReason && cleanReason !== cleanTitle
          ? cleanReason
          : cleanSummary && cleanSummary !== cleanTitle
            ? cleanSummary
            : undefined;
      items.push({
        id: cardId,
        appName:
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          "Echo AI",
        summary: `${view.label} · ${task.title}`,
        body: dedupedBody,
        updatedAt: task.updatedAt || task.startedAt || fallbackNow,
        tone: needsApproval ? "amber" : isFailed ? "rose" : "core",
        actionLabel: "查看任务",
        onAction: () => openTaskSpace(task.id),
        onDismiss: () => dismissDesktopEventNotification(cardId),
      });
    }

    if (
      serviceHealth &&
      (serviceHealth.state === "warning" ||
        serviceHealth.state === "critical" ||
        serviceHealth.alerts.total > 0)
    ) {
      const healthId = `service-health-${serviceHealth.state}-${serviceHealth.alerts.total}`;
      if (!dismissed.has(healthId)) {
        items.push({
          id: healthId,
          appName: "系统诊断",
          summary: `系统服务告警 (${serviceHealth.alerts.total})`,
          body:
            serviceHealth.alerts.codes.length > 0
              ? `告警码：${serviceHealth.alerts.codes.join("、")}`
              : "建议交由工作台诊断修复",
          updatedAt: fallbackNow,
          tone: serviceHealth.state === "critical" ? "rose" : "amber",
          actionLabel: "排查告警",
          onAction: () =>
            relayContextToWorkbench({
              title: "系统服务诊断",
              prompt: `帮我检查系统服务健康告警（共 ${serviceHealth.alerts.total} 项${serviceHealth.alerts.codes.length > 0 ? `：${serviceHealth.alerts.codes.join("、")}` : ""}）`,
            }),
          onDismiss: () => dismissDesktopEventNotification(healthId),
        });
      }
    }

    for (const handoff of incomingTvHandoffs.slice(0, 2)) {
      const handoffCardId = `handoff-${handoff.id}`;
      if (dismissed.has(handoffCardId)) continue;
      items.push({
        id: handoffCardId,
        appName: "跨屏接力",
        summary: handoff.title || "客厅大屏任务接力",
        body: handoff.summary ?? "点击在工作台继续此会话",
        updatedAt: handoff.updatedAt || fallbackNow,
        tone: "emerald",
        actionLabel: "继续处理",
        onAction: () => {
          handleDismissTvHandoff(handoff.id);
          relayContextToWorkbench({
            title: handoff.title || "客厅大屏接力",
            prompt: handoff.summary || handoff.title || "继续客厅大屏会话",
          });
        },
        onDismiss: () => {
          handleDismissTvHandoff(handoff.id);
          dismissDesktopEventNotification(handoffCardId);
        },
      });
    }

    return items;
  }, [
    desktopAgents,
    dismissDesktopEventNotification,
    dismissedDesktopNotifIds,
    handleDismissTvHandoff,
    incomingTvHandoffs,
    relayContextToWorkbench,
    serviceHealth,
    taskProjection?.tasks,
    waitingApprovalCount,
  ]);
  const hasNativeSystemInfo =
    typeof window !== "undefined" &&
    Boolean(window.echo?.desktop?.getSystemInfo);

  const isDesktopAppRunning = (app: DesktopApp) =>
    app.route === "/browser"
      ? browserOpen
      : app.route === "/photos"
        ? photosOpen
        : app.route === "/storage-center"
          ? storageCenterOpen
          : app.route === "/device-link"
            ? deviceLinkOpen ||
              windows.some((win) => win.id.startsWith("phone-mirror:"))
            : app.route === "/hub"
              ? hubOpen
              : workbenchRoutePath(app.route) === "/workspace"
                ? accountSecurityOpen
                : Boolean(app.windowed && isAppWindowOpen(app.route));

  const macShellApps: MacShellApp[] = buildOrderedDesktopShellApps({
    desktopShellApps: visibleDesktopApps.map((app) => ({
      id: `echo:${app.route}`,
      name: app.name,
      subtitle: app.subtitle,
      icon: app.icon,
      iconUrl:
        app.route === "/hub"
          ? appStoreApp?.iconDataUrl || undefined
          : undefined,
      gradient: app.color,
      iconState:
        app.route === "/workspace/realtime/new" && activeTaskCount > 0
          ? ("thinking" as const)
          : undefined,
      running: isDesktopAppRunning(app),
      onOpen: () => chooseAppPresentation(app),
    })),
    filesApp: {
      id: "system:files",
      name: "文件",
      subtitle: "NAS 与本机文件",
      icon: FolderIcon,
      gradient:
        "linear-gradient(150deg, #60a5fa 0%, #2563eb 60%, #1d4ed8 100%)",
      running: fileManagerOpen,
      onOpen: openFinder,
    },
    tasksApp: {
      id: "system:tasks",
      name: "任务空间",
      subtitle: "Agent 任务、进度与审批",
      icon: ListChecksIcon,
      gradient:
        "linear-gradient(150deg, #a5b4fc 0%, #6366f1 60%, #4338ca 100%)",
      running: taskSpaceOpen,
      onOpen: () => setTaskSpaceOpen(true),
    },
    decisionInboxApp: {
      id: "system:decision-inbox",
      name: "审批收件箱",
      subtitle: "等待你确认的操作",
      icon: ShieldCheckIcon,
      gradient: "linear-gradient(150deg, #fcd34d, #d97706)",
      running: decisionInboxOpen,
      onOpen: () => setDecisionInboxOpen(true),
    },
    activityMonitorApp: {
      id: "system:activity-monitor",
      name: "活动监视器",
      subtitle: "CPU、内存与运行时间",
      icon: CpuIcon,
      gradient:
        "linear-gradient(150deg, #1e293b 0%, #0f172a 60%, #020617 100%)",
      running: showWidget,
      onOpen: () => setShowWidget(true),
    },
    showDecisionInbox: shouldShowDecisionInboxApp(
      decidableApprovalCount,
      decisionInboxOpen,
    ),
    showActivityMonitor: shouldShowActivityMonitorApp(
      hasNativeSystemInfo,
      showWidget,
    ),
    containerApps: libraryApplianceApps.map((app) => ({
      id: `appliance:${app.id}`,
      name: app.name,
      subtitle: app.description || app.status,
      icon: AppWindowIcon,
      iconUrl: app.icon || undefined,
      gradient: "linear-gradient(145deg, #f8fafc, #b8c2d0)",
      running: app.state === "running",
      muted: app.state !== "running",
      onOpen: () => openApplianceApp(app),
    })),
    nativeApps: nativeApps.slice(0, 12).map((app) => ({
      id: `native:${app.id}`,
      name: app.name,
      subtitle: app.source === "flatpak" ? "沙箱应用" : "本地应用",
      icon: AppWindowIcon,
      iconUrl: app.iconDataUrl || undefined,
      gradient: "linear-gradient(145deg, #f8fafc, #b8c2d0)",
      running: nativeWindows.some((item) => nativeWindowMatchesApp(item, app)),
      onOpen: () => openNativeApp(app),
    })),
  });

  const documentLibraryApp = macShellApps.find((app) =>
    isLocalDatabaseRoute(app.id.slice("echo:".length)),
  );
  const desktopShortcuts: MacShellApp[] = [
    {
      id: "system:files",
      name: "文件",
      subtitle: "文件",
      icon: FolderIcon,
      gradient: "linear-gradient(145deg, #6bc9ff, #1d78d4)",
      onOpen: openFinder,
    },
    ...(documentLibraryApp ? [documentLibraryApp] : []),
    ...(nativeFileManagerApp
      ? [
          {
            id: "system:disk",
            name: "Echo HD",
            subtitle: "系统磁盘",
            icon: MAC_SYSTEM_APPS.disk.icon,
            gradient: MAC_SYSTEM_APPS.disk.gradient,
            onOpen: openFinder,
          },
        ]
      : []),
  ].filter(Boolean);

  useEffect(() => {
    if (!organizerEnabled) return;
    const off = window.echo?.on?.("desktop:organize-now", () => {
      setDesktopCategory("all");
      setDesktopSearch("");
      setDesktopDrawerOpen(true);
    });
    return () => off?.();
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:透明叠加真实桌面。原生 OS 桌面不透明,跳过。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    document.documentElement.classList.add("desktop-overlay");
    return () => {
      document.documentElement.classList.remove("desktop-overlay");
      void window.echo?.window?.setMousePassthrough?.(false);
    };
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:空白处鼠标穿透到真实桌面。原生 OS 桌面不需要。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    if (!window.echo?.window?.setMousePassthrough) return;

    const setPassthrough = (enabled: boolean) => {
      if (mousePassthroughRef.current === enabled) return;
      mousePassthroughRef.current = enabled;
      void window.echo?.window?.setMousePassthrough?.(enabled).catch(() => {
        mousePassthroughRef.current = !enabled;
      });
    };

    if (desktopDrawerOpen) {
      setPassthrough(false);
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const target = event.target;
      const overInteractive =
        target instanceof Element &&
        !!target.closest("[data-desktop-interactive]");
      setPassthrough(!overInteractive);
    };

    const onPointerLeave = () => setPassthrough(true);

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerleave", onPointerLeave, true);
    setPassthrough(true);

    return () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerleave", onPointerLeave, true);
      setPassthrough(false);
    };
  }, [desktopDrawerOpen, organizerEnabled]);

  useEffect(() => {
    if (!organizerEnabled) return;
    let alive = true;
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        if (!alive) return;
        setLoadingItems(false);
        if (!result.ok) {
          setItemsError(result.error || "读取桌面文件失败");
          setNativeDesktopItems([]);
          return;
        }
        setNativeDesktopItems(result.items);
      })
      .catch((e) => {
        if (!alive) return;
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "读取桌面文件失败");
        setNativeDesktopItems([]);
      });
    return () => {
      alive = false;
    };
  }, [organizerEnabled]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setDesktopDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    const closeMenus = () => {
      setContextMenu(null);
      setDesktopMenu(null);
      setNativeWindowMenu(null);
      setTrashMenu(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    document.addEventListener("click", closeMenus);
    // Capture phase: a new right-click closes the open menu before the
    // target's own onContextMenu opens its menu, so two never stack.
    document.addEventListener("contextmenu", closeMenus, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", closeMenus);
      document.removeEventListener("contextmenu", closeMenus, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const cycleWallpaper = () => {
    cycleWallpaperAppearance();
    setDesktopMenu(null);
  };

  const filteredDesktopItems = useMemo(() => {
    const search = debouncedSearch.trim().toLowerCase();
    return nativeDesktopItems.filter((item) => {
      const matchesCategory =
        desktopCategory === "all" ||
        getDesktopItemCategory(item) === desktopCategory;
      if (!matchesCategory) return false;
      if (!search) return true;
      return `${item.name} ${item.subtitle} ${item.extension}`
        .toLowerCase()
        .includes(search);
    });
  }, [desktopCategory, debouncedSearch, nativeDesktopItems]);

  const groupedDesktopItems = useMemo(
    () => groupDesktopItems(filteredDesktopItems),
    [filteredDesktopItems],
  );

  const openDesktopFile = (item: NativeDesktopItem) => {
    void window.echo?.desktop?.openItem(item.path);
  };

  const refreshDesktopItems = () => {
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        setLoadingItems(false);
        if (result.ok) {
          setNativeDesktopItems(result.items);
        } else {
          setItemsError(result.error || "刷新失败");
        }
      })
      .catch((e) => {
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "刷新失败");
      });
  };

  const organizer = useDesktopOrganizer(refreshDesktopItems);
  const archiving = organizer.busy === "move";
  const undoing = organizer.busy === "undo";

  const archiveDesktopFile = (srcPath: string, folderName: string) =>
    organizer.run(
      "move",
      async () => {
        const desktop = window.echo?.desktop;
        if (!desktop?.moveItem)
          return { ok: false, failed: 1, error: "桌面整理服务不可用" };
        const listing = await desktop.listItems();
        if (!listing.ok || !listing.desktopPath) {
          return {
            ok: false,
            failed: 1,
            error: "无法读取桌面位置，未执行移动",
          };
        }
        const separator = listing.desktopPath.includes("\\") ? "\\" : "/";
        const destDir =
          listing.desktopPath.replace(/[\\/]$/, "") + separator + folderName;
        return desktop.moveItem(srcPath, destDir);
      },
      true,
    );

  const handleAutoArchive = async () => {
    if (!window.echo?.desktop?.moveItemsBatch) return;
    const fileItems = nativeDesktopItems.filter(
      (item) => item.kind === "file" && getDesktopItemCategory(item) !== "app",
    );
    if (fileItems.length === 0) {
      toast.info("桌面上没有可整理的文件");
      return;
    }
    const batch = fileItems.map((item) => ({
      srcPath: item.path,
      category: getDesktopItemCategory(item),
    }));
    const desktop = window.echo.desktop;
    await organizer.run("move", () => desktop.moveItemsBatch(batch));
  };

  const handleUndo = async () => {
    if (!window.echo?.desktop?.undoMoves) return;
    const desktop = window.echo.desktop;
    await organizer.run("undo", (operationId) =>
      desktop.undoMoves(operationId),
    );
  };

  const handleContextMenuAction = async (
    action: "open" | "archive",
    item: NativeDesktopItem,
  ) => {
    setContextMenu(null);
    if (action === "open") {
      openDesktopFile(item);
    } else if (action === "archive") {
      if (!window.echo?.desktop?.moveItem) return;
      const category = getDesktopItemCategory(item);
      if (category === "app" || category === "folder") {
        toast.info("仅支持归档文件");
        return;
      }
      const folderName = ARCHIVE_FOLDER_MAP[category];
      if (folderName) await archiveDesktopFile(item.path, folderName);
    }
  };

  const submit = () => {
    const value = query.trim().toLowerCase();
    if (!value) return;
    const app = visibleDesktopApps.find((item) => {
      const haystack = `${item.name} ${item.subtitle}`.toLowerCase();
      return (
        haystack.includes(value) || value.includes(item.name.toLowerCase())
      );
    });
    if (app) {
      setOverlay("spotlight", false);
      chooseAppPresentation(app);
      return;
    }
    setOverlay("spotlight", false);
    openBrowser(query.trim());
  };

  const focusedWindowTitle = focusedWin
    ? windows.find((win) => win.id === focusedWin)?.title
    : null;
  const menuBarActiveApp =
    desktopMode === "pure"
      ? "ECHO OS"
      : !focusedWindowTitle || focusedWindowTitle === "文件"
        ? "文件管理器"
        : focusedWindowTitle;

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
  }, [setDesktopMode]);

  const openTaskSpace = (taskId?: string) => {
    setTaskSpaceFocus(taskId ? { taskId } : null);
    setTaskSpaceOpen(true);
  };

  const handleRequestDesktopApprovalDecision = (
    task: EchoTaskProjection,
    approved: boolean,
  ) => {
    if (!isDeviceOperator) {
      toast.info("请由设备管理员确认该操作");
      return;
    }
    if (isInterruptedApproval(task)) {
      toast.error(APPROVAL_TASK_INTERRUPTED);
      openTaskSpace(task.id);
      return;
    }
    if (!isDecidableApproval(task)) {
      openTaskSpace(task.id);
      return;
    }
    if (!task.approval?.version) {
      toast.error(APPROVAL_UNVERIFIABLE);
      return;
    }
    setDesktopApprovalConsent(captureApprovalConsent(task, approved));
  };

  const confirmDesktopApproval = async () => {
    if (!desktopApprovalConsent || desktopApprovalBusyRef.current) return;
    const consent = desktopApprovalConsent;
    desktopApprovalBusyRef.current = true;
    setDesktopApprovalBusy(true);
    try {
      const version = assertApprovalConsent(
        consent,
        taskProjection?.tasks ?? [],
      );
      await decideEchoTaskApproval(
        consent.task.id,
        consent.approved,
        `设备管理员从桌面${consent.approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      refreshTaskProjection();
      if (!desktopMountedRef.current) return;
      if (approvalConsentSessionCurrent(consent)) {
        toast.success(consent.approved ? "操作已批准" : "操作已拒绝");
      } else {
        toast.error(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
      }
    } catch (reason) {
      if (desktopMountedRef.current) {
        toast.error(
          !approvalConsentSessionCurrent(consent)
            ? APPROVAL_SESSION_CHANGED
            : reason instanceof Error
              ? approvalDecisionErrorMessage(reason.message)
              : "无法提交审批决定",
        );
      }
    } finally {
      desktopApprovalBusyRef.current = false;
      if (desktopMountedRef.current) {
        setDesktopApprovalBusy(false);
        setDesktopApprovalConsent(null);
      }
    }
  };

  const openTaskThread = (task: EchoTaskProjection, artifact?: string) => {
    if (!task.threadId) {
      openTaskSpace(task.id);
      return;
    }
    openWorkspace(
      taskWorkspaceRoute({
        threadId: task.threadId,
        agentId: task.agentId,
        artifact,
      }),
      { title: `任务 · ${task.title}` },
    );
  };

  const spotlightWindows = useMemo<MacSpotlightWindowItem[]>(() => {
    const byId = new Map(windows.map((entry) => [entry.id, entry]));
    const orderedIds = [
      ...[...windowStack].reverse().filter((id) => byId.has(id)),
      ...windows
        .map((entry) => entry.id)
        .filter((id) => !windowStack.includes(id)),
    ];
    return orderedIds.map((id) => {
      const win = byId.get(id)!;
      return {
        id: win.id,
        title: win.title,
        subtitle: win.workspaceRoute || win.url,
        minimized: minimized.has(win.id),
        focused: focusedWin === win.id && !minimized.has(win.id),
        onFocus: () => {
          restoreWindow(win.id);
          playSystemSound("snap");
        },
      };
    });
  }, [focusedWin, minimized, restoreWindow, windowStack, windows]);

  const spotlightCommands = useMemo<MacSpotlightCommandItem[]>(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const commands: MacSpotlightCommandItem[] = [
      {
        id: "preset-coding",
        label: "编程双栏（工作台 + 浏览器）",
        subtitle: "左侧工作台、右侧 AI 浏览器并排协作",
        keywords: "coding split 编程 双栏 布局",
        onRun: () => applyOfficeLayoutPreset("coding"),
      },
      {
        id: "preset-research",
        label: "调研双栏（工作台 + 文件）",
        subtitle: "左侧工作台、右侧文件管理器联动对照",
        keywords: "research split 调研 双栏 文件 布局",
        onRun: () => applyOfficeLayoutPreset("research"),
      },
      {
        id: "preset-phone-collab",
        label: "手机协同双栏（工作台 + 手机）",
        subtitle: "左侧 AI 工作台、右侧手机镜像与文件拖拽协同",
        keywords: "phone mirror collab 手机协同 多屏协同 镜像",
        onRun: () => applyOfficeLayoutPreset("phone-collab"),
      },
      {
        id: "preset-focus",
        label: "极简专注（全屏工作台）",
        subtitle: "开启专注办公模式并最大化工作台",
        keywords: "focus maximize 极简 专注 全屏",
        onRun: () => applyOfficeLayoutPreset("focus"),
      },
      {
        id: "toggle-focus",
        label: focusMode ? "退出专注办公模式" : "开启专注办公模式",
        subtitle: "隐藏桌面图标、背景卡片与桌面宠物",
        shortcut: isMac ? "⌥⇧F" : "Alt+Shift+F",
        keywords: "focus 专注 办公 隐藏",
        onRun: toggleFocusMode,
      },
    ];
    if (focusedWin) {
      commands.push(
        {
          id: "tile-left",
          label: "当前窗口左半屏",
          subtitle: "将当前焦点窗口贴靠左侧工作区",
          shortcut: isMac ? "⌥← / ⌥⇧←" : "Alt+← / Alt+Shift+←",
          keywords: "tile left 左半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "left");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-right",
          label: "当前窗口右半屏",
          subtitle: "将当前焦点窗口贴靠右侧工作区",
          shortcut: isMac ? "⌥→ / ⌥⇧→" : "Alt+→ / Alt+Shift+→",
          keywords: "tile right 右半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "right");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-maximize-quick",
          label: "当前窗口铺满工作区",
          subtitle: "一键最大化当前焦点窗口（留出 Dock 安全区）",
          shortcut: isMac ? "⌥↑ / ⌥⇧↑" : "Alt+↑ / Alt+Shift+↑",
          keywords: "tile maximize 最大化 铺满 全屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "maximize");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-center-restore",
          label: "当前窗口居中恢复",
          subtitle: "将当前焦点窗口居中复位到黄金比例尺寸",
          shortcut: isMac ? "⌥⇧↓" : "Alt+Shift+↓",
          keywords: "tile center restore 居中 复位 恢复",
          onRun: () => {
            dispatchWindowTile(focusedWin, "center");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-max",
          label: "当前窗口最大化 / 还原",
          subtitle: "切换当前焦点窗口最大化尺寸",
          shortcut: isMac ? "⌥↑" : "Alt+↑",
          keywords: "maximize restore 最大化 还原",
          onRun: () => {
            dispatchWindowTile(focusedWin, "maximize");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-center",
          label: "当前窗口黄金比例居中",
          subtitle: "以 80% 黄金工作区尺寸居中排列",
          shortcut: "Ctrl+Alt+C",
          keywords: "tile center 居中 窗口 排布",
          onRun: () => {
            dispatchWindowTile(focusedWin, "center");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-top",
          label: "当前窗口上半屏",
          subtitle: "将当前焦点窗口贴靠上方工作区",
          shortcut: "Ctrl+Alt+↑",
          keywords: "tile top 上半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "top");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-bottom",
          label: "当前窗口下半屏",
          subtitle: "将当前焦点窗口贴靠下方工作区",
          shortcut: "Ctrl+Alt+↓",
          keywords: "tile bottom 下半屏 分屏",
          onRun: () => {
            dispatchWindowTile(focusedWin, "bottom");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-top-left",
          label: "当前窗口左上四分之一屏",
          subtitle: "Sequoia 四象限布局（左上角）",
          shortcut: "Ctrl+Alt+U",
          keywords: "tile top-left 左上 四分屏 象限",
          onRun: () => {
            dispatchWindowTile(focusedWin, "top-left");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-top-right",
          label: "当前窗口右上四分之一屏",
          subtitle: "Sequoia 四象限布局（右上角）",
          shortcut: "Ctrl+Alt+I",
          keywords: "tile top-right 右上 四分屏 象限",
          onRun: () => {
            dispatchWindowTile(focusedWin, "top-right");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-bottom-left",
          label: "当前窗口左下四分之一屏",
          subtitle: "Sequoia 四象限布局（左下角）",
          shortcut: "Ctrl+Alt+J",
          keywords: "tile bottom-left 左下 四分屏 象限",
          onRun: () => {
            dispatchWindowTile(focusedWin, "bottom-left");
            playSystemSound("snap");
          },
        },
        {
          id: "tile-bottom-right",
          label: "当前窗口右下四分之一屏",
          subtitle: "Sequoia 四象限布局（右下角）",
          shortcut: "Ctrl+Alt+K",
          keywords: "tile bottom-right 右下 四分屏 象限",
          onRun: () => {
            dispatchWindowTile(focusedWin, "bottom-right");
            playSystemSound("snap");
          },
        },
      );
    }
    commands.push(
      {
        id: "open-workbench",
        label: "新建工作台对话",
        subtitle: "打开独立 Agent 工作台开启新线程",
        keywords: "workbench new chat 工作台 对话",
        onRun: () => openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({})),
      },
      {
        id: "open-browser",
        label: "打开 AI 浏览器",
        subtitle: "在多窗口工作台打开内建浏览器",
        keywords: "browser 浏览器 网页",
        onRun: () => {
          setDesktopMode("workspace");
          openBrowser();
        },
      },
      {
        id: "open-files",
        label: "打开文件管理器",
        subtitle: "浏览 NAS 与本地文件并可带入工作台",
        keywords: "files finder 文件 管理器",
        onRun: openFinder,
      },
      {
        id: "toggle-theme",
        label:
          desktopTheme === "theme-white"
            ? "切换石墨深色主题"
            : "切换液态白昼主题",
        subtitle: "切换 Echo OS 桌面与窗口液态玻璃外观",
        keywords: "theme dark light 石墨 深色 浅色 主题",
        onRun: handleToggleDesktopTheme,
      },
    );
    return commands;
  }, [
    applyOfficeLayoutPreset,
    desktopTheme,
    focusMode,
    focusedWin,
    handleToggleDesktopTheme,
    openBrowser,
    toggleFocusMode,
  ]);

  const spotlightAgents = useMemo<MacSpotlightAgentItem[]>(
    () =>
      desktopAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        avatarUrl: agent.avatarUrl,
        onSelect: () =>
          openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({ agentId: agent.id })),
      })),
    [desktopAgents],
  );

  const spotlightTasks = useMemo<MacSpotlightTaskItem[]>(
    () =>
      (taskProjection?.tasks ?? []).slice(0, 6).map((task) => ({
        id: task.id,
        title: task.title,
        statusLabel: taskStatusView(task).label,
        agentName:
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          task.agentId ??
          undefined,
        onOpen: () => openTaskThread(task),
      })),
    [desktopAgents, taskProjection?.tasks],
  );

  // 系统应用的关闭收尾：窗口红绿灯和应用内部的关闭入口走同一条路径。
  const closeFilesApp = () => {
    setFileManagerOpen(false);
    setFileOpenTrash(false);
  };
  const closePhotosApp = () => {
    setPhotosOpen(false);
    setPhotoSearchRequest(null);
  };
  const closeSystemApp = useCallback(
    (app: SystemAppId) => {
      if (app === "files") closeFilesApp();
      else if (app === "photos") closePhotosApp();
      else if (app === "hub") setHubOpen(false);
      else if (app === "storage-center") setStorageCenterOpen(false);
      else if (app === "device-link") setDeviceLinkOpen(false);
      else if (app === "activity-monitor") setShowWidget(false);
      else if (app === "decision-inbox") setDecisionInboxOpen(false);
      else if (app === "settings") {
        if (settingsBusy) return;
        setAccountSecurityOpen(false);
      } else if (app === "browser") {
        setBrowserSearchRequest(null);
        setBrowserOpen(false);
      } else setTaskSpaceOpen(false);
    },
    [
      closeFilesApp,
      closePhotosApp,
      setAccountSecurityOpen,
      setBrowserOpen,
      setDecisionInboxOpen,
      setDeviceLinkOpen,
      setHubOpen,
      setShowWidget,
      setStorageCenterOpen,
      setTaskSpaceOpen,
      settingsBusy,
    ],
  );
  closeSystemAppRef.current = closeSystemApp;

  // 多窗口现场持久化：刷新后在多窗口模式下自动恢复上次打开的窗口组合。
  const restoredWindowsActorRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredWindowsActorRef.current === actor) return;
    if (desktopMode !== "workspace") {
      restoredWindowsActorRef.current = actor;
      return;
    }
    restoredWindowsActorRef.current = actor;
    if (windows.length > 0) return;
    const saved = loadPersistedOpenWindows(actor);
    for (const entry of saved) {
      if (entry.kind === "workspace") {
        openWorkspace(entry.route, { title: entry.title });
      } else {
        openWindow(systemAppWindow(entry.app));
      }
    }
  }, [actor, desktopMode, openWindow, openWorkspace, windows.length]);

  useEffect(() => {
    if (restoredWindowsActorRef.current !== actor) return;
    if (desktopMode !== "workspace") return;
    const PERSISTABLE_APPS = new Set([
      "browser",
      "files",
      "photos",
      "task-space",
      "hub",
      "storage-center",
      "activity-monitor",
    ]);
    const refs: PersistedDesktopWindowRef[] = [];
    for (const win of windows) {
      if (win.workspaceRoute) {
        refs.push({
          kind: "workspace",
          route: win.workspaceRoute,
          title: win.title,
        });
        continue;
      }
      const sys = systemAppForWindow(win.id);
      if (sys && PERSISTABLE_APPS.has(sys)) {
        refs.push({
          kind: "system",
          app: sys as Extract<PersistedDesktopWindowRef, { kind: "system" }>["app"],
        });
      }
    }
    persistOpenWindows(actor, refs);
  }, [actor, desktopMode, windows]);

  // 检测左右并排分屏，在缝隙提供可拖拽调节比例的分隔条。
  const pairedSplitWindows = useMemo(() => {
    if (desktopMode !== "workspace") return null;
    const area = getDesktopWorkAreaSync();
    const candidates = windows
      .filter((win) => !minimized.has(win.id))
      .map((win) => ({ win, geom: geometries?.[win.id] }))
      .filter(
        (entry): entry is { win: (typeof windows)[number]; geom: WindowGeometry } =>
          Boolean(entry.geom && !entry.geom.maximized),
      )
      .sort((a, b) => a.geom.x - b.geom.x);
    if (candidates.length < 2) return null;
    for (let i = 0; i < candidates.length - 1; i++) {
      const left = candidates[i]!;
      const right = candidates[i + 1]!;
      const seamGap = Math.abs(right.geom.x - (left.geom.x + left.geom.w));
      const minH = Math.max(300, area.height * 0.65);
      if (
        left.geom.x <= area.x + 20 &&
        seamGap <= 20 &&
        left.geom.h >= minH &&
        right.geom.h >= minH &&
        left.geom.w + right.geom.w >= area.width - 48
      ) {
        return { left, right };
      }
    }
    return null;
  }, [desktopMode, geometries, minimized, windows]);

  const handleSplitDividerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pairedSplitWindows || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const area = getDesktopWorkAreaSync();
      const { left, right } = pairedSplitWindows;
      const rightEnd = right.geom.x + right.geom.w;
      const startX = event.clientX;
      const origSeam = left.geom.x + left.geom.w + 2;
      const minSplit = area.x + 380;
      const maxSplit = area.x + area.width - 380;

      const onMove = (moveEvent: PointerEvent) => {
        const nextSeam = Math.min(
          maxSplit,
          Math.max(minSplit, origSeam + (moveEvent.clientX - startX)),
        );
        updateWindowGeometry(left.win.id, {
          ...left.geom,
          w: Math.round(nextSeam - left.geom.x - 2),
          maximized: false,
        });
        updateWindowGeometry(right.win.id, {
          ...right.geom,
          x: Math.round(nextSeam + 2),
          w: Math.round(rightEnd - (nextSeam + 2)),
          maximized: false,
        });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [pairedSplitWindows, updateWindowGeometry],
  );

  // 系统应用窗口的内容每次渲染时按当前状态生成，打开请求（定位到某个文件、
  // 搜索某张照片）才能送达已经打开的窗口。
  const renderSystemApp = (app: SystemAppId) => (
    <DesktopSystemAppContent
      app={app}
      user={user}
      isDeviceOperator={isDeviceOperator}
      openWorkspace={openWorkspace}
      browser={{
        active:
          focusedWin === "system:browser" &&
          !minimized.has("system:browser"),
        searchRequest: browserSearchRequest,
      }}
      settings={{
        open: accountSecurityOpen,
        section: accountSecuritySection,
        agentSection: agentSettingsSection,
        onBusyChange: setSettingsBusy,
        onClose: () => setAccountSecurityOpen(false),
        onSessionEnded: (message) => {
          onSignedOut();
          toast.success(message);
        },
        systemDeviceSettings: {
          controls: systemControls,
          wallpaper,
          notificationCount: nativeNotifications.length,
          notificationServiceAvailable,
          updateCapabilities: systemUpdateCapabilities,
          updateStatus: systemUpdateStatus,
          updateBusy: systemUpdateBusy,
          lockAvailable: availableSystemActions.lock,
          onSetWifiEnabled: (enabled) =>
            applySystemControl("Wi-Fi", () =>
              window.echo!.systemControls!.setWifiEnabled(enabled),
            ),
          onSetBluetoothEnabled: (enabled) =>
            applySystemControl("蓝牙", () =>
              window.echo!.systemControls!.setBluetoothEnabled(enabled),
            ),
          onSetAudioVolume: (percentage) =>
            applySystemControl("音量", () =>
              window.echo!.systemControls!.setAudioVolume(percentage),
            ),
          onSetDisplayBrightness: (percentage) =>
            applySystemControl("显示器亮度", () =>
              window.echo!.systemControls!.setDisplayBrightness(percentage),
            ),
          onWallpaperChange: setWallpaper,
          onOpenLiquidGlass: () => {
            setAccountSecurityOpen(false);
            openLiquidGlass();
          },
          onOpenNotifications: () => {
            setAccountSecurityOpen(false);
            setOverlay("notifications", true);
          },
          onLock: () => void lockScreen(),
          onRefreshUpdate: () => void refreshSystemUpdate(),
          onApplyUpdate: () => void applySystemUpdate(),
          onOpenGettingStarted: () => {
            setAccountSecurityOpen(false);
            window.dispatchEvent(new Event(OPEN_DESKTOP_START_GUIDE_EVENT));
          },
        },
      }}
      activityMonitor={{
        visible: !minimized.has("system:activity-monitor"),
        onClose: () => setShowWidget(false),
      }}
      files={{
        initialShowTrash: fileOpenTrash,
        openRequest: fileOpenRequest,
        onClose: closeFilesApp,
        onAskAgent: (context) => {
          relayContextToWorkbench({
            prompt: desktopAgentDraft(context),
            source: "files",
          });
        },
        onOpenSystemFiles: nativeFileManagerApp
          ? () => {
              closeFilesApp();
              openNativeApp(nativeFileManagerApp);
            }
          : undefined,
        onOpenSettings: () => {
          closeFilesApp();
          openStorageSettings();
        },
      }}
      photos={{
        searchRequest: photoSearchRequest,
        onClose: closePhotosApp,
      }}
      hub={{
        onClose: () => setHubOpen(false),
        onAppsChanged: refreshApplianceApps,
        onOpenDeviceApp: (hubApp) => void openHubApplianceApp(hubApp),
        onOpenSystemApp: (route) => {
          const registeredApp = findWorkbenchApp(route);
          if (
            registeredApp?.delivery === "remote" &&
            workbenchAvailability?.get(registeredApp.moduleId) !== true
          ) {
            toast.info("应用状态尚未就绪，请刷新应用中心后重试。");
            return;
          }
          setHubOpen(false);
          const matchedApp = visibleDesktopApps.find(
            (entry) => entry.route.split("?")[0] === route.split("?")[0],
          );
          if (matchedApp) openApp(matchedApp, route);
          else
            openWorkspace(
              `${route}${route.includes("?") ? "&" : "?"}embedded=app`,
              {
                title: findWorkbenchApp(route)?.name ?? "应用",
              },
            );
        },
      }}
      storageCenter={{
        onClose: () => setStorageCenterOpen(false),
        onOpenFiles: () => {
          setStorageCenterOpen(false);
          openFiles();
        },
      }}
      deviceLink={{
        intent: deviceLinkIntent,
        onClose: () => setDeviceLinkOpen(false),
        onOpenPhoneMirror: openPhoneMirror,
      }}
      taskSpace={{
        focusTaskRequest: taskSpaceFocus,
        projection: taskProjection,
        loading: taskProjectionLoading,
        error: taskProjectionError,
        onClose: () => setTaskSpaceOpen(false),
        onRefresh: refreshTaskProjection,
        onTakeover: takeoverTaskProjection,
        onResumeExecution: resumeTaskProjection,
        onApprovalDecision: decideTaskApproval,
        onRerun: (task) => rerunTaskProjection(task.id),
        onOpenDefaultWorkbench: () => openApp(DESKTOP_WORKBENCH_APP),
      }}
      decisionInbox={{
        onClose: () => setDecisionInboxOpen(false),
        onDecision: decideTaskApproval,
        onRerun: (task) => rerunTaskProjection(task.id),
        onOpenTask: (task) => openTaskSpace(task.id),
      }}
    />
  );

  const boundAutomationTarget =
    desktopAutomationBinding?.kind === "target"
      ? desktopAutomationBinding.target
      : null;
  const useWorkComputerForDispatch =
    desktopAutomationBinding?.kind === "work-computer";
  const boundAutomationTargetLabel = formatAutomationBindingLabel(
    desktopAutomationBinding,
  );
  const activeAutomationTask =
    taskProjection?.tasks.find(
      (task) =>
        (activeAutomationThreadId &&
          task.threadId === activeAutomationThreadId) ||
        (task.status === "running" &&
          /(?:browser|computer|uia|echo_computer)/i.test(
            task.runtimeCapabilityGroups.join(" "),
          )),
    ) ?? null;

  const openComputerConsole = () => {
    setDesktopMode("workspace");
    openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
  };

  const dispatchDesktopIntent = (
    prompt: string,
    agentId?: string,
    files?: File[],
  ) =>
    // 后台启动，不开工作台窗口。需要授权的操作由服务端挂起，停在
    // 任务空间等用户决定，不会因为没人看着而被超时拒绝。
    startEchoTask(
      prompt,
      agentId,
      useWorkComputerForDispatch,
      undefined,
      undefined,
      undefined,
      boundAutomationTarget,
    ).then(
      async (result) => {
        if (files && files.length > 0) {
          try {
            await uploadFiles(result.thread_id, files);
          } catch {
            toast.warning("任务已启动，但部分附件上传失败");
          }
        }
        if (boundAutomationTarget || useWorkComputerForDispatch) {
          saveAutomationTarget(result.thread_id, boundAutomationTarget);
          setActiveAutomationThreadId(result.thread_id);
          setOperatorPipOpen(true);
        }
        // 任务登记后尽快出现在桌面和任务轨上，不必等下一轮轮询。
        refreshTaskProjection();
        window.setTimeout(refreshTaskProjection, 2_000);
        return true;
      },
      async (error: unknown) => {
        toast.error(error instanceof Error ? error.message : "无法启动任务", {
          description: "已在工作台里保留草稿，检查后可以手动发送。",
        });
        if (files && files.length > 0) {
          await stageWorkbenchComposerFiles(files);
        }
        openApp(
          DESKTOP_WORKBENCH_APP,
          taskWorkspaceRoute({ prompt, agentId }),
        );
        return false;
      },
    );

  const handleExecuteProactiveWhisper = (whisper: ProactiveWhisper) => {
    if (whisper.ambientId) {
      void setAmbientSuggestionStatus(whisper.ambientId, "accepted").catch(
        () => {},
      );
    }
    void dispatchDesktopIntent(whisper.preparedPrompt);
  };

  const getDockFileDropConfig = (route: string) => {
    const summarizeNames = (files: File[]) =>
      files
        .slice(0, 3)
        .map((file) => file.name)
        .join("、");
    switch (route) {
      case "/photos":
        return {
          label: "识别并归档到家庭相册",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请识别这些媒体文件（${summarizeNames(files)}）的关键信息并给出家庭相册归档建议`,
              undefined,
              files,
            );
          },
        };
      case "/tv":
        return {
          label: "在客厅大屏分析或预览",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请分析这些媒体文件（${summarizeNames(files)}）并准备客厅大屏预览或摘要`,
              undefined,
              files,
            );
          },
        };
      case "/workspace/knowledge":
        return {
          label: "存入知识库索引",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请阅读 ${summarizeNames(files)}，整理结构化摘要与标签并存入知识库`,
              undefined,
              files,
            );
          },
        };
      case "/browser":
        return {
          label: "AI 浏览器查证与摘要",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请解析 ${summarizeNames(files)} 中的链接与关键主题，结合联网检索给出结论`,
              undefined,
              files,
            );
          },
        };
      case "/workspace/realtime/new":
        return {
          label: "交给 Echo 工作台处理",
          onDrop: (files: File[]) => {
            void dispatchDesktopIntent(
              `请读取并分析这 ${files.length} 个附件（${summarizeNames(files)}），提炼核心信息并执行`,
              undefined,
              files,
            );
          },
        };
      default:
        return null;
    }
  };

  // 雪白桌面换用雪白壁纸；石墨与神经玻璃共用石墨壁纸。
  const wallpaperTone = desktopTheme === "theme-white" ? "snow" : "graphite";

  const desktop = (
    <main
      aria-label="ECHO OS 桌面"
      data-tv-preview={isTvPreview ? "true" : undefined}
      className={cn(
        // Clip, never scroll: a scrollIntoView() inside a window must not
        // shift the whole desktop (overflow: hidden can be scrolled by script).
        "macos-desktop-root relative h-screen overflow-clip bg-transparent",
        desktopTheme,
        desktopTheme === "theme-white" ? "text-foreground" : "text-white dark",
        desktopMode === "pure" && "is-mode-pure",
        `mac-wallpaper-${wallpaper}`,
        `mac-liquid-${liquidGlassStyle}`,
      )}
      style={liquidGlassVariables}
      data-adaptive-accent={adaptiveAccent ? "true" : undefined}
      data-launchpad-open={launchpadOpen ? "true" : undefined}
      data-dock-autohide="true"
      data-liquid-intensity={liquidGlassIntensity}
      data-liquid-custom="true"
      data-liquid-tuning={liquidGlassUsesNativeDefaults ? "default" : "custom"}
      data-liquid-transparency={liquidGlassTuning.transparency}
      data-liquid-refraction={liquidGlassTuning.refraction}
      data-liquid-frost={liquidGlassTuning.frost}
      data-liquid-thickness={liquidGlassTuning.thickness}
      data-liquid-dispersion={liquidGlassTuning.dispersion}
      data-liquid-saturation={liquidGlassTuning.saturation}
      data-liquid-tint={liquidGlassTuning.tint}
      data-liquid-tint-strength={liquidGlassTuning.tintStrength}
      onPointerMove={liquidGlassPointer.onPointerMove}
      onWheel={handleDesktopWheel}
      onContextMenu={(event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("[data-desktop-interactive]")
        ) {
          return;
        }
        event.preventDefault();
        setDesktopMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <Suspense fallback={null}>
        <MacLiquidGlassOptics />
      </Suspense>
      {/* 桌面壁纸。原生 OS 桌面始终铺壁纸；母体寄生模式仅浏览器铺，
          Electron 叠加时不渲染以让真实系统桌面透过来。 */}
      {(IS_NATIVE_DESKTOP || !isElectronShell) && (
        <div aria-hidden className="desktop-wallpaper absolute inset-0 z-0">
          <MacDesktopWallpaperArtwork />
        </div>
      )}
      <MacNativeLiquidGlass
        enabled={
          liquidGlassStyle === "crystal" &&
          liquidGlassUsesNativeDefaults &&
          wallpaperTone === "graphite"
        }
        wallpaper={wallpaper}
      />
      <Suspense fallback={null}>
        <MacLiquidGlassWebGL
          wallpaperUrl={desktopWallpaperSources(wallpaperTone, wallpaper).url}
        />
      </Suspense>
      {/* 不在这里建立层叠上下文：菜单栏（z-100）、Dock（z-90）和系统浮层
          必须与窗口层（z-40）同场比较，才能始终位于应用窗口之上。 */}
      <section className="relative flex h-full min-h-0 flex-col">
        <SuperDeviceHandoffBanner onRelayToWorkbench={relayContextToWorkbench} />
        <Suspense fallback={null}>
          <EdgeSuperHubDrawer
            onRelayToWorkbench={relayContextToWorkbench}
            onItemsChange={setStagedHubItems}
          />
        </Suspense>
        <Suspense fallback={null}>
          <UniversalEdgeControl />
        </Suspense>
        <MacMenuBar
          superDevice={
            superDeviceMounted ? (
              <Suspense fallback={superDeviceTriggerStub}>
                <SuperDevicePopover
                  open={superDeviceOpen}
                  onOpenChange={setSuperDeviceOpen}
                  onOpenTV={() => navigate(chooseShellMode("tv"))}
                  onOpenPhoneMirror={openPhoneMirror}
                  onOpenPhoneCollab={(device) => {
                    if (device) {
                      setDesktopMode("workspace");
                      ensureWorkbenchWindow(computeWindowPresetGeometry("left"));
                      const id = `phone-mirror:${device.id}`;
                      openWindow(
                        {
                          id,
                          title: `${[device.brand, device.model].filter(Boolean).join(" ") || device.id} · 手机协同`,
                          url: "/phone-mirror",
                          integratedChrome: true,
                          content: (
                            <Suspense fallback={null}>
                              <PhoneMirrorApp
                                deviceId={device.id}
                                onClose={() => closeWindow(id)}
                                onRelayToWorkbench={relayContextToWorkbench}
                                onOpenDeviceLink={() => {
                                  setDeviceLinkIntent("phone-mirror");
                                  setDeviceLinkOpen(true);
                                }}
                              />
                            </Suspense>
                          ),
                        },
                        computeWindowPresetGeometry("right"),
                      );
                    } else {
                      applyOfficeLayoutPreset("phone-collab");
                    }
                  }}
                  onOpenDeviceLink={(intent) => {
                    setDeviceLinkIntent(intent ?? "devices");
                    setDeviceLinkOpen(true);
                  }}
                  onRelayToWorkbench={relayContextToWorkbench}
                  activeBrowserUrl={
                    windows.find((entry) => entry.id === "system:browser")?.url
                  }
                />
              </Suspense>
            ) : (
              superDeviceTriggerStub
            )
          }
          modelStatus={
            <AiNetworkPulse
              liveMode
              activeTaskCount={activeTaskCount}
              agents={desktopAgents.map((agent) => ({
                id: agent.id,
                name: agent.name,
                description: agent.description,
              }))}
              trustedMcpCount={trustedMcpCount}
              boundTargetLabel={boundAutomationTargetLabel}
              onOpenWorkbench={() =>
                openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
              }
              onOpenSettings={() => openSystemAgentSettings("models")}
              onOpenOperatorPip={() => setOperatorPipOpen(true)}
              onOpenAutomationSetup={() => setAutomationSetupOpen(true)}
              onOpenBrowser={() => {
                setDesktopMode("workspace");
                openBrowser();
              }}
              onOpenPhoneMirror={openPhoneMirror}
            />
          }
          activeApp={menuBarActiveApp}
          controlCenterOpen={controlCenterOpen}
          notificationsOpen={notificationsOpen}
          liquidGlassOpen={liquidGlassOpen}
          onOpenSpotlight={openSpotlight}
          onToggleControlCenter={toggleControlCenter}
          onToggleNotifications={toggleNotifications}
          desktopTheme={desktopTheme}
          onToggleTheme={handleToggleDesktopTheme}
          onOpenAbout={() => setOverlay("about", true)}
          onOpenTV={() => navigate(chooseShellMode("tv"))}
          onOpenFiles={openFinder}
          onOpenSettings={openSystemSettings}
          appStoreAvailable
          onOpenAppStore={openAppStore}
          onOpenLaunchpad={() => setOverlay("launchpad", true)}
          onToggleMissionControl={() => setMissionControlOpen((prev) => !prev)}
          systemCapabilities={availableSystemActions}
          systemControls={systemControls}
          onLockScreen={lockScreen}
          onSystemAction={requestSystemAction}
          notificationCount={
            nativeNotifications.length + desktopEventNotifications.length
          }
          desktopMode={desktopMode}
          focusMode={focusMode}
          onToggleDesktopMode={handleToggleDesktopMode}
          onToggleFocusMode={toggleFocusMode}
          onOpenWorkbench={() =>
            openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
          }
          onOpenBrowser={() => {
            setDesktopMode("workspace");
            openBrowser();
          }}
          pendingApprovalCount={waitingApprovalCount}
          onOpenTaskSpace={() => setTaskSpaceOpen(true)}
          onOpenMemorySentinel={() => setMemorySentinelOpen(true)}
          centerContent={
            <div className="flex items-center gap-1.5">
              <MacWorkspaceDropdown
                desktopMode={desktopMode}
                onToggleMode={handleToggleDesktopMode}
                focusMode={focusMode}
                onToggleFocusMode={toggleFocusMode}
                onApplyLayoutPreset={applyOfficeLayoutPreset}
              />
              <MacDynamicPill
                activeTaskCount={activeTaskCount}
                pendingApprovalCount={waitingApprovalCount}
                focusMode={focusMode}
                liveTasks={dynamicPillLiveTasks}
                onOpenTaskSpace={() => setTaskSpaceOpen(true)}
                onOpenTask={(taskId) => openTaskSpace(taskId)}
                onApproveTask={(taskId, decision) => {
                  const targetTask = (taskProjection?.tasks ?? []).find(
                    (entry) => entry.id === taskId,
                  );
                  if (targetTask) {
                    handleRequestDesktopApprovalDecision(
                      targetTask,
                      decision === "approve",
                    );
                  } else {
                    openTaskSpace(taskId);
                  }
                }}
                onOpenDeviceLink={() => {
                  setDeviceLinkIntent("devices");
                  setDeviceLinkOpen(true);
                }}
                onOpenWorkbench={() =>
                  openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
                }
              />
            </div>
          }
        />
        {/* 桌面内容（意图面、任务卡、桌面图标）自成一层，整体位于窗口之下。 */}
        <div className="relative z-10 min-h-0 flex-1 pt-[25px]">
          <IntentDesktopSurface
            onOpenPhoneMirror={openPhoneMirror}
            mode={desktopMode}
            onModeChange={setDesktopMode}
            theme={desktopTheme}
            onThemeChange={handleSelectDesktopTheme}
            hideTopControlBar={true}
            suppressBackgroundSurface={
              desktopMode === "workspace" && (hasForegroundWindow || focusMode)
            }
            onQuickOfficeLayout={applyOfficeLayoutPreset}
            tasks={
              taskProjection?.tasks ?? (taskProjectionError ? [] : undefined)
            }
            tasksAvailable={
              taskProjection ? taskProjection.available : !taskProjectionError
            }
            agents={desktopAgents}
            suggestions={desktopSuggestions}
            onExecuteInstantAction={executeInstantDesktopAction}
            onAcceptSuggestion={handleAcceptDesktopSuggestion}
            onDismissSuggestion={handleDismissDesktopSuggestion}
            trustedMcpCount={trustedMcpCount}
            onlineAndroidDeviceCount={onlineAndroidDeviceCount}
            onOpenMemorySentinel={() => setMemorySentinelOpen(true)}
            onHandoffTaskToTV={handleHandoffTaskToTV}
            incomingHandoffs={incomingTvHandoffs}
            onAcceptHandoff={(handoff: CrossScreenHandoff) => {
              dismissCrossScreenHandoff(handoff.id, actor);
              if (handoff.threadId) {
                openWorkspace(
                  taskWorkspaceRoute({
                    threadId: handoff.threadId,
                  }),
                  { title: `接力 · ${handoff.title}` },
                );
                return;
              }
              openApp(
                DESKTOP_WORKBENCH_APP,
                taskWorkspaceRoute({
                  prompt: handoff.prompt || handoff.summary || handoff.title,
                }),
              );
            }}
            onDismissHandoff={handleDismissTvHandoff}
            exposeInsertTextRef={intentInsertTextRef}
            onOpenTask={openTaskThread}
            onOpenTaskSpace={openTaskSpace}
            onRequestApprovalDecision={handleRequestDesktopApprovalDecision}
            onOpenWorkbench={(prompt, agentId, files) => {
              saveAutomationTarget("new", boundAutomationTarget);
              if (files && files.length > 0) {
                void stageWorkbenchComposerFiles(files).finally(() => {
                  openApp(
                    DESKTOP_WORKBENCH_APP,
                    taskWorkspaceRoute({ prompt, agentId }),
                  );
                });
                return;
              }
              openApp(
                DESKTOP_WORKBENCH_APP,
                taskWorkspaceRoute({ prompt, agentId }),
              );
            }}
            onDispatchIntent={dispatchDesktopIntent}
            automationBinding={desktopAutomationBinding}
            onAutomationBindingChange={handleAutomationBindingChange}
            onOpenOperatorPip={() => setOperatorPipOpen(true)}
            onOpenAutomationSetup={() => setAutomationSetupOpen(true)}
            proactiveWhisper={proactiveWhisper}
            ambientContextCards={ambientContextCards}
            stagedHubCount={stagedHubItems.length}
            onOpenSuperHub={() =>
              window.dispatchEvent(new Event(OPEN_EDGE_SUPERHUB_EVENT))
            }
            proactiveInsightsRefreshing={refreshingInsights}
            onExecuteProactiveWhisper={handleExecuteProactiveWhisper}
            onDismissProactiveWhisper={handleDismissProactiveWhisper}
            onRefreshProactiveInsights={handleRefreshProactiveInsights}
            ephemeralReadyTask={ephemeralReadyTask}
            onOpenEphemeralResult={(task) => setEphemeralResultTask(task)}
            onDismissEphemeralResult={handleDismissEphemeralTask}
            contextNodes={contextNodes}
            onDismissContextNode={(nodeId) => {
              void removeDesktopContextNode(nodeId);
            }}
            onRecordContextNode={(input) => {
              void recordDesktopContext(input);
            }}
            onStageRegionToSuperHub={(capture) => {
              const payload = [capture.appHint, capture.textSnippet]
                .filter(Boolean)
                .join(" · ");
              if (payload) {
                void pushCrossDeviceClipboard(
                  payload,
                  "ECHO OS 屏幕圈选",
                  "desktop",
                  { kind: "text" },
                ).catch(() => {});
              }
            }}
            onOpenLocalEphemeral={(task) => setEphemeralResultTask(task)}
            onOpenBrowser={() => {
              setDesktopMode("workspace");
              openBrowser();
            }}
            onOpenApp={(appId) => {
              const app = visibleDesktopApps.find(
                (entry) => entry.route === appId,
              );
              if (app) openApp(app);
            }}
          >
            {!isTvPreview && (
              <Suspense fallback={null}>
                <DesktopStartGuide
                  identity={user?.actor_id || user?.user_id || "local"}
                  completedTasks={taskProjection?.counts.completed ?? 0}
                  onStorage={() => openSystemSettingsSection("sharing")}
                  onModel={() => openSystemAgentSettings("models")}
                  onPermissions={() =>
                    openSystemAgentSettings("automationSecurity")
                  }
                  onStart={(prompt) =>
                    openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({ prompt }))
                  }
                  onResults={() => setTaskSpaceOpen(true)}
                  onDatabase={() => {
                    const app = visibleDesktopApps.find((entry) =>
                      isLocalDatabaseRoute(entry.route),
                    );
                    if (app) openApp(app);
                  }}
                  onApps={openAppStore}
                />
              </Suspense>
            )}
            {desktopMode !== "pure" && !focusMode && (
              <div className="mac-desktop-icons">
                {desktopShortcuts.map((app) => (
                  <MacDesktopIcon key={app.id} app={app} />
                ))}
              </div>
            )}
          </IntentDesktopSurface>
        </div>

        {window.echo?.desktop && (
          <div
            aria-hidden={!desktopDrawerOpen}
            className={cn(
              "absolute inset-0 z-[65] transition-all duration-300 ease-out",
              desktopDrawerOpen
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0",
            )}
          >
            <div
              data-desktop-interactive
              className={cn(
                "absolute inset-0 bg-black/18 px-8 pb-28 pt-14 backdrop-blur-sm transition-opacity duration-300",
                desktopDrawerOpen ? "opacity-100" : "opacity-0",
              )}
              onClick={() => setDesktopDrawerOpen(false)}
            />
            <section
              ref={drawerRef}
              role="dialog"
              aria-modal={desktopDrawerOpen || undefined}
              aria-labelledby="desktop-drawer-title"
              className={cn(
                "absolute inset-x-8 bottom-28 top-14 mx-auto max-w-[760px] rounded-[28px] border border-border bg-card/90 p-5 text-card-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-2xl transition-all duration-300 ease-out",
                desktopDrawerOpen
                  ? "translate-y-0 opacity-100"
                  : "translate-y-4 opacity-0",
              )}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    id="desktop-drawer-title"
                    className="text-base font-semibold"
                  >
                    桌面助手
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {loadingItems
                      ? "正在读取桌面文件..."
                      : itemsError
                        ? itemsError
                        : `${nativeDesktopItems.length} 个桌面项目已收纳`}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {!itemsError && (
                    <button
                      type="button"
                      onClick={handleAutoArchive}
                      disabled={Boolean(organizer.busy) || loadingItems}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                      title="一键整理桌面文件"
                    >
                      <ArchiveIcon className="size-3" />
                      {archiving ? "整理中..." : "一键整理"}
                    </button>
                  )}
                  {!itemsError && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={Boolean(organizer.busy) || loadingItems}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition hover:bg-foreground/5 disabled:opacity-50"
                      title="撤销上一次整理"
                    >
                      <RotateCcwIcon className="size-3" />
                      {undoing ? "撤销中..." : "撤销"}
                    </button>
                  )}
                  <button
                    ref={closeButtonRef}
                    type="button"
                    onClick={() => setDesktopDrawerOpen(false)}
                    className="grid size-8 place-items-center rounded-full bg-foreground/8 text-muted-foreground transition hover:bg-foreground/14 hover:text-foreground"
                    aria-label="关闭桌面文件"
                  >
                    <XIcon className="size-4" />
                  </button>
                </div>
              </div>

              {organizer.receipt && (
                <OrganizerResult receipt={organizer.receipt} />
              )}

              {itemsError && (
                <div className="mt-4 rounded-2xl border border-breach/30 bg-breach/10 px-4 py-3 text-xs text-breach">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">读取失败</span>
                    <button
                      type="button"
                      onClick={refreshDesktopItems}
                      className="ml-auto rounded-md border border-breach/30 px-2 py-0.5 text-xs font-medium text-breach transition hover:bg-breach/10"
                    >
                      重试
                    </button>
                  </div>
                  <p className="mt-1 opacity-80">{itemsError}</p>
                </div>
              )}

              {!itemsError && (
                <>
                  <div className="mt-4 flex items-center gap-2 rounded-2xl border border-border bg-muted/60 px-3 py-2">
                    <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
                    <input
                      value={desktopSearch}
                      onChange={(event) => setDesktopSearch(event.target.value)}
                      placeholder="搜索桌面文件、应用、图片"
                      className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                    />
                    {desktopSearch && (
                      <button
                        type="button"
                        onClick={() => setDesktopSearch("")}
                        aria-label="清除搜索"
                        className="grid size-4 place-items-center rounded-full text-muted-foreground transition hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    )}
                  </div>

                  <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                    {DESKTOP_CATEGORIES.map((category) => {
                      const count =
                        category.key === "all"
                          ? nativeDesktopItems.length
                          : nativeDesktopItems.filter(
                              (item) =>
                                getDesktopItemCategory(item) === category.key,
                            ).length;
                      return (
                        <button
                          key={category.key}
                          type="button"
                          onClick={() => setDesktopCategory(category.key)}
                          onDragOver={(e) => {
                            if (category.key === "all") return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDragOverCategory(category.key);
                          }}
                          onDragLeave={() => setDragOverCategory(null)}
                          onDrop={async (e) => {
                            e.preventDefault();
                            setDragOverCategory(null);
                            const srcPath =
                              e.dataTransfer.getData("text/plain");
                            if (!srcPath || !window.echo?.desktop?.moveItem)
                              return;
                            const folderName = ARCHIVE_FOLDER_MAP[category.key];
                            if (!folderName) return;
                            await archiveDesktopFile(srcPath, folderName);
                          }}
                          className={cn(
                            "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition",
                            desktopCategory === category.key
                              ? "bg-primary text-primary-foreground"
                              : dragOverCategory === category.key
                                ? "bg-core/15 text-core ring-2 ring-core"
                                : "bg-foreground/5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
                          )}
                        >
                          {category.label}
                          <span className="ml-1 opacity-65">{count}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 max-h-[calc(100%-132px)] overflow-auto pr-1">
                    {loadingItems ? (
                      <div className="grid h-56 place-items-center">
                        <div className="text-center">
                          <Loader2Icon className="mx-auto size-8 animate-spin text-muted-foreground" />
                          <p className="mt-3 text-sm font-medium text-muted-foreground">
                            正在读取桌面文件...
                          </p>
                        </div>
                      </div>
                    ) : filteredDesktopItems.length > 0 ? (
                      <div className="space-y-5">
                        {(desktopCategory === "all"
                          ? groupedDesktopItems
                          : [
                              {
                                key: desktopCategory,
                                title:
                                  DESKTOP_CATEGORIES.find(
                                    (item) => item.key === desktopCategory,
                                  )?.label || "文件",
                                items: filteredDesktopItems,
                              },
                            ]
                        ).map((group) => (
                          <div key={group.key}>
                            <div className="mb-2 text-xs font-semibold text-muted-foreground">
                              {group.title}
                            </div>
                            <div className="grid grid-cols-5 gap-3">
                              {group.items.map((item) => {
                                const category = getDesktopItemCategory(item);
                                const Icon =
                                  category === "folder"
                                    ? FolderIcon
                                    : category === "app"
                                      ? AppWindowIcon
                                      : category === "image"
                                        ? ImageIcon
                                        : FileTextIcon;
                                return (
                                  <button
                                    key={item.path}
                                    type="button"
                                    draggable={item.kind === "file"}
                                    onDragStart={(e) => {
                                      e.dataTransfer.setData(
                                        "text/plain",
                                        item.path,
                                      );
                                      e.dataTransfer.effectAllowed = "move";
                                    }}
                                    onClick={() => openDesktopFile(item)}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      setContextMenu({
                                        x: e.clientX,
                                        y: e.clientY,
                                        item,
                                      });
                                    }}
                                    title={item.path}
                                    className="group flex min-h-[92px] flex-col items-center justify-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                                  >
                                    {/* One graphite tile for every item: the
                                        glyph, not a colour, tells folders,
                                        apps, images and files apart. */}
                                    <span
                                      data-echo-theme="graphite"
                                      className="grid size-12 place-items-center rounded-[14px] bg-card text-foreground shadow-lg shadow-black/12 ring-1 ring-border transition-transform duration-150 group-hover:scale-105"
                                    >
                                      <Icon className="size-6" />
                                    </span>
                                    <span className="line-clamp-2 max-w-24 text-xs font-medium leading-tight text-foreground">
                                      {item.name}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid h-56 place-items-center rounded-3xl border border-dashed border-border bg-muted/40 text-center">
                        <div>
                          <SearchIcon className="mx-auto size-8 text-muted-foreground" />
                          <p className="mt-3 text-sm font-medium text-foreground">
                            {desktopSearch.trim()
                              ? "未找到匹配的文件"
                              : nativeDesktopItems.length === 0
                                ? "桌面暂无文件"
                                : "该分类下暂无文件"}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {desktopSearch.trim()
                              ? "尝试更换搜索关键词"
                              : "将文件放到桌面即可在此管理"}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {desktopMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(desktopMenu.x, window.innerWidth - 230),
              top: Math.min(desktopMenu.y, window.innerHeight - 260),
            }}
            onClick={(event) => {
              event.stopPropagation();
              setDesktopMenu(null);
            }}
          >
            <button
              type="button"
              onClick={() => {
                const heroInput = document.querySelector<
                  HTMLInputElement | HTMLTextAreaElement
                >('[data-testid="desktop-intent-input"]');
                heroInput?.focus();
              }}
            >
              聚焦意图框<span>Ctrl+K</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDesktopMode((prev) => {
                  const next = prev === "pure" ? "workspace" : "pure";
                  persistDesktopMode(next);
                  return next;
                });
              }}
            >
              {desktopMode === "pure" ? "展开多窗口工作台" : "收起到纯净态"}
              <span>Alt+D</span>
            </button>
            <div />
            <button type="button" onClick={() => setOverlay("about", true)}>
              显示简介<span>Ctrl+I</span>
            </button>
            <button type="button" onClick={cycleWallpaper}>
              更改墙纸…
            </button>
            <button type="button" onClick={openLiquidGlass}>
              流光玻璃…
              <span>{liquidGlassStyle === "crystal" ? "晶透" : "柔光"}</span>
            </button>
            <button type="button" onClick={() => setMemorySentinelOpen(true)}>
              记忆与安全守卫…
            </button>
            {window.echo?.desktop && (
              <>
                <div />
                <button
                  type="button"
                  onClick={() => setDesktopDrawerOpen(true)}
                >
                  整理<span>Ctrl+0</span>
                </button>
              </>
            )}
            <button type="button" onClick={() => setOverlay("launchpad", true)}>
              显示应用库
            </button>
            <button
              type="button"
              onClick={() => setOverlay("controlCenter", true)}
            >
              查看显示选项
            </button>
          </div>
        )}

        {nativeWindowMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(nativeWindowMenu.x, window.innerWidth - 230),
              top: Math.min(nativeWindowMenu.y, window.innerHeight - 210),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                focusNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              显示 {nativeWindowMenu.appName}
            </button>
            <button
              type="button"
              onClick={() => {
                minimizeNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              最小化
            </button>
            <div />
            <button
              type="button"
              onClick={() => {
                closeNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              退出
            </button>
          </div>
        )}

        {trashMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(trashMenu.x, window.innerWidth - 210),
              top: Math.max(10, trashMenu.y - 100),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                handleOpenTrash();
                setTrashMenu(null);
              }}
            >
              打开废纸篓
            </button>
            <div />
            <button
              type="button"
              disabled={trashEntries.length === 0}
              onClick={() => {
                handleEmptyTrash();
                setTrashMenu(null);
              }}
            >
              清空废纸篓
            </button>
          </div>
        )}

        {contextMenu && (
          <div
            data-desktop-interactive
            className="fixed z-50 w-40 rounded-lg border border-border bg-popover py-1 text-popover-foreground shadow-[var(--echo-shadow-raised)]"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <button
              type="button"
              onClick={() => handleContextMenuAction("open", contextMenu.item)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
            >
              <ExternalLinkIcon className="size-3.5" />
              打开
            </button>
            {contextMenu.item.kind === "file" && (
              <button
                type="button"
                onClick={() =>
                  handleContextMenuAction("archive", contextMenu.item)
                }
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
              >
                <FolderInputIcon className="size-3.5" />
                归档到分类
              </button>
            )}
          </div>
        )}

        <div
          data-dock-edge-sensor
          data-desktop-interactive
          aria-hidden="true"
          className="fixed inset-x-0 bottom-0 z-[59] h-3.5"
          onPointerEnter={revealDock}
          onPointerLeave={scheduleHideDock}
        />

        {!dockRevealed &&
          (waitingApprovalCount > 0 || activeTaskCount > 0 ? (
            <button
              type="button"
              data-testid="ambient-dock-pill"
              data-desktop-interactive
              onPointerEnter={revealDock}
              onClick={() => {
                revealDock();
                if (decidableApprovalCount > 0) {
                  setDecisionInboxOpen(true);
                } else if (waitingApprovalCount > 0) {
                  openTaskSpace();
                }
              }}
              className="mac-ambient-dock-pill fixed bottom-[10px] left-1/2 z-[58] inline-flex h-[30px] -translate-x-1/2 items-center gap-2 rounded-full px-3.5 text-xs font-medium backdrop-blur-xl transition-all duration-200 hover:scale-[1.02] active:scale-[0.98]"
            >
              <EchoMark className="size-3.5 shrink-0" />
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  waitingApprovalCount > 0
                    ? "animate-pulse bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]"
                    : "animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]",
                )}
              />
              <span className="truncate">
                {waitingApprovalCount > 0
                  ? `${waitingApprovalCount} 项操作待你批准`
                  : `${activeTaskCount} 个任务后台执行中`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onPointerEnter={revealDock}
              onClick={revealDock}
              aria-label="唤出程序坞"
              title="探底或点击唤出程序坞 · ⌘K 下达意图"
              className="group fixed bottom-2 left-1/2 z-[58] flex h-5 w-28 -translate-x-1/2 items-end justify-center pb-0.5 focus-visible:outline-none"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-[4px] w-[68px] rounded-full transition-all duration-200 group-hover:w-[88px]",
                  desktopTheme === "theme-white"
                    ? "bg-slate-900/30 shadow-[0_1px_4px_rgba(255,255,255,0.65)] group-hover:bg-slate-900/50"
                    : "bg-white/45 shadow-[0_1px_6px_rgba(0,0,0,0.45)] group-hover:bg-white/80",
                )}
              />
            </button>
          ))}

        {/* 从 Dock 切换应用前收起 Spotlight、启动台等瞬态浮层；应用窗口保持原样。 */}
        <div
          ref={dockContainerRef}
          data-dock-container
          data-dock-revealed={dockRevealed ? "true" : undefined}
          onPointerEnter={revealDock}
          onPointerLeave={scheduleHideDock}
          className="contents"
        >
          <Dock className="mac-dock" onItemActivate={closeTransient}>
            <DockItem
              onClick={openFinder}
              title="文件"
              running
              fileDropLabel="整理并归档到文件"
              onFileDrop={(files) => {
                const names = files
                  .slice(0, 3)
                  .map((file) => file.name)
                  .join("、");
                void dispatchDesktopIntent(
                  `请整理并归档这 ${files.length} 个文件（${names}）到合适的个人目录`,
                  undefined,
                  files,
                );
              }}
            >
              <MacAppIcon
                icon={FolderIcon}
                gradient="linear-gradient(150deg, #60a5fa 0%, #2563eb 60%, #1d4ed8 100%)"
                appId="system:finder"
              />
            </DockItem>
            <DockItem
              onClick={() => setOverlay("launchpad", true)}
              title="应用库"
            >
              <MacAppIcon
                icon={MAC_SYSTEM_APPS.launchpad.icon}
                gradient={MAC_SYSTEM_APPS.launchpad.gradient}
                appId="system:launchpad"
              />
            </DockItem>
            {visibleDesktopApps
              .filter(
                (app) =>
                  workbenchRoutePath(app.route) !== "/workspace" &&
                  (CORE_DOCK_APP_ROUTES.has(app.route) ||
                    isDesktopAppRunning(app)),
              )
              .map((app) => {
                const Icon = app.icon;
                const running = isDesktopAppRunning(app);
                const dropConfig = getDockFileDropConfig(app.route);
                return (
                  <DockItem
                    key={app.name}
                    onClick={() => chooseAppPresentation(app)}
                    title={app.name}
                    running={running}
                    fileDropLabel={dropConfig?.label}
                    onFileDrop={dropConfig?.onDrop}
                  >
                    <MacAppIcon
                      icon={Icon}
                      iconUrl={
                        app.route === "/hub"
                          ? appStoreApp?.iconDataUrl || undefined
                          : undefined
                      }
                      gradient={app.color}
                      appId={`echo:${app.route}`}
                      state={
                        app.route === "/workspace/realtime/new" &&
                        activeTaskCount > 0
                          ? "thinking"
                          : running
                            ? "active"
                            : "default"
                      }
                    />
                  </DockItem>
                );
              })}
            {dockApplianceApps.length > 0 && (
              <>
                <span className="mac-dock-separator" />
                {dockApplianceApps.map((app) => (
                  <DockItem
                    key={app.id}
                    onClick={() => openApplianceApp(app)}
                    title={
                      app.state === "running"
                        ? `${app.name} · ${app.status}`
                        : `${app.name} · 已停止,点击启动`
                    }
                    className={cn(
                      app.state !== "running" && "opacity-55 saturate-50",
                    )}
                    running={app.state === "running"}
                  >
                    <MacAppIcon
                      icon={AppWindowIcon}
                      iconUrl={app.icon || undefined}
                      gradient="linear-gradient(145deg, #f8fafc, #b8c2d0)"
                      appId={`appliance:${app.id}`}
                    />
                  </DockItem>
                ))}
              </>
            )}
            {dockNativeApps.length > 0 && (
              <>
                <span className="mac-dock-separator" />
                {dockNativeApps.slice(0, 8).map((app) => (
                  <DockItem
                    key={`native:${app.id}`}
                    onClick={() => openNativeApp(app)}
                    onContextMenu={(event) => {
                      const nativeWindow = nativeWindows.find((item) =>
                        nativeWindowMatchesApp(item, app),
                      );
                      if (!nativeWindow) return;
                      event.preventDefault();
                      event.stopPropagation();
                      setNativeWindowMenu({
                        x: event.clientX,
                        y: event.clientY,
                        appName: app.name,
                        window: nativeWindow,
                      });
                    }}
                    title={`${app.name} · ${app.source === "flatpak" ? "沙箱应用" : "本地应用"}`}
                    running={nativeWindows.some((item) =>
                      nativeWindowMatchesApp(item, app),
                    )}
                  >
                    <MacAppIcon
                      icon={AppWindowIcon}
                      iconUrl={app.iconDataUrl || undefined}
                      gradient="linear-gradient(145deg, #f8fafc, #b8c2d0)"
                      appId={`native:${app.id}`}
                    />
                  </DockItem>
                ))}
              </>
            )}
            {(activeTaskCount > 0 || taskSpaceOpen) && (
              <DockItem
                onClick={() => setTaskSpaceOpen(true)}
                title="任务空间"
                running={taskSpaceOpen}
              >
                <div className="relative">
                  <MacAppIcon
                    icon={ListChecksIcon}
                    gradient="linear-gradient(150deg, #a5b4fc 0%, #6366f1 60%, #4338ca 100%)"
                    appId="system:tasks"
                  />
                  <ApprovalCountBadge
                    count={taskProjection?.counts.waitingApproval ?? 0}
                  />
                </div>
              </DockItem>
            )}
            {(decidableApprovalCount > 0 || decisionInboxOpen) && (
              <DockItem
                onClick={() => setDecisionInboxOpen(true)}
                title="审批收件箱"
                running={decisionInboxOpen}
              >
                <div className="relative">
                  <MacAppIcon
                    icon={ShieldCheckIcon}
                    gradient="linear-gradient(150deg, #fcd34d, #d97706)"
                    appId="system:decision-inbox"
                  />
                  <ApprovalCountBadge count={decidableApprovalCount} />
                </div>
              </DockItem>
            )}
            {showWidget && (
              <DockItem
                onClick={() => setShowWidget(true)}
                title="活动监视器"
                running={showWidget}
              >
                <MacAppIcon
                  icon={CpuIcon}
                  gradient="linear-gradient(150deg, #1e293b 0%, #0f172a 60%, #020617 100%)"
                  appId="system:activity-monitor"
                />
              </DockItem>
            )}
            <DockItem
              onClick={openSystemSettings}
              title="系统设置"
              running={accountSecurityOpen}
            >
              <MacAppIcon
                icon={MAC_SYSTEM_APPS.settings.icon}
                gradient={MAC_SYSTEM_APPS.settings.gradient}
                appId="system:settings"
              />
            </DockItem>
            {/* 任务轨：进行中的 Agent 任务和应用并列，窗口挡不住 */}
            <DockTaskRail
              tasks={taskProjection?.tasks}
              agents={desktopAgents}
              onOpenTask={openTaskThread}
              onOpenTaskSpace={openTaskSpace}
            />
            <span className="mac-dock-separator" />
            {/* 最小化窗口托盘 */}
            {windows
              .filter((win) => minimized.has(win.id))
              .map((win) => (
                <DockItem
                  key={`minimized:${win.id}`}
                  onClick={() => {
                    restoreWindow(win.id);
                    playSystemSound("whoosh");
                  }}
                  title={`${win.title} · 点击恢复窗口`}
                >
                  <div className="mac-dock-minimized-window">
                    <div className="mac-dock-mini-titlebar">
                      <span className="mini-dot" />
                      <span className="mini-dot" />
                      <span className="mini-dot" />
                    </div>
                    {/* 缩略窗口只画轮廓；标题在 Dock 提示里，8px 的字读不出来。 */}
                    <div className="mac-dock-mini-body" />
                    <span className="mac-dock-mini-badge">
                      <EchoMark tone="brand" className="size-2.5" />
                    </span>
                  </div>
                </DockItem>
              ))}
            {/* 原汁原味 macOS 独立立体晶透废纸篓 */}
            <DockItem
              onClick={handleOpenTrash}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setTrashMenu({ x: event.clientX, y: event.clientY });
              }}
              title={
                trashEntries.length > 0
                  ? `废纸篓 (${trashEntries.length} 项)`
                  : "废纸篓"
              }
            >
              <MacDockTrash
                isFull={trashEntries.length > 0}
                itemCount={trashEntries.length}
              />
            </DockItem>
          </Dock>
        </div>
      </section>

      <div
        inert={desktopMode === "pure"}
        aria-hidden={desktopMode === "pure" || undefined}
        className={cn(
          "pointer-events-none absolute inset-0 z-40 transition-all duration-500",
          desktopMode === "pure"
            ? "pointer-events-none scale-95 opacity-0"
            : "pointer-events-none scale-100 opacity-100 [&>*]:pointer-events-auto",
        )}
      >
        {/* 最小化只隐藏不卸载：iframe 不重载，Agent 窗口保留当前会话和路由。 */}
        {windows.map((win, i) => {
          const systemApp = systemAppForWindow(win.id);
          return (
            <AppWindow
              key={win.id}
              win={
                systemApp
                  ? {
                      ...win,
                      content: (
                        <SystemAppWindowProvider>
                          {renderSystemApp(systemApp)}
                        </SystemAppWindowProvider>
                      ),
                    }
                  : win
              }
              index={i}
              focused={focusedWin === win.id}
              hidden={minimized.has(win.id)}
              stackOrder={windowStack.indexOf(win.id)}
              initialGeometry={geometries?.[win.id]}
              onGeometryChange={(geom) => updateWindowGeometry(win.id, geom)}
              onFocus={() => focusWindow(win.id)}
              onClose={() =>
                systemApp ? closeSystemApp(systemApp) : closeWindow(win.id)
              }
              onMinimize={() => minimizeWindow(win.id)}
            />
          );
        })}
        {pairedSplitWindows && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整分屏宽度"
            data-testid="split-window-divider"
            data-desktop-interactive
            title="拖动调整左右分屏比例 · 双击恢复均分"
            onPointerDown={handleSplitDividerPointerDown}
            onDoubleClick={() => {
              updateWindowGeometry(
                pairedSplitWindows.left.win.id,
                computeWindowPresetGeometry("left"),
              );
              updateWindowGeometry(
                pairedSplitWindows.right.win.id,
                computeWindowPresetGeometry("right"),
              );
              playSystemSound("snap");
            }}
            className="group/split absolute flex cursor-col-resize items-center justify-center"
            style={{
              left: pairedSplitWindows.left.geom.x + pairedSplitWindows.left.geom.w - 3,
              top: pairedSplitWindows.left.geom.y,
              height: pairedSplitWindows.left.geom.h,
              width: 10,
              zIndex: 65,
            }}
          >
            <span className="h-12 w-1 rounded-full bg-foreground/20 opacity-40 transition-all group-hover/split:h-24 group-hover/split:bg-core group-hover/split:opacity-95" />
          </div>
        )}
      </div>

      {/* System-owned surfaces are siblings of application windows so their
          z-index is not trapped inside the desktop-content stacking context. */}
      {spotlightOpen && (
        <Suspense fallback={null}>
          <MacSpotlight
            open={spotlightOpen}
            query={query}
            apps={macShellApps}
            windows={spotlightWindows}
            quickCommands={spotlightCommands}
            agents={spotlightAgents}
            recentTasks={spotlightTasks}
            onQueryChange={setQuery}
            onClose={() => setOverlay("spotlight", false)}
            onSubmit={submit}
            onExecuteInstantAction={executeInstantDesktopAction}
            onDispatchIntent={(prompt) => {
              void dispatchDesktopIntent(prompt);
            }}
          />
        </Suspense>
      )}
      {appOpenChoice && (
        <Suspense fallback={null}>
          <AppOpenChoice
            name={appOpenChoice.name}
            presentation={
              findWorkbenchApp(appOpenChoice.route ?? "")?.presentation
            }
            supportedPresentations={
              findWorkbenchApp(appOpenChoice.route ?? "")?.supportedPresentations
            }
            onClose={() => setAppOpenChoice(null)}
            onStandalone={() => {
              const selected = appOpenChoice;
              setAppOpenChoice(null);
              if (selected) openApp(selected);
            }}
            onWorkbench={() => {
              const selected = appOpenChoice;
              setAppOpenChoice(null);
              const current = visibleDesktopApps.find(
                (app) => app.route === selected?.route,
              );
              if (current) navigate(workbenchRoute(current.route));
              else toast.info("应用当前不可用，请在应用中心查看。");
            }}
          />
        </Suspense>
      )}
      {launchpadMounted && (
        <Suspense fallback={null}>
          <MacLaunchpad
            open={launchpadOpen}
            apps={macShellApps}
            onClose={() => setOverlay("launchpad", false)}
          />
        </Suspense>
      )}
      {missionControlOpen && (
        <Suspense fallback={null}>
          <MissionControl
            open={missionControlOpen}
            windows={windows}
            activeWindowId={focusedWin}
            onSelectWindow={(id) => {
              playSystemSound("snap");
              focusWindow(id);
              setMissionControlOpen(false);
            }}
            onCloseWindow={(id) => {
              playSystemSound("toggle");
              const app = systemAppForWindow(id);
              if (app) closeSystemApp(app);
              else closeWindow(id);
            }}
            onClose={() => {
              playSystemSound("whoosh");
              setMissionControlOpen(false);
            }}
          />
        </Suspense>
      )}
      {switcherState.open && (
        <Suspense fallback={null}>
          <WindowSwitcherHud
            open={switcherState.open}
            items={switcherState.items}
            selectedIndex={switcherState.selectedIndex}
            onSelect={(id) => {
              playSystemSound("snap");
              restoreWindow(id);
              setSwitcherState({ open: false, items: [], selectedIndex: 0 });
            }}
            onCloseWindow={(id) => {
              playSystemSound("toggle");
              const sys = systemAppForWindow(id);
              if (sys) closeSystemApp(sys);
              else closeWindow(id);
              setSwitcherState((prev) => {
                const nextItems = prev.items.filter((item) => item.id !== id);
                if (nextItems.length === 0) {
                  return { open: false, items: [], selectedIndex: 0 };
                }
                return {
                  open: true,
                  items: nextItems,
                  selectedIndex: Math.min(prev.selectedIndex, nextItems.length - 1),
                };
              });
            }}
            onClose={() =>
              setSwitcherState({ open: false, items: [], selectedIndex: 0 })
            }
          />
        </Suspense>
      )}
      {controlCenterOpen && (
        <Suspense fallback={null}>
          <MacControlCenter
            open={controlCenterOpen}
            onClose={() => setOverlay("controlCenter", false)}
            onOpenSettings={openSystemSettings}
            onOpenLiquidGlass={openLiquidGlass}
            onOpenSuperDevice={() => setSuperDeviceOpen(true)}
            focusMode={focusMode}
            onToggleFocusMode={toggleFocusMode}
            systemControls={systemControls}
            onSetWifiEnabled={(enabled) =>
              applySystemControl("Wi-Fi", () =>
                window.echo!.systemControls!.setWifiEnabled(enabled),
              )
            }
            onSetBluetoothEnabled={(enabled) =>
              applySystemControl("蓝牙", () =>
                window.echo!.systemControls!.setBluetoothEnabled(enabled),
              )
            }
            onSetAudioVolume={(percentage) =>
              applySystemControl("音量", () =>
                window.echo!.systemControls!.setAudioVolume(percentage),
              )
            }
            onToggleAudioMute={(muted) =>
              applySystemControl("静音", () =>
                window.echo?.systemControls?.setAudioMuted?.(muted) ??
                Promise.resolve({ ok: false, error: "mute_unavailable" }),
              )
            }
            onSetDisplayBrightness={(percentage) =>
              applySystemControl("显示器亮度", () =>
                window.echo!.systemControls!.setDisplayBrightness(percentage),
              )
            }
          />
        </Suspense>
      )}
      {liquidGlassOpen && (
        <Suspense fallback={null}>
          <MacLiquidGlassPanel
            open={liquidGlassOpen}
            style={liquidGlassStyle}
            intensity={liquidGlassIntensity}
            tuning={liquidGlassTuning}
            desktopTheme={desktopTheme}
            onDesktopThemeChange={handleSelectDesktopTheme}
            onStyleChange={setLiquidGlassStyle}
            onIntensityChange={setLiquidGlassIntensity}
            onTuningChange={patchLiquidGlassTuning}
            onResetTuning={resetLiquidGlass}
            onClose={() => setOverlay("liquidGlass", false)}
          />
        </Suspense>
      )}
      {notificationsOpen && (
        <Suspense fallback={null}>
          <MacNotificationCenter
            open={notificationsOpen}
            onClose={() => setOverlay("notifications", false)}
            notifications={nativeNotifications}
            actionableItems={desktopEventNotifications}
            nativeServiceAvailable={notificationServiceAvailable}
            onDismiss={(notificationId) => {
              void dismissNativeNotification(notificationId);
            }}
            onClear={() => {
              void clearNativeNotifications();
            }}
          />
        </Suspense>
      )}
      {aboutOpen && (
        <Suspense fallback={null}>
          <MacAboutDialog
            open={aboutOpen}
            onClose={() => setOverlay("about", false)}
            onOpenSettings={openSystemSettings}
            agentHealth={agentDesktopHealth}
            updateStatus={systemUpdateStatus}
            updateCapabilities={systemUpdateCapabilities}
            updateBusy={systemUpdateBusy}
            onRefreshUpdate={() => void refreshSystemUpdate()}
            onApplyUpdate={() => void applySystemUpdate()}
            onRestart={
              availableSystemActions.restart
                ? () => requestSystemAction("restart")
                : undefined
            }
          />
        </Suspense>
      )}

      {pendingSystemAction && (
        <Suspense fallback={null}>
          <MacSystemActionDialog
            action={pendingSystemAction}
            busy={systemActionBusy}
            error={systemActionError}
            onCancel={cancelSystemAction}
            onConfirm={() => void confirmSystemAction()}
            webSession={webSession}
          />
        </Suspense>
      )}

      {pendingAppControl !== null && (
        <Suspense fallback={null}>
          <HighRiskApprovalDialog
            open={pendingAppControl !== null}
            title={`${pendingAppControl?.operation === "stop" ? "停止" : "启动"}“${pendingAppControl?.app.name ?? "应用"}”？`}
            description={
              pendingAppControl?.operation === "stop"
                ? "停止后应用页面将不可访问，但配置和 NAS 数据不会删除；之后可以随时重新启动。"
                : "启动容器会改变设备运行状态并占用存储、内存和网络端口，需要管理员本人复核。"
            }
            targetLabel={
              pendingAppControl?.app.description || pendingAppControl?.app.image
            }
            confirmLabel={
              pendingAppControl?.operation === "stop" ? "确认停止" : "确认启动"
            }
            onCancel={() => setPendingAppControl(null)}
            onConfirm={confirmAppControl}
          />
        </Suspense>
      )}

      {memorySentinelOpen && (
        <Suspense fallback={null}>
          <AmbientMemorySentinelSheet
            open={memorySentinelOpen}
            onClose={() => setMemorySentinelOpen(false)}
            auditIntegrity={taskProjection?.auditIntegrity ?? null}
            trustedMcpCount={trustedMcpCount}
            onInsertCredentialHandle={(handle) => {
              const token = handle.startsWith("@") ? handle : `@${handle}`;
              setMemorySentinelOpen(false);
              intentInsertTextRef.current?.(token);
            }}
          />
        </Suspense>
      )}

      {ephemeralResultTask && (
        <Suspense fallback={null}>
          <EphemeralResultSurface
            task={ephemeralResultTask}
            onClose={() => setEphemeralResultTask(null)}
            onDismiss={(task) => handleDismissEphemeralTask(task.id)}
            onOpenWorkbench={(task, artifact) => {
              setEphemeralResultTask(null);
              openTaskThread(task, artifact);
            }}
            onFollowUp={(task, prompt) => {
              setEphemeralResultTask(null);
              void dispatchDesktopIntent(prompt, task.agentId ?? undefined);
            }}
            onHandoffToTV={(task) => handleHandoffTaskToTV(task)}
          />
        </Suspense>
      )}

      {automationSetupOpen && (
        <Suspense fallback={null}>
          <AutomationSetupDrawer
            open={automationSetupOpen}
            onClose={() => setAutomationSetupOpen(false)}
            onOpenBrowser={() => {
              setAutomationSetupOpen(false);
              setDesktopMode("workspace");
              openBrowser();
            }}
            onOpenComputerConsole={() => {
              setAutomationSetupOpen(false);
              openComputerConsole();
            }}
            onOpenOperatorPip={() => {
              setAutomationSetupOpen(false);
              setOperatorPipOpen(true);
            }}
          />
        </Suspense>
      )}

      {operatorPipOpen && (
        <Suspense fallback={null}>
          <DesktopOperatorPip
            open={operatorPipOpen}
            onClose={() => setOperatorPipOpen(false)}
            binding={desktopAutomationBinding}
            activeThreadId={
              activeAutomationThreadId ?? activeAutomationTask?.threadId ?? null
            }
            activeTaskTitle={activeAutomationTask?.title ?? null}
            onOpenComputerConsole={openComputerConsole}
            onOpenBrowser={() => {
              setDesktopMode("workspace");
              openBrowser();
            }}
            onReleaseBinding={() => handleAutomationBindingChange(null)}
          />
        </Suspense>
      )}

      {!operatorPipOpen &&
        (desktopAutomationBinding !== null ||
          Boolean(activeAutomationTask)) && (
          <button
            type="button"
            data-testid="desktop-operator-floating-pill"
            data-desktop-interactive
            onClick={() => setOperatorPipOpen(true)}
            className="fixed right-5 top-11 z-[95] inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-card/85 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur-xl transition-transform hover:scale-[1.03] active:scale-[0.98]"
          >
            <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
            <PictureInPicture2Icon className="size-3.5 text-core" />
            <span>
              {boundAutomationTargetLabel
                ? `实况接管 · ${boundAutomationTargetLabel}`
                : "实况接管中"}
            </span>
          </button>
        )}

      {desktopApprovalConsent && (
        <div data-desktop-interactive className="fixed inset-0 z-[120]">
          <Suspense fallback={null}>
            <TaskApprovalDialog
              consent={desktopApprovalConsent}
              busy={desktopApprovalBusy}
              onCancel={() => {
                if (!desktopApprovalBusy) setDesktopApprovalConsent(null);
              }}
              onConfirm={() => void confirmDesktopApproval()}
            />
          </Suspense>
        </div>
      )}
    </main>
  );

  return (
    <DesktopWallpaperToneContext.Provider value={wallpaperTone}>
      <DesktopWallpaperVariantContext.Provider value={wallpaper}>
        {desktop}
      </DesktopWallpaperVariantContext.Provider>
    </DesktopWallpaperToneContext.Provider>
  );
}

export function DesktopShellPage() {
  const {
    authStatus,
    authError,
    user,
    isAuthenticated,
    isLoading: authLoading,
    isBackendStarting,
    retryAuth,
    logout: logoutSession,
  } = useAuth();
  const {
    applianceAuthed,
    applianceAuthRequired,
    applianceRole,
    applianceAuthError,
    retryDesktopAuth,
    handleLoginSuccess,
    markSignedOut,
  } = useDesktopAuthSession({
    authLoading,
    authError,
    authStatus,
    isAuthenticated,
    retryAuth,
  });

  // 主认证或 appliance 会话未确认时失败关闭，不渲染已登录桌面。
  if (authLoading || applianceAuthed === null) {
    return (
      <ApplianceSessionGate
        state={
          authError || applianceAuthError
            ? "unavailable"
            : isBackendStarting
              ? "starting"
              : "checking"
        }
        onRetry={retryDesktopAuth}
      />
    );
  }

  if (applianceAuthed === false) {
    return <DesktopLoginGate onSuccess={handleLoginSuccess} />;
  }

  return (
    <AuthenticatedDesktopShell
      authStatus={authStatus}
      authError={authError}
      user={user}
      isAuthenticated={isAuthenticated}
      authLoading={authLoading}
      logoutSession={logoutSession}
      applianceAuthRequired={applianceAuthRequired}
      applianceRole={applianceRole}
      onSignedOut={markSignedOut}
    />
  );
}

export default DesktopShellPage;
