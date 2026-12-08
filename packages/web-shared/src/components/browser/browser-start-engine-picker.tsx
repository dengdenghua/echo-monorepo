import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Sparkles } from "lucide-react";

export type StartSearchMode = "ai" | "search";

export const START_SEARCH_MODE_KEY = "echo.browser.start.search-mode.v1";

/** Search engine descriptor accepted by the start page switcher. */
export interface StartEngineOption {
  name: string;
  icon?: string;
  logoUrl?: string;
  accent?: string;
}

export function StartEngineGlyph({ engine }: { engine: StartEngineOption }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImg = Boolean(engine.logoUrl) && failedUrl !== engine.logoUrl;

  return (
    <span className="browser-start-engine-glyph" aria-hidden="true">
      {showImg ? (
        <img
          src={engine.logoUrl}
          alt=""
          onError={() => setFailedUrl(engine.logoUrl ?? null)}
        />
      ) : (
        <span>{engine.icon ?? engine.name.charAt(0).toUpperCase()}</span>
      )}
    </span>
  );
}

/** Inline selector for switching between AI chat and configured web search engines. */
export function StartEnginePicker({
  hasAi,
  activeMode,
  engines,
  selectedEngine,
  open,
  onOpenChange,
  onSelectAi,
  onSelectEngine,
}: {
  hasAi: boolean;
  activeMode: StartSearchMode;
  engines: StartEngineOption[];
  selectedEngine: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectAi: () => void;
  onSelectEngine: (index: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const currentEngine = engines[selectedEngine] ?? engines[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        onOpenChange(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={containerRef} className="browser-start-engine">
      <button
        type="button"
        className="browser-start-engine-trigger"
        aria-label="切换搜索方式"
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          activeMode === "ai"
            ? "切换搜索引擎（当前：问 AI）"
            : `切换搜索引擎（当前：${currentEngine?.name ?? "搜索引擎"}）`
        }
        onClick={() => onOpenChange(!open)}
      >
        {activeMode === "ai" || !currentEngine ? (
          <>
            <Sparkles size={15} strokeWidth={1.8} aria-hidden="true" />
            <span>AI</span>
          </>
        ) : (
          <>
            <StartEngineGlyph engine={currentEngine} />
            <span className="truncate">{currentEngine.name}</span>
          </>
        )}
        <ChevronDown
          size={13}
          strokeWidth={2}
          className="browser-start-engine-caret"
          data-open={open ? "true" : undefined}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="选择搜索方式"
          className="browser-start-engine-menu"
        >
          {hasAi ? (
            <>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={activeMode === "ai"}
                className="browser-start-engine-item"
                data-selected={activeMode === "ai" ? "true" : undefined}
                onClick={onSelectAi}
              >
                <Sparkles size={15} strokeWidth={1.8} aria-hidden="true" />
                <span className="browser-start-engine-item-label">问 AI</span>
                <span className="browser-start-engine-item-hint">对话</span>
                {activeMode === "ai" ? (
                  <Check size={14} strokeWidth={2} aria-hidden="true" />
                ) : null}
              </button>
              {engines.length > 0 ? (
                <div className="browser-start-engine-sep" role="separator" />
              ) : null}
            </>
          ) : null}
          {engines.map((engine, index) => {
            const selected =
              activeMode === "search" && index === selectedEngine;
            return (
              <button
                key={engine.name}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className="browser-start-engine-item"
                data-selected={selected ? "true" : undefined}
                onClick={() => onSelectEngine(index)}
              >
                <StartEngineGlyph engine={engine} />
                <span className="browser-start-engine-item-label">
                  {engine.name}
                </span>
                {selected ? (
                  <Check size={14} strokeWidth={2} aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
