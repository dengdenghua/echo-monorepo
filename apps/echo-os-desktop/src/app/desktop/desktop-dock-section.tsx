import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AppWindowIcon,
  CpuIcon,
  FolderIcon,
  ListChecksIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { workbenchRoutePath } from "@/core/workbench/apps";
import { Dock, DockItem } from "@/appliance/dock";
import { EchoMark } from "@/components/brand/echo-mark";
import { MacDockTrash } from "@/appliance/mac-dock-trash";
import { DockTaskRail } from "@/appliance/dock-task-rail";
import { MAC_SYSTEM_APPS } from "@/appliance/shell/mac-shell-core";
import { MacAppIcon } from "@/appliance/shell/mac-app-icon";
import {
  persistDesktopMode,
  type DesktopMode,
  type DesktopTheme,
} from "@/appliance/intent-desktop-surface";
import type { MacLiquidGlassStyle } from "@/appliance/shell/mac-shell-types";
import type { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import { nativeWindowMatchesApp } from "@/appliance/apps-native";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { CORE_DOCK_APP_ROUTES, type DesktopApp } from "./desktop-apps-registry";
import { ApprovalCountBadge } from "./desktop-login-gate";
import type { DesktopAgentSummary, useDesktopApprovals } from "./use-desktop-approvals";
import type { useDesktopOrganizerState } from "./use-desktop-organizer-state";
import type { useDesktopWindowActions } from "./use-desktop-window-actions";
import type { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import type { useDesktopSuggestions } from "./use-desktop-suggestions";
import type { useDesktopIntentRunner } from "./use-desktop-intent-runner";

interface DesktopDockSectionProps {
  authLoading: boolean;
  desktopMode: DesktopMode;
  setDesktopMode: React.Dispatch<React.SetStateAction<DesktopMode>>;
  desktopTheme: DesktopTheme;
  liquidGlassStyle: MacLiquidGlassStyle;
  cycleWallpaper: () => void;
  visibleDesktopApps: readonly DesktopApp[];
  tasks: EchoTaskProjection[] | undefined;
  waitingApprovalBadgeCount: number;
  desktopAgents: DesktopAgentSummary[];
  overlays: ReturnType<typeof useDesktopOverlays>;
  organizerState: ReturnType<typeof useDesktopOrganizerState>;
  windowActions: ReturnType<typeof useDesktopWindowActions>;
  appLauncher: ReturnType<typeof useDesktopAppLauncher>;
  suggestionsState: ReturnType<typeof useDesktopSuggestions>;
  approvals: ReturnType<typeof useDesktopApprovals>;
  intentRunner: ReturnType<typeof useDesktopIntentRunner>;
}

export function DesktopDockSection({
  authLoading,
  desktopMode,
  setDesktopMode,
  desktopTheme,
  liquidGlassStyle,
  cycleWallpaper,
  visibleDesktopApps,
  tasks,
  waitingApprovalBadgeCount,
  desktopAgents,
  overlays,
  organizerState,
  windowActions,
  appLauncher,
  suggestionsState,
  approvals,
  intentRunner,
}: DesktopDockSectionProps) {
  const {
    desktopMenu,
    setDesktopMenu,
    nativeWindowMenu,
    setNativeWindowMenu,
    trashMenu,
    setTrashMenu,
    trashEntries,
    setDesktopDrawerOpen,
  } = organizerState;
  const {
    windows,
    minimized,
    restoreWindow,
    taskSpaceOpen,
    setTaskSpaceOpen,
    decisionInboxOpen,
    setDecisionInboxOpen,
    showWidget,
    setShowWidget,
    accountSecurityOpen,
    openTaskSpace,
    openTaskThread,
    handleOpenTrash,
    handleEmptyTrash,
  } = windowActions;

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
    overlays.launchpadOpen ||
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

  return (
    <>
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
          <button
            type="button"
            onClick={() => overlays.setOverlay("about", true)}
          >
            显示简介<span>Ctrl+I</span>
          </button>
          <button type="button" onClick={cycleWallpaper}>
            更改墙纸…
          </button>
          <button type="button" onClick={appLauncher.openLiquidGlass}>
            流光玻璃…
            <span>{liquidGlassStyle === "crystal" ? "晶透" : "柔光"}</span>
          </button>
          <button
            type="button"
            onClick={() => suggestionsState.setMemorySentinelOpen(true)}
          >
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
          <button
            type="button"
            onClick={() => overlays.setOverlay("launchpad", true)}
          >
            显示应用库
          </button>
          <button
            type="button"
            onClick={() => overlays.setOverlay("controlCenter", true)}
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
              appLauncher.focusNativeWindow(nativeWindowMenu.window.id);
              setNativeWindowMenu(null);
            }}
          >
            显示 {nativeWindowMenu.appName}
          </button>
          <button
            type="button"
            onClick={() => {
              appLauncher.minimizeNativeWindow(nativeWindowMenu.window.id);
              setNativeWindowMenu(null);
            }}
          >
            最小化
          </button>
          <div />
          <button
            type="button"
            onClick={() => {
              appLauncher.closeNativeWindow(nativeWindowMenu.window.id);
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

      <div
        data-dock-edge-sensor
        data-desktop-interactive
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 z-[59] h-3.5"
        onPointerEnter={revealDock}
        onPointerLeave={scheduleHideDock}
      />

      {!dockRevealed &&
        (approvals.waitingApprovalCount > 0 || approvals.activeTaskCount > 0 ? (
          <button
            type="button"
            data-testid="ambient-dock-pill"
            data-desktop-interactive
            onPointerEnter={revealDock}
            onClick={() => {
              revealDock();
              if (approvals.decidableApprovalCount > 0) {
                setDecisionInboxOpen(true);
              } else if (approvals.waitingApprovalCount > 0) {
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
                approvals.waitingApprovalCount > 0
                  ? "animate-pulse bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]"
                  : "animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]",
              )}
            />
            <span className="truncate">
              {approvals.waitingApprovalCount > 0
                ? `${approvals.waitingApprovalCount} 项操作待你批准`
                : `${approvals.activeTaskCount} 个任务后台执行中`}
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
        <Dock className="mac-dock" onItemActivate={overlays.closeTransient}>
          <DockItem
            onClick={appLauncher.openFinder}
            title="文件"
            running
            fileDropLabel="整理并归档到文件"
            onFileDrop={(files) => {
              const names = files
                .slice(0, 3)
                .map((file) => file.name)
                .join("、");
              void intentRunner.dispatchDesktopIntent(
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
            onClick={() => overlays.setOverlay("launchpad", true)}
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
                  appLauncher.isDesktopAppRunning(app)),
            )
            .map((app) => {
              const Icon = app.icon;
              const running = appLauncher.isDesktopAppRunning(app);
              const dropConfig = intentRunner.getDockFileDropConfig(app.route);
              return (
                <DockItem
                  key={app.name}
                  onClick={() => appLauncher.chooseAppPresentation(app)}
                  title={app.name}
                  running={running}
                  fileDropLabel={dropConfig?.label}
                  onFileDrop={dropConfig?.onDrop}
                >
                  <MacAppIcon
                    icon={Icon}
                    iconUrl={
                      app.route === "/hub"
                        ? appLauncher.appStoreApp?.iconDataUrl || undefined
                        : undefined
                    }
                    gradient={app.color}
                    appId={`echo:${app.route}`}
                    state={
                      app.route === "/workspace/realtime/new" &&
                      approvals.activeTaskCount > 0
                        ? "thinking"
                        : running
                          ? "active"
                          : "default"
                    }
                  />
                </DockItem>
              );
            })}
          {appLauncher.dockApplianceApps.length > 0 && (
            <>
              <span className="mac-dock-separator" />
              {appLauncher.dockApplianceApps.map((app) => (
                <DockItem
                  key={app.id}
                  onClick={() => appLauncher.openApplianceApp(app)}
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
          {appLauncher.dockNativeApps.length > 0 && (
            <>
              <span className="mac-dock-separator" />
              {appLauncher.dockNativeApps.slice(0, 8).map((app) => (
                <DockItem
                  key={`native:${app.id}`}
                  onClick={() => appLauncher.openNativeApp(app)}
                  onContextMenu={(event) => {
                    const nativeWindow = appLauncher.nativeWindows.find(
                      (item) => nativeWindowMatchesApp(item, app),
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
                  running={appLauncher.nativeWindows.some((item) =>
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
          {(approvals.activeTaskCount > 0 || taskSpaceOpen) && (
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
                <ApprovalCountBadge count={waitingApprovalBadgeCount} />
              </div>
            </DockItem>
          )}
          {(approvals.decidableApprovalCount > 0 || decisionInboxOpen) && (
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
                <ApprovalCountBadge count={approvals.decidableApprovalCount} />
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
            onClick={appLauncher.openSystemSettings}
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
            tasks={tasks}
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
    </>
  );
}
