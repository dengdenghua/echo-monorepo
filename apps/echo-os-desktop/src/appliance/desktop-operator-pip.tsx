"use client";

import {
  CirclePauseIcon,
  CirclePlayIcon,
  GlobeIcon,
  GripHorizontalIcon,
  HandIcon,
  LaptopIcon,
  Loader2Icon,
  MonitorIcon,
  RefreshCwIcon,
  ShieldOffIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { toast } from "sonner";

import { authHeader } from "@/appliance/auth";
import {
  formatAutomationBindingLabel,
  type DesktopAutomationBinding,
} from "@/appliance/desktop-automation-target-picker";
import {
  captureBrowserRelayPreview,
  getRelayStatus,
  type RelayStatus,
} from "@/core/browser/api";
import {
  captureComputerScreen,
  captureComputerWindowPreview,
  releaseComputerLease,
  getComputerStatus,
  type ComputerStatus,
} from "@/core/computer/api";
import {
  getControlSessionReplay,
  setControlSessionState,
  type ControlSessionReplay,
} from "@/core/control-session";
import { cn } from "@/lib/utils";

type WorkComputerStatusPayload = {
  running: boolean;
  controller: "human" | "agent" | "paused";
  generation: string;
  threads?: string[];
  activity?: Array<{ id: string; kind: string; label: string; threadId?: string }>;
};

export interface DesktopOperatorPipProps {
  open: boolean;
  onClose: () => void;
  binding: DesktopAutomationBinding;
  activeThreadId?: string | null;
  activeTaskTitle?: string | null;
  onOpenComputerConsole: () => void;
  onOpenBrowser: () => void;
  onReleaseBinding?: () => void;
}

export function DesktopOperatorPip({
  open,
  onClose,
  binding,
  activeThreadId,
  activeTaskTitle,
  onOpenComputerConsole,
  onOpenBrowser,
  onReleaseBinding,
}: DesktopOperatorPipProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [computerStatus, setComputerStatus] = useState<ComputerStatus | null>(
    null,
  );
  const [relayStatus, setRelayStatus] = useState<RelayStatus | null>(null);
  const [replay, setReplay] = useState<ControlSessionReplay | null>(null);
  const [workState, setWorkState] = useState<WorkComputerStatusPayload | null>(
    null,
  );
  const [workUnavailable, setWorkUnavailable] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const sessionId = `thread:${activeThreadId?.trim() || "new"}`;

  const revokeBlobUrl = useCallback(() => {
    if (blobUrlRef.current && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      revokeBlobUrl();
      setPreviewUrl(null);
      setPreviewError(null);
      setWorkUnavailable(false);
    }
    return () => {
      revokeBlobUrl();
    };
  }, [open, revokeBlobUrl]);

  const refresh = useCallback(async () => {
    if (!open) return;
    setRefreshing(true);
    try {
      if (binding?.kind === "work-computer") {
        const res = await fetch("/api/work-computer/status", {
          headers: authHeader(),
        });
        if (res.status === 404 || res.status === 501 || res.status === 503) {
          setWorkUnavailable(true);
          setWorkState(null);
          setPreviewError("当前环境未启用独立 Linux 工作电脑服务");
          return;
        }
        if (!res.ok) {
          throw new Error(`工作电脑状态获取失败 (${res.status})`);
        }
        let nextState = (await res.json()) as WorkComputerStatusPayload;
        if (!nextState.running) {
          const startRes = await fetch("/api/work-computer/start", {
            method: "POST",
            headers: {
              ...authHeader(),
              "Content-Type": "application/json",
            },
            body: "{}",
          });
          if (startRes.ok) {
            nextState = (await startRes.json()) as WorkComputerStatusPayload;
          }
        }
        setWorkUnavailable(false);
        setWorkState(nextState);
        if (nextState.running) {
          const frameRes = await fetch("/api/work-computer/frame", {
            headers: authHeader(),
          });
          if (frameRes.ok) {
            const blob = await frameRes.blob();
            if (typeof URL.createObjectURL === "function") {
              const nextBlobUrl = URL.createObjectURL(blob);
              revokeBlobUrl();
              blobUrlRef.current = nextBlobUrl;
              setPreviewUrl(nextBlobUrl);
              setPreviewError(null);
            }
          } else {
            setPreviewError("工作电脑画面暂时不可用");
          }
        }
        return;
      }

      if (binding?.kind === "target") {
        const target = binding.target;
        const [replayResult, statusResult, relayResult] =
          await Promise.allSettled([
            getControlSessionReplay(sessionId),
            getComputerStatus(),
            target.kind === "browser_tab"
              ? getRelayStatus()
              : Promise.resolve(null),
          ]);
        if (replayResult.status === "fulfilled") setReplay(replayResult.value);
        if (statusResult.status === "fulfilled") {
          setComputerStatus(statusResult.value);
        }
        if (relayResult.status === "fulfilled" && relayResult.value) {
          setRelayStatus(relayResult.value);
        }

        try {
          if (target.kind === "browser_tab") {
            const relayOnline =
              relayResult.status === "fulfilled" &&
              Boolean(relayResult.value?.connected);
            if (!relayOnline) {
              setPreviewError("Chrome 中继未连接，请先开启浏览器扩展");
              return;
            }
            const frame = await captureBrowserRelayPreview(target);
            setPreviewUrl(frame.dataUrl);
            setPreviewError(null);
            return;
          }

          const nativeCapture = window.echo?.desktop?.captureAutomationPreview;
          if (nativeCapture && !target.id.startsWith("win32:")) {
            const nativeRes = await nativeCapture({
              kind: target.kind,
              id: target.id,
              title: target.title,
              appId: target.app_id,
              appName: target.app_name,
              width: 960,
              height: 540,
            });
            if (nativeRes.ok && nativeRes.dataUrl) {
              setPreviewUrl(nativeRes.dataUrl);
              setPreviewError(null);
              return;
            }
          }

          const winPreview = await captureComputerWindowPreview(target);
          if (winPreview.ok && winPreview.data_url) {
            setPreviewUrl(winPreview.data_url);
            setPreviewError(null);
          } else {
            setPreviewError(winPreview.error || "暂未获取到窗口实时预览");
          }
        } catch (err) {
          setPreviewError(
            err instanceof Error ? err.message : "实时画面采集失败",
          );
        }
        return;
      }

      // Unbound general monitor mode
      const [statusResult, relayResult, screenResult] = await Promise.allSettled([
        getComputerStatus(),
        getRelayStatus(),
        captureComputerScreen(),
      ]);
      if (statusResult.status === "fulfilled") {
        setComputerStatus(statusResult.value);
      }
      if (relayResult.status === "fulfilled") {
        setRelayStatus(relayResult.value);
      }
      if (
        screenResult.status === "fulfilled" &&
        screenResult.value.ok &&
        screenResult.value.data_url
      ) {
        setPreviewUrl(screenResult.value.data_url);
        setPreviewError(null);
      } else {
        setPreviewError("点击“电脑控制台”或绑定目标窗口以开启实况追踪");
      }
    } catch (error) {
      setPreviewError(
        error instanceof Error ? error.message : "实况状态刷新失败",
      );
    } finally {
      setRefreshing(false);
    }
  }, [binding, open, revokeBlobUrl, sessionId]);

  useEffect(() => {
    if (!open || workUnavailable) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2200);
    return () => window.clearInterval(timer);
  }, [open, refresh, workUnavailable]);

  const handleControlSessionAction = async (
    action: "pause" | "resume" | "takeover",
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await setControlSessionState(
        sessionId,
        action,
        action === "takeover" ? "user takeover" : `user ${action}`,
      );
      if (action === "takeover" && computerStatus?.lease?.held) {
        await releaseComputerLease({
          owner_id: computerStatus.lease.owner_id || "agent",
          owner_label: computerStatus.lease.owner_label || "Echo Agent",
        }).catch(() => {});
      }
      await refresh();
      toast.success(
        action === "takeover"
          ? "已立即接管操作权限"
          : action === "pause"
            ? "已暂停自动化操作"
            : "已恢复自动化执行",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操控状态切换失败");
    } finally {
      setActionBusy(false);
    }
  };

  const handleWorkComputerControl = async (
    nextController: "human" | "agent",
  ) => {
    if (!workState || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await fetch("/api/work-computer/control", {
        method: "POST",
        headers: {
          ...authHeader(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          controller: nextController,
          generation: workState.generation,
        }),
      });
      if (!res.ok) {
        throw new Error(`切换控制权失败 (${res.status})`);
      }
      const next = (await res.json()) as WorkComputerStatusPayload;
      setWorkState(next);
      toast.success(
        nextController === "human"
          ? "已接管 Echo 独立电脑键鼠，Agent 已挂起"
          : "已交还控制权给 Echo 独立电脑",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "切换控制权失败");
    } finally {
      setActionBusy(false);
    }
  };

  const handleEmergencyReleaseLease = async () => {
    const lease = computerStatus?.lease;
    if (!lease?.held || actionBusy) return;
    setActionBusy(true);
    try {
      await releaseComputerLease({
        owner_id: lease.owner_id || "agent",
        owner_label: lease.owner_label || "Echo Agent",
      });
      await refresh();
      toast.success("已释放桌面操控独占租约");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "释放租约失败");
    } finally {
      setActionBusy(false);
    }
  };

  const handlePointerDownDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    dragStartRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      baseX: dragOffset.x,
      baseY: dragOffset.y,
    };
    const handleMove = (moveEvent: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      setDragOffset({
        x: start.baseX + (moveEvent.clientX - start.pointerX),
        y: start.baseY + (moveEvent.clientY - start.pointerY),
      });
    };
    const handleUp = () => {
      dragStartRef.current = null;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  if (!open) return null;

  const targetLabel = formatAutomationBindingLabel(binding);
  const paused =
    replay?.session.paused || replay?.session.status === "paused";
  const timelineItems = (replay?.timeline?.items ?? []).slice(-3).reverse();
  const leaseHeld = Boolean(computerStatus?.lease?.held);

  return (
    <aside
      data-testid="desktop-operator-pip"
      data-desktop-interactive
      role="region"
      aria-label="桌面自动化实况与人工接管浮窗"
      style={{
        transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
      }}
      className="fixed right-5 top-11 z-[110] w-[360px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-white/25 bg-card/90 text-foreground shadow-2xl backdrop-blur-2xl"
    >
      {/* 拖拽顶栏 */}
      <div
        data-testid="desktop-operator-pip-drag"
        onPointerDown={handlePointerDownDrag}
        className="flex cursor-grab items-center justify-between gap-2 border-b border-border/60 px-3 py-2 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GripHorizontalIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          {binding?.kind === "work-computer" ? (
            <LaptopIcon className="size-3.5 shrink-0 text-core" aria-hidden />
          ) : binding?.kind === "target" &&
            binding.target.kind === "browser_tab" ? (
            <GlobeIcon className="size-3.5 shrink-0 text-core" aria-hidden />
          ) : (
            <MonitorIcon className="size-3.5 shrink-0 text-core" aria-hidden />
          )}
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold">
              {targetLabel ? `实况 · ${targetLabel}` : "实况操作监控"}
            </div>
            {activeTaskTitle && (
              <div className="truncate text-[10px] text-muted-foreground">
                {activeTaskTitle}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label="刷新实况画面"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            <RefreshCwIcon
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起实况浮窗"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 实况画面区 */}
      <div className="relative aspect-video w-full overflow-hidden bg-neutral-950/90">
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={targetLabel ? `${targetLabel} 实况画面` : "桌面实况画面"}
            className="size-full object-contain"
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-slate-300">
            {refreshing ? (
              <Loader2Icon className="size-5 animate-spin text-core" />
            ) : (
              <MonitorIcon className="size-5 text-slate-400" />
            )}
            <span className="leading-5">
              {previewError || "等待采集目标画面…"}
            </span>
          </div>
        )}

        {/* 角落真实状态徽章 */}
        <div className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
          <span
            className={cn(
              "size-1.5 rounded-full",
              workState?.controller === "human" || paused
                ? "bg-amber-400"
                : leaseHeld ||
                    replay?.session.status === "running" ||
                    workState?.running
                  ? "animate-pulse bg-emerald-400"
                  : "bg-slate-400",
            )}
          />
          {binding?.kind === "work-computer"
            ? workState?.controller === "human"
              ? "你已接管"
              : workState?.controller === "paused"
                ? "已暂停"
                : workState?.running
                  ? "Echo 操作中"
                  : "独立电脑待命"
            : paused
              ? "已人工暂停"
              : leaseHeld
                ? `执行中 · ${computerStatus?.lease?.owner_label || "Agent"}`
                : binding?.kind === "target" &&
                    binding.target.kind === "browser_tab"
                  ? relayStatus?.connected
                    ? "Chrome 中继在线"
                    : "Chrome 中继未连接"
                  : computerStatus?.uia_available
                    ? "UIA / 桌面控制就绪"
                    : "实况待命"}
        </div>
      </div>

      {/* 最新操作轨迹 */}
      {timelineItems.length > 0 && (
        <div className="space-y-1 border-t border-border/60 bg-background/40 px-3 py-2">
          {timelineItems.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 text-[11px]"
            >
              <span className="truncate font-medium text-foreground/90">
                {item.summary}
              </span>
              <span className="shrink-0 text-muted-foreground">
                {item.status || item.phase}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* 底部控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 px-3 py-2 text-xs">
        {binding?.kind === "work-computer" ? (
          <div className="flex items-center gap-1.5">
            {workState && (
              <button
                type="button"
                data-testid="work-computer-takeover-btn"
                disabled={actionBusy}
                onClick={() =>
                  void handleWorkComputerControl(
                    workState.controller === "human" ? "agent" : "human",
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <HandIcon className="size-3.5" />
                {workState.controller === "human" ? "交还给 Echo" : "接管键鼠"}
              </button>
            )}
          </div>
        ) : binding?.kind === "target" ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="operator-pip-pause-btn"
              disabled={actionBusy}
              onClick={() =>
                void handleControlSessionAction(paused ? "resume" : "pause")
              }
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-medium hover:bg-black/[0.05] disabled:opacity-50 dark:hover:bg-white/[0.08]"
            >
              {paused ? (
                <CirclePlayIcon className="size-3.5 text-emerald-500" />
              ) : (
                <CirclePauseIcon className="size-3.5 text-amber-500" />
              )}
              {paused ? "继续" : "暂停"}
            </button>
            <button
              type="button"
              data-testid="operator-pip-takeover-btn"
              disabled={actionBusy}
              onClick={() => void handleControlSessionAction("takeover")}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <HandIcon className="size-3.5" />
              我来接管
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            {leaseHeld && (
              <button
                type="button"
                data-testid="operator-pip-release-lease-btn"
                disabled={actionBusy}
                onClick={() => void handleEmergencyReleaseLease()}
                className="inline-flex items-center gap-1 rounded-lg border border-breach/40 bg-breach/10 px-2.5 py-1 text-xs font-medium text-breach hover:bg-breach/15 disabled:opacity-50"
              >
                <ShieldOffIcon className="size-3.5" />
                释放桌面租约
              </button>
            )}
            <button
              type="button"
              onClick={onOpenBrowser}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              AI 浏览器
            </button>
          </div>
        )}

        <div className="flex items-center gap-1">
          {binding && onReleaseBinding && (
            <button
              type="button"
              onClick={onReleaseBinding}
              className="rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
            >
              解绑
            </button>
          )}
          <button
            type="button"
            onClick={onOpenComputerConsole}
            className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            控制台
          </button>
        </div>
      </div>
    </aside>
  );
}
