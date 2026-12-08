import { lazy, Suspense } from "react";
import { PaperclipIcon } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { PipTask } from "./agent-pip-monitor";
import type { RecordContextNodeInput } from "./context-graph";
import type { LinkedDevice } from "./device-link";
import { buildRegionEphemeralTask } from "./intent-desktop-ephemeral";
import type { DesktopTheme } from "./intent/intent-surface-helpers";
import type { ScreenRegionCapture } from "./intent/screen-region-pointer";
import type { EchoTaskProjection } from "./task-space";

const AgentPipMonitor = lazy(() =>
  import("./agent-pip-monitor").then((m) => ({ default: m.AgentPipMonitor })),
);

const ScreenRegionPointerOverlay = lazy(() =>
  import("./intent/screen-region-pointer").then((m) => ({
    default: m.ScreenRegionPointerOverlay,
  })),
);

interface IntentPipOverlayProps {
  pipTask: PipTask | null;
  visible: boolean;
  watchedTask: EchoTaskProjection | null;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
  onClose: (taskId: string) => void;
  onOpenTask: (task: EchoTaskProjection) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
}

export function IntentPipOverlay({
  pipTask,
  visible,
  watchedTask,
  onOpenPhoneMirror,
  onClose,
  onOpenTask,
  onOpenTaskSpace,
}: IntentPipOverlayProps) {
  if (!pipTask) return null;
  return (
    <Suspense fallback={null}>
      <AgentPipMonitor
        demo={false}
        initialCollapsed
        visible={visible}
        task={pipTask}
        onOpenPhoneMirror={onOpenPhoneMirror}
        onClose={() => onClose(pipTask.id)}
        onExpandToWindow={() => {
          if (watchedTask) onOpenTask(watchedTask);
        }}
        onReviewApproval={
          onOpenTaskSpace ? () => onOpenTaskSpace(pipTask.id) : undefined
        }
      />
    </Suspense>
  );
}

interface IntentDesktopOverlaysProps {
  theme: DesktopTheme;
  isDragOver: boolean;
  regionPointerOpen: boolean;
  onCloseRegionPointer: () => void;
  onRecordContextNode?: (input: RecordContextNodeInput) => void;
  onStageRegionToSuperHub?: (capture: ScreenRegionCapture) => void;
  onOpenLocalEphemeral?: (task: EchoTaskProjection) => void;
  onDispatchPrompt: (prompt: string) => void;
}

export function IntentDesktopOverlays({
  theme,
  isDragOver,
  regionPointerOpen,
  onCloseRegionPointer,
  onRecordContextNode,
  onStageRegionToSuperHub,
  onOpenLocalEphemeral,
  onDispatchPrompt,
}: IntentDesktopOverlaysProps) {
  const recordRegionNode = (cap: ScreenRegionCapture, summary: string) => {
    onRecordContextNode?.({
      kind: "region_capture",
      label: cap.appHint,
      source: "screen-region-pointer",
      summary,
      appHint: cap.appHint,
      region: cap.rect,
    });
  };

  return (
    <>
      {isDragOver && (
        <div
          data-testid="desktop-spatial-drop-overlay"
          className={cn(
            "pointer-events-none absolute inset-4 z-50 flex flex-col items-center justify-center gap-3 rounded-[28px] border-2 border-dashed backdrop-blur-md transition-all duration-200",
            theme === "theme-white"
              ? "border-core/60 bg-white/55 text-foreground shadow-[inset_0_0_40px_rgba(37,99,235,0.12)]"
              : "border-cyan-300/65 bg-[#061826]/68 text-white shadow-[inset_0_0_54px_rgba(34,211,238,0.18)]",
          )}
        >
          <div className="flex size-14 items-center justify-center rounded-2xl bg-core/20 text-core shadow-lg ring-1 ring-core/40">
            <PaperclipIcon className="size-6" aria-hidden />
          </div>
          <p className="text-base font-semibold tracking-tight">
            松手投喂文件或图片给 Echo
          </p>
          <p className="text-xs opacity-80">
            桌面任意角落皆可接住文件 · 自动识别意图动作
          </p>
        </div>
      )}

      {regionPointerOpen && (
        <Suspense fallback={null}>
          <ScreenRegionPointerOverlay
            open={regionPointerOpen}
            onClose={onCloseRegionPointer}
            onDispatchWithRegion={(cap, userPrompt) => {
              recordRegionNode(cap, cap.textSnippet || userPrompt);
              const snippetPart = cap.textSnippet
                ? `（区域内容：${cap.textSnippet.slice(0, 180)}）`
                : "";
              onDispatchPrompt(
                `针对屏幕圈选区域「${cap.appHint}」${snippetPart}：${userPrompt}`,
              );
            }}
            onStageToSuperHub={(cap) => {
              recordRegionNode(cap, cap.textSnippet || cap.appHint);
              onStageRegionToSuperHub?.(cap);
              toast.success(`已将「${cap.appHint}」圈选内容放入中转站`);
            }}
            onOpenEphemeralPreview={(cap) => {
              recordRegionNode(cap, cap.textSnippet || cap.appHint);
              if (!onOpenLocalEphemeral) {
                onDispatchPrompt(
                  `请提取并结构化解析「${cap.appHint}」的内容：${cap.textSnippet}`,
                );
                return;
              }
              onOpenLocalEphemeral(buildRegionEphemeralTask(cap));
            }}
          />
        </Suspense>
      )}
    </>
  );
}
