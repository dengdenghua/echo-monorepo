import { useEffect, useRef, useState } from "react";
import { RadioIcon, SparklesIcon, VideoIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEscapeToClose } from "./mac-shell-types";

export const DYNAMIC_PILL_ACTIVITY_EVENT = "echo:dynamic-pill-activity";

export type DynamicPillTone = "core" | "amber" | "emerald" | "rose";

export interface DynamicPillActivityPayload {
  label: string;
  tone?: DynamicPillTone;
  durationMs?: number;
}

export interface DynamicPillLiveTask {
  id: string;
  title: string;
  statusLabel: string;
  agentName?: string;
  tone?: DynamicPillTone;
  needsApproval?: boolean;
}

export function MacDynamicPill({
  activeTaskCount = 0,
  pendingApprovalCount = 0,
  focusMode = false,
  liveTasks = [],
  onOpenTaskSpace,
  onOpenDeviceLink,
  onOpenWorkbench,
  onOpenTask,
  onApproveTask,
}: {
  activeTaskCount?: number;
  pendingApprovalCount?: number;
  focusMode?: boolean;
  liveTasks?: DynamicPillLiveTask[];
  onOpenTaskSpace?: () => void;
  onOpenDeviceLink?: () => void;
  onOpenWorkbench?: () => void;
  onOpenTask?: (taskId: string) => void;
  onApproveTask?: (taskId: string, decision: "approve" | "reject") => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(popoverOpen, () => setPopoverOpen(false));

  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [popoverOpen]);
  const [transient, setTransient] = useState<{
    label: string;
    tone: DynamicPillTone;
  } | null>(null);
  const [kvmActive, setKvmActive] = useState<{
    running: boolean;
    peerName?: string;
  }>({ running: false });
  const [recordingDemo, setRecordingDemo] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let clearTimer: number | null = null;
    const onActivity = (event: Event) => {
      const detail = (event as CustomEvent<DynamicPillActivityPayload>).detail;
      if (!detail?.label) return;
      setTransient({ label: detail.label, tone: detail.tone || "emerald" });
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(
        () => setTransient(null),
        Math.max(800, Number(detail.durationMs || 2800)),
      );
    };
    window.addEventListener(DYNAMIC_PILL_ACTIVITY_EVENT, onActivity);
    return () => {
      window.removeEventListener(DYNAMIC_PILL_ACTIVITY_EVENT, onActivity);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const echo = (
      window as unknown as {
        echo?: {
          kvm?: {
            getState?: () => Promise<{
              serverRunning?: boolean;
              peer?: { host: string; name?: string } | null;
            }>;
          };
          echoBrowser?: {
            listRecordings?: () => Promise<{
              activeRecording?: { id: string } | null;
            }>;
          };
        };
      }
    ).echo;
    if (!echo?.kvm?.getState && !echo?.echoBrowser?.listRecordings) return;

    let cancelled = false;
    const poll = () => {
      if (echo.kvm?.getState) {
        void echo.kvm
          .getState()
          .then((res) => {
            if (!cancelled && res) {
              setKvmActive({
                running: Boolean(res.serverRunning || res.peer),
                peerName: res.peer?.name || res.peer?.host,
              });
            }
          })
          .catch(() => {});
      }
      if (echo.echoBrowser?.listRecordings) {
        void echo.echoBrowser
          .listRecordings()
          .then((res) => {
            if (!cancelled && res) {
              setRecordingDemo(Boolean(res.activeRecording));
            }
          })
          .catch(() => {});
      }
    };

    poll();
    if (import.meta.env.MODE === "test") return () => {
      cancelled = true;
    };
    const interval = window.setInterval(poll, 4500);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, []);

  let pill: {
    label: string;
    tone: DynamicPillTone;
    kind: "transient" | "recording" | "kvm" | "ai" | "approval" | "focus";
    onClick?: () => void;
  } | null = null;

  if (transient) {
    pill = {
      label: transient.label,
      tone: transient.tone,
      kind: "transient",
      onClick: onOpenTaskSpace ?? onOpenWorkbench,
    };
  } else if (recordingDemo) {
    pill = {
      label: "演示录制中",
      tone: "rose",
      kind: "recording",
      onClick: onOpenWorkbench,
    };
  } else if (kvmActive.running) {
    pill = {
      label: kvmActive.peerName
        ? `键鼠穿越 · ${kvmActive.peerName}`
        : "LAN KVM 接收中",
      tone: "emerald",
      kind: "kvm",
      onClick: onOpenDeviceLink,
    };
  } else if (activeTaskCount > 0) {
    pill = {
      label: `AI 运行中 · ${activeTaskCount} 项`,
      tone: "core",
      kind: "ai",
      onClick: onOpenTaskSpace ?? onOpenWorkbench,
    };
  } else if (pendingApprovalCount > 0) {
    pill = {
      label: `待审批 · ${pendingApprovalCount}`,
      tone: "amber",
      kind: "approval",
      onClick: onOpenTaskSpace,
    };
  } else if (focusMode) {
    pill = {
      label: "专注模式已开启",
      tone: "core",
      kind: "focus",
      onClick: onOpenWorkbench,
    };
  }

  if (!pill) return null;

  const hasMissionList =
    liveTasks.length > 0 &&
    (pill.kind === "ai" || pill.kind === "approval");

  const handleTriggerClick = () => {
    if (hasMissionList) {
      setPopoverOpen((prev) => !prev);
      return;
    }
    pill.onClick?.();
  };

  return (
    <div ref={rootRef} className="mac-dynamic-control relative flex items-center">
      <button
        type="button"
        data-testid="mac-dynamic-pill"
        data-tone={pill.tone}
        data-kind={pill.kind}
        aria-expanded={hasMissionList ? popoverOpen : undefined}
        onClick={handleTriggerClick}
        className={cn(
          "mac-dynamic-pill inline-flex h-[20px] items-center gap-1.5 rounded-full px-2.5 text-micro font-medium transition max-sm:hidden cursor-pointer",
        )}
        title={pill.label}
      >
        <span className="mac-dynamic-pill-dot" aria-hidden="true" />
        {pill.kind === "recording" ? (
          <VideoIcon className="size-3 shrink-0" aria-hidden />
        ) : pill.kind === "kvm" ? (
          <RadioIcon className="size-3 shrink-0" aria-hidden />
        ) : (
          <SparklesIcon className="size-3 shrink-0" aria-hidden />
        )}
        <span className="max-w-36 truncate">{pill.label}</span>
      </button>

      {hasMissionList && popoverOpen && (
        <div
          data-testid="dynamic-pill-popover"
          data-liquid-surface="thick"
          role="dialog"
          aria-label="多 Agent 实时任务队列"
          className="mac-menu-dropdown mac-dynamic-pill-popover w-72 left-1/2 -translate-x-1/2 p-2.5"
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-micro font-semibold text-foreground/90">
              AI 协同任务 · {liveTasks.length}
            </span>
            {onOpenTaskSpace && (
              <button
                type="button"
                onClick={() => {
                  setPopoverOpen(false);
                  onOpenTaskSpace();
                }}
                className="text-micro font-medium text-core hover:underline cursor-pointer"
              >
                任务空间 →
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {liveTasks.slice(0, 5).map((task) => (
              <div
                key={task.id}
                data-testid={`dynamic-pill-task-${task.id}`}
                className="rounded-xl border border-border/50 bg-foreground/[0.04] p-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-foreground">
                      {task.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-micro text-muted-foreground">
                      <span>{task.statusLabel}</span>
                      {task.agentName && <span>· {task.agentName}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid={`dynamic-pill-open-${task.id}`}
                    onClick={() => {
                      setPopoverOpen(false);
                      onOpenTask?.(task.id);
                    }}
                    className="shrink-0 rounded-md border border-border/60 bg-background/60 px-1.5 py-0.5 text-micro font-medium text-foreground hover:bg-background cursor-pointer"
                  >
                    查看
                  </button>
                </div>
                {task.needsApproval && onApproveTask && (
                  <div className="mt-1.5 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      data-testid={`dynamic-pill-reject-${task.id}`}
                      onClick={() => {
                        setPopoverOpen(false);
                        onApproveTask(task.id, "reject");
                      }}
                      className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-micro font-medium text-rose-500 hover:bg-rose-500/20 cursor-pointer"
                    >
                      拒绝
                    </button>
                    <button
                      type="button"
                      data-testid={`dynamic-pill-approve-${task.id}`}
                      onClick={() => {
                        setPopoverOpen(false);
                        onApproveTask(task.id, "approve");
                      }}
                      className="rounded-md bg-core px-2 py-0.5 text-micro font-semibold text-white hover:opacity-90 cursor-pointer"
                    >
                      批准
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
