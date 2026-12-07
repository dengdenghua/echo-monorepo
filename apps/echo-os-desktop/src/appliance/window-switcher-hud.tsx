import {
  AppWindowIcon,
  FolderIcon,
  GlobeIcon,
  LayersIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface WindowSwitcherItem {
  id: string;
  title: string;
  subtitle?: string;
  kind?: "workspace" | "browser" | "files" | "app";
  minimized?: boolean;
  active?: boolean;
}

export interface WindowSwitcherHudProps {
  open: boolean;
  items: readonly WindowSwitcherItem[];
  selectedIndex: number;
  onSelect: (windowId: string) => void;
  onCloseWindow?: (windowId: string) => void;
  onClose: () => void;
}

function SwitcherKindIcon({ kind }: { kind?: WindowSwitcherItem["kind"] }) {
  if (kind === "workspace") {
    return <SparklesIcon className="size-5 text-core" aria-hidden />;
  }
  if (kind === "browser") {
    return <GlobeIcon className="size-5 text-sky-500" aria-hidden />;
  }
  if (kind === "files") {
    return <FolderIcon className="size-5 text-amber-500" aria-hidden />;
  }
  return <AppWindowIcon className="size-5 text-foreground/80" aria-hidden />;
}

export function WindowSwitcherHud({
  open,
  items,
  selectedIndex,
  onSelect,
  onCloseWindow,
  onClose,
}: WindowSwitcherHudProps) {
  if (!open || items.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/20 px-4 backdrop-blur-[2px]"
      onPointerDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="窗口切换器"
        data-testid="window-switcher-hud"
        data-liquid-surface="thick"
        onPointerDown={(event) => event.stopPropagation()}
        className="w-full max-w-[min(92vw,720px)] rounded-[24px] border border-border/80 bg-card/88 p-4 text-card-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-2xl"
      >
        <div className="mb-3 flex items-center justify-between px-1">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground">
            <LayersIcon className="size-3.5 text-core" aria-hidden />
            <span>窗口快速切换（最近使用）</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {items.length} 个窗口
          </span>
        </div>

        <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
          {items.map((item, idx) => {
            const selected = idx === selectedIndex;
            return (
              <div
                key={item.id}
                className="group/switcher relative flex min-w-[144px] max-w-[184px] flex-1"
              >
                <button
                  type="button"
                  data-testid={`window-switcher-item-${item.id}`}
                  data-selected={selected ? "true" : "false"}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    "flex w-full flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-all",
                    selected
                      ? "border-primary/70 bg-primary/12 text-foreground ring-2 ring-primary/45 shadow-sm"
                      : "border-border/60 bg-background/45 text-muted-foreground hover:bg-background/75 hover:text-foreground",
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2 pr-4">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background/80 shadow-xs">
                      <SwitcherKindIcon kind={item.kind} />
                    </span>
                    {item.minimized ? (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        已最小化
                      </span>
                    ) : item.active ? (
                      <span className="rounded-full bg-core/15 px-1.5 py-0.5 text-[10px] font-semibold text-core">
                        当前
                      </span>
                    ) : null}
                  </div>
                  <div className="w-full min-w-0">
                    <p className="truncate text-[13px] font-semibold text-foreground">
                      {item.title}
                    </p>
                    {item.subtitle && (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {item.subtitle}
                      </p>
                    )}
                  </div>
                </button>
                {onCloseWindow && (
                  <button
                    type="button"
                    aria-label={`关闭 ${item.title}`}
                    data-testid={`window-switcher-close-${item.id}`}
                    title={`关闭 ${item.title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseWindow(item.id);
                    }}
                    className="absolute right-2 top-2 grid size-5 place-items-center rounded-full text-muted-foreground opacity-0 transition-all hover:bg-destructive/15 hover:text-destructive group-hover/switcher:opacity-100 focus-visible:opacity-100"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/50 px-1 pt-2.5 text-[11px] text-muted-foreground">
          <span>Alt+Tab 切换 · 松开 Alt 或按 Enter 聚焦</span>
          <span>Esc 取消</span>
        </div>
      </div>
    </div>
  );
}
