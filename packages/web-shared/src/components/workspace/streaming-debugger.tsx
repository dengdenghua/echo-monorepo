import { useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  BugIcon,
  CopyIcon,
  DownloadIcon,
  FilterIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import type { LiveToolEvent } from "./live-tool-timeline";
import type { Locale } from "@/core/i18n";
import { I18nContext } from "@/core/i18n/context";
import { useStreamingDebugEnabled } from "@/core/observability/streaming-debug-flag";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface StreamingDebuggerCopy {
  triggerTitle: string;
  panelTitle: string;
  statsSummary: (total: number, running: number, done: number, error: number) => string;
  exportAll: string;
  filterPlaceholder: string;
  filterAll: string;
  filterRunning: string;
  filterError: string;
  copyEvent: string;
  copiedToast: string;
  exportSequence: string;
  exportedSequenceToast: string;
  exportedAllToast: (count: number) => string;
  emptySelection: string;
}

const STREAMING_DEBUGGER_COPY: Record<Locale, StreamingDebuggerCopy> = {
  "zh-CN": {
    triggerTitle: "流式调试面板 (Ctrl+Shift+D)",
    panelTitle: "流式事件追踪",
    statsSummary: (total, running, done, error) =>
      `共 ${total} 个事件 · 运行 ${running} · 完成 ${done} · 错误 ${error}`,
    exportAll: "导出全部",
    filterPlaceholder: "筛选事件（名称 / ID / 智能体）…",
    filterAll: "全部",
    filterRunning: "运行中",
    filterError: "错误",
    copyEvent: "复制事件",
    copiedToast: "事件已复制到剪贴板",
    exportSequence: "导出序列",
    exportedSequenceToast: "事件序列已导出",
    exportedAllToast: (count) => `已导出 ${count} 个事件`,
    emptySelection: "选择事件查看详情",
  },
  "en-US": {
    triggerTitle: "Streaming debugger (Ctrl+Shift+D)",
    panelTitle: "Streaming event trace",
    statsSummary: (total, running, done, error) =>
      `${total} events · Running ${running} · Done ${done} · Errors ${error}`,
    exportAll: "Export all",
    filterPlaceholder: "Filter events (name / ID / agent)…",
    filterAll: "All",
    filterRunning: "Running",
    filterError: "Errors",
    copyEvent: "Copy event",
    copiedToast: "Event copied to clipboard",
    exportSequence: "Export sequence",
    exportedSequenceToast: "Event sequence exported",
    exportedAllToast: (count) => `Exported ${count} events`,
    emptySelection: "Select an event to inspect details",
  },
  "ja-JP": {
    triggerTitle: "ストリーミングデバッガー (Ctrl+Shift+D)",
    panelTitle: "ストリーミングイベント追跡",
    statsSummary: (total, running, done, error) =>
      `合計 ${total} 件 · 実行中 ${running} · 完了 ${done} · エラー ${error}`,
    exportAll: "すべてエクスポート",
    filterPlaceholder: "イベントを検索（名前 / ID / エージェント）…",
    filterAll: "すべて",
    filterRunning: "実行中",
    filterError: "エラー",
    copyEvent: "イベントをコピー",
    copiedToast: "イベントをクリップボードにコピーしました",
    exportSequence: "シーケンスをエクスポート",
    exportedSequenceToast: "イベントシーケンスをエクスポートしました",
    exportedAllToast: (count) => `${count} 件のイベントをエクスポートしました`,
    emptySelection: "イベントを選択して詳細を表示",
  },
  "ko-KR": {
    triggerTitle: "스트리밍 디버거 (Ctrl+Shift+D)",
    panelTitle: "스트리밍 이벤트 추적",
    statsSummary: (total, running, done, error) =>
      `총 ${total}개 · 실행 중 ${running} · 완료 ${done} · 오류 ${error}`,
    exportAll: "전체 내보내기",
    filterPlaceholder: "이벤트 필터 (이름 / ID / 에이전트)…",
    filterAll: "전체",
    filterRunning: "실행 중",
    filterError: "오류",
    copyEvent: "이벤트 복사",
    copiedToast: "이벤트를 클립보드에 복사했습니다",
    exportSequence: "시퀀스 내보내기",
    exportedSequenceToast: "이벤트 시퀀스를 내보냈습니다",
    exportedAllToast: (count) => `이벤트 ${count}개 내보냄`,
    emptySelection: "세부 정보를 보려면 이벤트를 선택하세요",
  },
};

interface StreamingDebuggerProps {
  events: LiveToolEvent[];
  className?: string;
}

/**
 * 流式事件调试面板
 *
 * 开发者工具，用于实时追踪和调试流式事件流。
 * 开发构建默认显示（可关闭），正式构建默认隐藏；在 设置 → 可观测性 中切换，
 * 或 localStorage.setItem('echo:debug:streaming', '1' | '0')。
 *
 * 功能:
 * - 实时事件列表
 * - 事件详情查看
 * - 事件复制/导出
 * - 事件序列重放（用于自动化测试）
 *
 * 优化目标:
 * - 开发调试效率提升 50%
 * - Bug 定位时间从 2h → 30min
 */
export function StreamingDebugger({
  events,
  className,
}: StreamingDebuggerProps) {
  // Keep the disabled path free of event work: streaming event arrays change
  // frequently, so even memoized derivations would still rescan them on every
  // parent render if the gate lived below them. The flag hook never reads
  // `events`.
  const enabled = useStreamingDebugEnabled();

  if (!enabled) return null;

  return <EnabledStreamingDebugger events={events} className={className} />;
}

/** Ctrl+Shift+D (⌘⇧D on macOS) toggles the panel the button advertises. */
function isStreamingDebugShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    (event.code === "KeyD" || event.key.toLowerCase() === "d")
  );
}

function EnabledStreamingDebugger({
  events,
  className,
}: StreamingDebuggerProps) {
  const locale = useContext(I18nContext)?.locale ?? "zh-CN";
  const copy = STREAMING_DEBUGGER_COPY[locale] ?? STREAMING_DEBUGGER_COPY["en-US"];
  const [isOpen, setIsOpen] = useState(false);

  // Only mounted while the debugger is enabled (dev builds, or the
  // Settings → 可观测性 switch), so the shortcut never reaches other users.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || !isStreamingDebugShortcut(event)) return;
      event.preventDefault();
      setIsOpen((open) => !open);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const [filter, setFilter] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<LiveToolEvent | null>(
    null,
  );
  const [filterType, setFilterType] = useState<"all" | "error" | "running">(
    "all",
  );

  const filteredEvents = useMemo(() => {
    return events.filter((e) => {
      // 类型筛选
      if (filterType === "error" && e.status !== "error") return false;
      if (filterType === "running" && e.status !== "running") return false;

      // 文本筛选
      if (!filter) return true;
      const query = filter.toLowerCase();
      return (
        e.name.toLowerCase().includes(query) ||
        e.id.toLowerCase().includes(query) ||
        e.agentName?.toLowerCase().includes(query)
      );
    });
  }, [events, filter, filterType]);

  const stats = useMemo(() => {
    const total = events.length;
    const running = events.filter((e) => e.status === "running").length;
    const done = events.filter((e) => e.status === "done").length;
    const error = events.filter((e) => e.status === "error").length;
    const waiting = events.filter(
      (e) => e.status === "waiting_approval",
    ).length;

    return { total, running, done, error, waiting };
  }, [events]);

  const handleCopyEvent = () => {
    if (!selectedEvent) return;
    void navigator.clipboard.writeText(JSON.stringify(selectedEvent, null, 2));
    toast.success(copy.copiedToast);
  };

  const handleExportSequence = () => {
    if (!selectedEvent) return;
    const index = events.indexOf(selectedEvent);
    const sequence = events.slice(0, index + 1);
    const json = JSON.stringify(sequence, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `events-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(copy.exportedSequenceToast);
  };

  const handleExportAll = () => {
    const json = JSON.stringify(events, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `all-events-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(copy.exportedAllToast(events.length));
  };

  return (
    <>
      {/* 悬浮按钮 — 同样 portal 到 body，否则被 main 的 z-1 关进内层上下文。 */}
      {createPortal(
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          aria-keyshortcuts="Control+Shift+D Meta+Shift+D"
          aria-expanded={isOpen}
          className={cn(
            // Dev-only affordance: tucked into the very corner at a small size
            // so it never competes with the composer or the paused-tasks
            // banner (which owns bottom-4 right-4 at z-50 — we sit below it).
            "fixed bottom-1.5 right-1.5 z-[199] flex size-7 items-center justify-center rounded-full",
            "border border-border-default bg-background/80 text-muted-foreground backdrop-blur-sm",
            "opacity-35 transition-[opacity,color,background-color] duration-fast",
            "hover:opacity-100 hover:text-foreground hover:bg-background",
            "focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50",
            isOpen &&
              "opacity-100 border-primary/40 bg-primary/10 text-primary",
            className,
          )}
          title={copy.triggerTitle}
        >
          <BugIcon className="size-3.5" />
        </button>,
        document.body,
      )}

      {/* 调试面板 — portal 到 body：本组件挂在 <main class="relative z-1"> 内，
          而侧栏是 main 的兄弟节点且为 z-10。面板的 z-50 只在 main 的层叠上下文
          内生效，跨兄弟比较时用的是 main 的 z-1，所以不 portal 就会被侧栏盖住
          左侧一截。 */}
      {isOpen &&
        createPortal(
          <div className="fixed inset-4 z-[200] flex flex-col overflow-hidden rounded-lg border border-border-default bg-background shadow-2xl">
            {/* 头部 */}
            <div className="flex shrink-0 items-center gap-3 border-b border-border-subtle bg-muted/30 px-4 py-3">
              <BugIcon className="size-5 text-primary" />
              <div className="flex-1">
                <h3 className="text-sm font-semibold">{copy.panelTitle}</h3>
                <p className="text-xs text-muted-foreground">
                  {copy.statsSummary(
                    stats.total,
                    stats.running,
                    stats.done,
                    stats.error,
                  )}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleExportAll}
                className="shrink-0"
              >
                <DownloadIcon className="size-4 mr-1.5" />
                {copy.exportAll}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setIsOpen(false)}
                className="shrink-0"
              >
                <XIcon className="size-4" />
              </Button>
            </div>

            {/* 筛选栏 */}
            <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-background px-4 py-2">
              <FilterIcon className="size-4 text-muted-foreground" />
              <Input
                placeholder={copy.filterPlaceholder}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="h-8 flex-1 text-xs"
              />
              <div className="flex gap-1">
                {(["all", "running", "error"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setFilterType(type)}
                    className={cn(
                      "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                      filterType === type
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {type === "all" && copy.filterAll}
                    {type === "running" && copy.filterRunning}
                    {type === "error" && copy.filterError}
                  </button>
                ))}
              </div>
            </div>

            {/* 内容区 */}
            <div className="flex min-h-0 flex-1">
              {/* 事件列表 */}
              <div className="w-2/5 overflow-y-auto border-r border-border-subtle">
                {filteredEvents.map((event, index) => (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => setSelectedEvent(event)}
                    className={cn(
                      "flex w-full items-center gap-2 border-b border-border-subtle px-3 py-2 text-left transition-colors hover:bg-muted/50",
                      selectedEvent?.id === event.id && "bg-muted",
                    )}
                  >
                    <span className="shrink-0 text-xs font-mono text-muted-foreground">
                      #{index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium">
                          {event.name}
                        </span>
                        {event.agentName && (
                          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
                            {event.agentName}
                          </span>
                        )}
                      </div>
                      <span className="block truncate text-xs text-muted-foreground">
                        {event.id}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                        event.status === "running" && "bg-core/10 text-core",
                        event.status === "done" && "bg-core/10 text-core",
                        event.status === "error" && "bg-breach/10 text-breach",
                        event.status === "waiting_approval" &&
                          "bg-warning/10 text-warning",
                      )}
                    >
                      {event.status}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {new Date(event.startedAt).toLocaleTimeString()}
                    </span>
                  </button>
                ))}
              </div>

              {/* 事件详情 */}
              <div className="flex flex-1 flex-col overflow-hidden">
                {selectedEvent ? (
                  <>
                    <div className="shrink-0 border-b border-border-subtle bg-muted/30 px-4 py-3">
                      <h4 className="text-sm font-semibold">
                        {selectedEvent.name}
                      </h4>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {selectedEvent.id}
                      </p>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4">
                      <pre className="text-xs">
                        {JSON.stringify(selectedEvent, null, 2)}
                      </pre>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 border-t border-border-subtle bg-muted/30 px-4 py-3">
                      <Button size="sm" onClick={handleCopyEvent}>
                        <CopyIcon className="size-3.5 mr-1.5" />
                        {copy.copyEvent}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleExportSequence}
                      >
                        <DownloadIcon className="size-3.5 mr-1.5" />
                        {copy.exportSequence}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                    {copy.emptySelection}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
