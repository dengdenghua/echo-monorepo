import { clearCompanionFiles } from "./companion-file-queue";
import type { CompanionPortalRemote } from "./companion-portal";
import {
  PORTAL_KEYFRAMES_CSS,
  moodIndicatorColor,
  type CompanionProjection,
} from "./companion-pet-model";

export function CompanionWakeButton({
  brand,
  onWake,
}: {
  brand: string;
  onWake: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="web-companion-wake"
      onClick={onWake}
      className="fixed bottom-4 right-4 z-[90] flex items-center gap-1.5 rounded-full border border-white/60 bg-white/85 px-3 py-1.5 text-xs font-medium text-[#273942] shadow-lg backdrop-blur-md transition hover:scale-105 dark:border-white/15 dark:bg-slate-900/85 dark:text-slate-100"
      title={`唤醒 ${brand} 小怪兽`}
    >
      <img src="./companion-assets/droplet.png" alt="" className="h-4 w-4 object-contain" />
      <span className="max-md:sr-only">唤醒小怪兽</span>
    </button>
  );
}

export function CompanionPortalOrb({
  portalRemote,
  orbPos,
  onRecall,
}: {
  portalRemote: CompanionPortalRemote;
  orbPos: { x: number; y: number };
  onRecall: () => void;
}) {
  return (
    <>
      <style>{PORTAL_KEYFRAMES_CSS}</style>
      <button
        type="button"
        data-testid="web-companion-portal-orb"
        data-portal-target={portalRemote.targetId}
        style={{ left: `${orbPos.x + 12}px`, top: `${orbPos.y + 84}px` }}
        onClick={onRecall}
        title={`小怪兽已穿入「${portalRemote.label}」，点击穿门召回`}
        aria-label={`召回小怪兽，当前在${portalRemote.label}中`}
        className="echo-companion-portal-orb fixed z-[90] flex items-center gap-2 rounded-full border border-cyan-200/80 bg-[#0d2636]/78 px-3 py-1.5 text-xs font-medium text-cyan-50 backdrop-blur-md transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
      >
        <span className="relative flex h-4 w-4 items-center justify-center">
          <span className="echo-companion-portal-ring absolute inset-0 rounded-full opacity-90" />
          <span className="relative h-2 w-2 rounded-full bg-amber-100 shadow-[0_0_6px_#fde68a]" />
        </span>
        <span>召回小怪兽</span>
      </button>
    </>
  );
}

export function CompanionHandoffCard({
  fileCount,
  onOpenDesktop,
}: {
  fileCount: number;
  onOpenDesktop: () => void;
}) {
  return (
    <div
      data-testid="web-companion-handoff-card"
      className="mb-1.5 flex items-center gap-1.5 rounded-full border border-cyan-300/80 bg-[#0d2636]/92 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-lg backdrop-blur-md"
    >
      <span>{`已暂存 ${fileCount} 个文件`}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpenDesktop();
        }}
        className="rounded-full bg-cyan-400/25 px-2 py-0.5 text-[10px] font-semibold text-cyan-100 transition hover:bg-cyan-400/40"
      >
        带回意图桌面
      </button>
      <button
        type="button"
        aria-label="清空暂存文件"
        onClick={(e) => {
          e.stopPropagation();
          clearCompanionFiles();
        }}
        className="rounded-full px-1 text-[11px] text-cyan-200/80 hover:bg-white/10 hover:text-white"
      >
        ×
      </button>
    </div>
  );
}

export function CompanionStatusBubble({
  hoverTargetLabel,
  fileDropHover,
  projection,
  menuOpen,
  voiceListening = false,
  onOpenAttention,
  onToggleMenu,
}: {
  hoverTargetLabel: string;
  fileDropHover: boolean;
  projection: CompanionProjection;
  menuOpen: boolean;
  voiceListening?: boolean;
  onOpenAttention?: () => void;
  onToggleMenu: () => void;
}) {
  if (hoverTargetLabel) {
    return (
      <div
        data-testid="web-companion-portal-hint"
        className="pointer-events-none mb-1 flex items-center gap-1 rounded-full border border-cyan-200/85 bg-[#0e3044]/90 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-lg backdrop-blur-md"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_6px_#67e8f9]" />
        <span>{`松手穿入${hoverTargetLabel}`}</span>
      </div>
    );
  }
  if (fileDropHover) {
    return (
      <div
        data-testid="web-companion-file-drop-hint"
        className="pointer-events-none mb-1 flex items-center gap-1 rounded-full border border-cyan-300/85 bg-[#0e3044]/92 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-[0_6px_18px_rgba(34,211,238,0.35)] backdrop-blur-md"
      >
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300 shadow-[0_0_6px_#67e8f9]" />
        <span>松手喂给回芽处理</span>
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-1 flex max-w-[190px] items-center gap-1.5 rounded-full border border-white/85 bg-[#f7fdfd]/95 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#273942] shadow-md backdrop-blur-md transition-all duration-150 ${
        projection.attention || menuOpen
          ? "pointer-events-auto translate-y-0 opacity-100"
          : "pointer-events-none translate-y-1 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100"
      }`}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: moodIndicatorColor(projection.mood) }}
      />
      <span data-testid="web-companion-status" className="truncate">
        {projection.label}
      </span>
      {voiceListening ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-500" />
          聆听中
        </span>
      ) : null}
      {projection.attention && onOpenAttention ? (
        <button
          type="button"
          data-testid="web-companion-bubble-action"
          onClick={(e) => {
            e.stopPropagation();
            onOpenAttention();
          }}
          className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-500/35"
        >
          处理
        </button>
      ) : null}
      {projection.activeCount > 1 ? (
        <span className="text-[10px] opacity-75">· {projection.activeCount}</span>
      ) : null}
      <button
        type="button"
        aria-label="打开玩伴菜单"
        onClick={(e) => {
          e.stopPropagation();
          onToggleMenu();
        }}
        className="ml-0.5 rounded px-1 text-[11px] text-[#456775] hover:bg-black/5"
      >
        ⋮
      </button>
    </div>
  );
}

export function CompanionOrganBar({
  attention,
  menuOpen,
  pathname,
  voiceListening = false,
  onToggleVoice,
  onQuickCapture,
  onNavigateDesktop,
}: {
  attention: boolean;
  menuOpen: boolean;
  pathname: string;
  voiceListening?: boolean;
  onToggleVoice?: () => void;
  onQuickCapture?: () => void;
  onNavigateDesktop: () => void;
}) {
  return (
    <div
      data-testid="web-companion-organ-bar"
      className={`mt-1 flex items-center gap-1 rounded-full border border-white/75 bg-[#f7fdfd]/92 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-[#2c4b59] shadow-sm backdrop-blur-md transition-opacity duration-150 ${
        attention || menuOpen || voiceListening
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
      }`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          window.dispatchEvent(
            new CustomEvent("echo:companion-quick-action", {
              detail: { action: "open-task-space" },
            }),
          );
        }}
        className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
      >
        任务
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          window.dispatchEvent(new Event("echo:open-edge-superhub"));
        }}
        className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
      >
        中转站
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!pathname.startsWith("/desktop")) {
            onNavigateDesktop();
            return;
          }
          window.dispatchEvent(
            new CustomEvent("echo:companion-quick-action", {
              detail: { action: "focus-intent" },
            }),
          );
        }}
        className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
      >
        意图
      </button>
      {onToggleVoice ? (
        <button
          type="button"
          data-testid="web-companion-voice-btn"
          aria-pressed={voiceListening}
          onClick={(e) => {
            e.stopPropagation();
            onToggleVoice();
          }}
          className={`rounded-full px-1.5 py-0.5 transition ${
            voiceListening
              ? "bg-rose-500/20 font-semibold text-rose-800"
              : "hover:bg-sky-500/15"
          }`}
        >
          {voiceListening ? "停止" : "语音"}
        </button>
      ) : null}
      {onQuickCapture ? (
        <button
          type="button"
          data-testid="web-companion-capture-btn"
          onClick={(e) => {
            e.stopPropagation();
            onQuickCapture();
          }}
          className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
        >
          截屏问
        </button>
      ) : null}
    </div>
  );
}
