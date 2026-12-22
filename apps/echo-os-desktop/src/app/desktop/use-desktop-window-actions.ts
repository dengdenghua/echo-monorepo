import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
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
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import {
  systemAppForWindow,
  systemAppWindow,
  useSystemAppWindow,
  type SystemAppId,
} from "@/appliance/system-app-window";
import {
  computeWindowPresetGeometry,
  type DesktopWindow,
} from "@/appliance/app-window";
import {
  computeAutoTileGeometries,
  maximizedRect,
  MIN_W,
} from "@/appliance/app-window-geometry";
import { useTVHandoff } from "./use-tv-handoff";
import type { WindowSwitcherItem } from "@/appliance/window-switcher-hud";
import {
  loadAgentWorkspaceConfig,
  RELAY_CONTEXT_TO_WORKBENCH_EVENT,
  type RelayContextToWorkbenchPayload,
} from "@/appliance/agent-workspace";
import { eventBus } from "@/core/events";
import type { OfficeLayoutPreset } from "@/appliance/shell/mac-shell-types";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { useDesktopSpaces } from "@/appliance/use-desktop-spaces";
import { buildPhoneMirrorWindow } from "./desktop-lazy-apps";

export function useDesktopWindowActions({
  actor,
  desktopMode,
  setDesktopMode,
  setFocusMode,
  authLoading,
  authError,
  authStatusEnabled,
  isAuthenticated,
  trashCount,
}: {
  actor: string;
  desktopMode: DesktopMode;
  setDesktopMode: (mode: DesktopMode) => void;
  setFocusMode: (value: boolean) => void;
  authLoading: boolean;
  authError: Error | null;
  authStatusEnabled: boolean | undefined;
  isAuthenticated: boolean;
  trashCount: number;
}) {
  // 桌面窗口:系统应用直接渲染 React 内容，第三方应用才使用 iframe。
  const {
    windows,
    minimized,
    geometries,
    stack: windowStack,
    openWindow,
    closeWindow,
    minimizeWindow,
    restoreWindow: rawRestoreWindow,
    focusWindow: rawFocusWindow,
    openWorkspace,
    updateWindowGeometry,
  } = useDesktopWorkspaces(useCallback(() => setDesktopMode("workspace"), [setDesktopMode]));

  const desktopSpaces = useDesktopSpaces(actor);

  useEffect(() => {
    const ids = windows.map((w) => w.id);
    for (const id of ids) {
      if (!desktopSpaces.windowSpaceMap[id]) {
        desktopSpaces.assignWindowToSpace(id, desktopSpaces.activeSpaceId);
      }
    }
    desktopSpaces.pruneWindowSpaceMap(ids);
  }, [desktopSpaces, windows]);

  const focusWindow = useCallback(
    (id: string) => {
      desktopSpaces.switchSpace(desktopSpaces.spaceForWindow(id));
      rawFocusWindow(id);
    },
    [desktopSpaces, rawFocusWindow],
  );

  const restoreWindow = useCallback(
    (id: string) => {
      desktopSpaces.switchSpace(desktopSpaces.spaceForWindow(id));
      rawRestoreWindow(id);
    },
    [desktopSpaces, rawRestoreWindow],
  );

  // Switching spaces or moving a window doesn't change the global stack.
  // Pick the frontmost visible window synchronously, including after close
  // and minimize, so keyboard commands never target a hidden desktop.
  const visibleWindows = useMemo(
    () => windows.filter(
      (win) =>
        !minimized.has(win.id) &&
        desktopSpaces.spaceForWindow(win.id) === desktopSpaces.activeSpaceId,
    ),
    [desktopSpaces, minimized, windows],
  );
  const visibleIds = new Set(visibleWindows.map((win) => win.id));
  const focusedWin =
    [...windowStack].reverse().find((id) => visibleIds.has(id)) ?? null;
  const hasForegroundWindow = visibleWindows.length > 0;

  const [taskSpaceFocus, setTaskSpaceFocus] = useState<{
    taskId: string;
  } | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  // 从「手机镜像」进入时，设备连接先说明有没有可镜像的手机。
  const [deviceLinkIntent, setDeviceLinkIntent] = useState<
    "devices" | "phone-mirror"
  >("devices");

  const closeSystemAppRef = useRef<(app: SystemAppId) => void>(() => {});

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
  const [browserOpen, setBrowserOpen] = useSystemAppWindow(
    "browser",
    windows,
    openWindow,
    closeWindow,
  );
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
  const [hubOpen, setHubOpen] = useSystemAppWindow(
    "hub",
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
    if (trashCount === 0) {
      toast.info("废纸篓已是空的");
      return;
    }
    setFileOpenTrash(true);
    setFileManagerOpen(true);
  }, [setFileManagerOpen, trashCount]);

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

  useDesktopWorkspaceRequest({
    ready: !authLoading && (authStatusEnabled === false || isAuthenticated),
    onOpen: openWorkspace,
  });
  const browserSessionReady =
    !authLoading && !authError && (authStatusEnabled === false || isAuthenticated);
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
    [openWorkspace, restoreWindow, setDesktopMode, windows],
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

  const ensureWorkbenchWindow = useCallback(
    (geometry: WindowGeometry) => {
      const existing = windows.find((entry) =>
        Boolean(entry.workspaceRoute?.startsWith("/workspace/realtime")),
      );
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
      if (preset === "org-collab") {
        const leftGeom = computeWindowPresetGeometry("left");
        const rightGeom = computeWindowPresetGeometry("right");
        ensureWorkbenchWindow(leftGeom);
        openWorkspace("/workspace/organizations", {
          title: "组织与云盘",
          geometry: rightGeom,
        });
        toast.info("已切换：企业协作双栏（工作台 + 组织云盘）");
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
          buildPhoneMirrorWindow({
            id: targetWinId,
            title: existingPhone?.title || "手机协同",
            onClose: () => closeWindow(targetWinId),
            onRelayToWorkbench: relayContextToWorkbench,
            onOpenDeviceLink: () => {
              setDeviceLinkIntent("phone-mirror");
              setDeviceLinkOpen(true);
            },
          }),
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
    [
      closeWindow,
      ensureWorkbenchWindow,
      openWindow,
      openWorkspace,
      relayContextToWorkbench,
      setDesktopMode,
      setDeviceLinkOpen,
      setFocusMode,
      windows,
    ],
  );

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

  const closeFilesApp = useCallback(() => {
    setFileManagerOpen(false);
    setFileOpenTrash(false);
  }, [setFileManagerOpen]);

  const closePhotosApp = useCallback(() => {
    setPhotosOpen(false);
    setPhotoSearchRequest(null);
  }, [setPhotosOpen]);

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
    const candidates = visibleWindows
      .map((win) => ({ win, geom: geometries?.[win.id] }))
      .filter(
        (entry): entry is { win: DesktopWindow; geom: WindowGeometry } =>
          Boolean(entry.geom && !entry.geom.maximized),
      )
      .sort((a, b) => a.geom.x - b.geom.x);
    if (candidates.length < 2) return null;
    for (let i = 0; i < candidates.length - 1; i++) {
      const left = candidates[i]!;
      const right = candidates[i + 1]!;
      const seamGap = right.geom.x - (left.geom.x + left.geom.w);
      const minH = Math.max(300, area.height * 0.65);
      if (
        left.geom.x <= area.x + 20 &&
        seamGap >= 0 &&
        seamGap <= 20 &&
        left.geom.h >= minH &&
        right.geom.h >= minH &&
        left.geom.w + right.geom.w >= area.width - 72
      ) {
        return { left, right };
      }
    }
    return null;
  }, [desktopMode, geometries, visibleWindows]);

  const pairedSplitRef = useRef<{
    leftId: string;
    rightId: string;
    ratio: number;
  } | null>(null);
  pairedSplitRef.current = pairedSplitWindows
    ? {
        leftId: pairedSplitWindows.left.win.id,
        rightId: pairedSplitWindows.right.win.id,
        ratio:
          pairedSplitWindows.left.geom.w /
          Math.max(
            1,
            pairedSplitWindows.left.geom.w + pairedSplitWindows.right.geom.w,
          ),
      }
    : null;

  const visibleSplitEligibleRef = useRef(new Set<string>());
  visibleSplitEligibleRef.current = new Set(
    visibleWindows
      .filter((win) => !geometries?.[win.id]?.maximized)
      .map((win) => win.id),
  );

  // 视口缩窄（如 1280x800 -> 1024x768）时按比例重排已配对的分屏窗口，
  // 防止两窗独立 clamp 后相互重叠并丢失分屏分隔条。
  useEffect(() => {
    if (typeof window === "undefined") return;
    let rafId = 0;
    const handleResize = () => {
      const splitSnapshot = pairedSplitRef.current;
      if (!splitSnapshot) return;
      cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        if (
          !visibleSplitEligibleRef.current.has(splitSnapshot.leftId) ||
          !visibleSplitEligibleRef.current.has(splitSnapshot.rightId)
        ) {
          return;
        }
        const full = maximizedRect(getDesktopWorkAreaSync());
        const gap = 8;
        const availW = Math.max(200, full.w - gap);
        const minPane = Math.min(MIN_W, Math.floor(availW / 2));
        const leftW = Math.round(
          Math.max(
            minPane,
            Math.min(availW - minPane, availW * splitSnapshot.ratio),
          ),
        );
        const rightW = Math.max(minPane, availW - leftW);
        updateWindowGeometry(splitSnapshot.leftId, {
          x: full.x,
          y: full.y,
          w: leftW,
          h: full.h,
          maximized: false,
        });
        updateWindowGeometry(splitSnapshot.rightId, {
          x: full.x + leftW + gap,
          y: full.y,
          w: rightW,
          h: full.h,
          maximized: false,
        });
      });
    };
    window.addEventListener("resize", handleResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
    };
  }, [updateWindowGeometry]);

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

  const openTaskSpace = useCallback(
    (taskId?: string) => {
      setTaskSpaceFocus(taskId ? { taskId } : null);
      setTaskSpaceOpen(true);
    },
    [setTaskSpaceOpen],
  );

  const openTaskThread = useCallback(
    (task: EchoTaskProjection, artifact?: string) => {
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
    },
    [openTaskSpace, openWorkspace],
  );

  const openComputerConsole = useCallback(() => {
    setDesktopMode("workspace");
    openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
  }, [openWorkspace, setDesktopMode]);

  const focusedWindowTitle = focusedWin
    ? windows.find((win) => win.id === focusedWin)?.title
    : null;
  const menuBarActiveApp =
    desktopMode === "pure" || !focusedWindowTitle
      ? "ECHO OS"
      : focusedWindowTitle === "文件"
        ? "文件管理器"
        : focusedWindowTitle;

  const autoTileActiveSpace = useCallback(() => {
    setDesktopMode("workspace");
    const activeIds = visibleWindows.map((win) => win.id);
    if (activeIds.length === 0) {
      toast.info("当前空间没有可平铺的窗口");
      return;
    }
    const nextGeoms = computeAutoTileGeometries(
      activeIds,
      getDesktopWorkAreaSync(),
    );
    for (const [id, geom] of Object.entries(nextGeoms)) {
      updateWindowGeometry(id, geom);
    }
    playSystemSound("snap");
    toast.success(`已智能平铺 ${activeIds.length} 个窗口`);
  }, [setDesktopMode, updateWindowGeometry, visibleWindows]);

  const sendToTV = useTVHandoff(actor);
  const handoffWindowToTV = useCallback(
    (win: DesktopWindow) => {
      sendToTV({
        title: win.title,
        prompt: win.threadId ? null : `请继续处理来自桌面窗口「${win.title}」的任务，给出下一步行动建议。`,
        threadId: win.threadId ?? null,
      });
    },
    [sendToTV],
  );

  return {
    windows,
    minimized,
    focusedWin,
    geometries,
    windowStack,
    openWindow,
    closeWindow,
    minimizeWindow,
    restoreWindow,
    focusWindow,
    openWorkspace,
    updateWindowGeometry,
    hasForegroundWindow,
    taskSpaceFocus,
    settingsBusy,
    setSettingsBusy,
    deviceLinkIntent,
    setDeviceLinkIntent,
    closeSystemAppRef,
    fileManagerOpen,
    setFileManagerOpen,
    photosOpen,
    setPhotosOpen,
    taskSpaceOpen,
    setTaskSpaceOpen,
    decisionInboxOpen,
    setDecisionInboxOpen,
    showWidget,
    setShowWidget,
    accountSecurityOpen,
    setAccountSecurityOpen,
    browserOpen,
    setBrowserOpen,
    storageCenterOpen,
    setStorageCenterOpen,
    deviceLinkOpen,
    setDeviceLinkOpen,
    hubOpen,
    setHubOpen,
    browserSearchRequest,
    setBrowserSearchRequest,
    openBrowser,
    photoSearchRequest,
    setPhotoSearchRequest,
    fileOpenRequest,
    fileOpenTrash,
    handleOpenTrash,
    handleEmptyTrash,
    relayContextToWorkbench,
    ensureWorkbenchWindow,
    applyOfficeLayoutPreset,
    buildWindowSwitcherItems,
    closeFilesApp,
    closePhotosApp,
    closeSystemApp,
    pairedSplitWindows,
    handleSplitDividerPointerDown,
    openTaskSpace,
    openTaskThread,
    openComputerConsole,
    menuBarActiveApp,
    desktopSpaces,
    autoTileActiveSpace,
    handoffWindowToTV,
  };
}
