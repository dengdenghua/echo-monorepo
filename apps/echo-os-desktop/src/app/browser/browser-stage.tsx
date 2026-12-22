import type { BrowserTab } from "@/components/browser/browser-store";
import type { WebviewTabHandle } from "@/components/browser/webview-tab";
import { PanelLoading } from "@/components/ui/progress-line";
import { DEVICE_STAGE } from "@/core/browser/device-stage";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import {
  ArrowLeftRightIcon,
  ExternalLinkIcon,
  MonitorIcon,
  RefreshCwIcon,
  ServerIcon,
  SmartphoneIcon,
  TabletIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  type MutableRefObject,
  type RefObject,
} from "react";

const WebviewTab = lazy(() =>
  import("@/components/browser/webview-tab").then((module) => ({
    default: module.WebviewTab,
  })),
);

type SplitState = {
  leftId: string;
  rightId: string;
  ratio: number;
};

export function BrowserStage({
  stageRef,
  stageSize,
  tabs,
  activeId,
  activeTab,
  activeDevice,
  renderDevice,
  localPreview,
  previewPort,
  activeTabLoading,
  activeHandle,
  handlesRef,
  setActiveHandle,
  patchTab,
  closeTab,
  activateTab,
  split,
  setSplit,
  splitDragging,
  setSplitDragging,
  openPreviewExternally,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  stageSize: { width: number; height: number };
  tabs: BrowserTab[];
  activeId: string | null;
  activeTab: BrowserTab | null | undefined;
  activeDevice: BrowserTab["device"];
  renderDevice: BrowserTab["device"];
  localPreview: boolean;
  previewPort: string;
  activeTabLoading: boolean;
  activeHandle: WebviewTabHandle | null;
  handlesRef: MutableRefObject<Map<string, WebviewTabHandle | null>>;
  setActiveHandle: (
    value:
      | WebviewTabHandle
      | null
      | ((prev: WebviewTabHandle | null) => WebviewTabHandle | null),
  ) => void;
  patchTab: (id: string, patch: Partial<BrowserTab>) => void;
  closeTab: (id: string) => void;
  activateTab: (id: string) => void;
  split: SplitState | null;
  setSplit: (split: SplitState | null) => void;
  splitDragging: boolean;
  setSplitDragging: (dragging: boolean) => void;
  openPreviewExternally: () => void;
}) {
  const { t } = useI18n();
  useEffect(() => {
    void import("@/components/browser/webview-tab");
  }, []);
  const activeStage = DEVICE_STAGE[activeDevice];
  const activeScale =
    activeDevice === "desktop"
      ? 1
      : Math.min(
          1,
          Math.max(0.2, (stageSize.width - 40) / activeStage.width),
          Math.max(0.2, (stageSize.height - 40) / activeStage.height),
        );

  const paneStyle = (tabId: string): React.CSSProperties => {
    if (split && (tabId === split.leftId || tabId === split.rightId)) {
      const left = tabId === split.leftId;
      const share = left ? split.ratio : 1 - split.ratio;
      return {
        position: "absolute",
        top: 0,
        bottom: 0,
        [left ? "left" : "right"]: 0,
        width: `calc(${share * 100}% - 3px)`,
      };
    }
    return tabId === activeId
      ? { position: "absolute", inset: 0 }
      : { position: "absolute", width: 0, height: 0, overflow: "hidden" };
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      {localPreview && activeTab && !activeTab.taskPreview ? (
        <div
          data-testid="local-preview-toolbar"
          className="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-muted/35 px-3"
        >
          <span className="grid size-6 place-items-center rounded-md bg-core/10 text-core">
            <ServerIcon className="size-3.5" />
          </span>
          <span className="text-xs font-semibold">
            {t.browserPreviewPanel.localPreviewMode}
          </span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <span className="size-1.5 rounded-full bg-core" />
            {t.browserPreviewPanel.localPreviewRunning(previewPort)}
          </span>
          <span className="mx-1 h-4 w-px bg-border-subtle" />
          <div className="flex rounded-lg bg-background/80 p-0.5 shadow-[var(--shadow-xs)]">
            {(
              [
                ["desktop", MonitorIcon, t.livePreview.desktop],
                ["tablet", TabletIcon, DEVICE_STAGE.tablet.label],
                ["mobile", SmartphoneIcon, DEVICE_STAGE.mobile.label],
              ] as const
            ).map(([device, Icon, label]) => (
              <button
                key={device}
                type="button"
                onClick={() => patchTab(activeTab.id, { device })}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:text-foreground",
                  activeDevice === device &&
                    "bg-foreground text-background shadow-sm hover:text-background",
                )}
                title={DEVICE_STAGE[device].description}
              >
                <Icon className="size-3.5" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => activeHandle?.reload()}
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            title={t.browserPreviewPanel.localPreviewRefresh}
            aria-label={t.browserPreviewPanel.localPreviewRefresh}
          >
            <RefreshCwIcon
              className={cn(
                "size-3.5",
                activeTabLoading && "animate-spin",
              )}
            />
          </button>
          <button
            type="button"
            onClick={openPreviewExternally}
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            title={t.browserPreviewPanel.localPreviewOpenExternal}
            aria-label={t.browserPreviewPanel.localPreviewOpenExternal}
          >
            <ExternalLinkIcon className="size-3.5" />
          </button>
        </div>
      ) : null}
      <div
        ref={stageRef}
        className={cn(
          "relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background",
          activeDevice !== "desktop" &&
            "flex items-center justify-center bg-[radial-gradient(circle_at_top,var(--muted)_0%,var(--background)_58%)] p-5",
        )}
      >
        <div
          className={cn(
            "relative overflow-hidden bg-background",
            activeDevice === "desktop"
              ? "h-full w-full"
              : "h-full max-h-full max-w-full rounded-4xl border-[6px] border-foreground/22 shadow-[0_22px_64px_rgba(15,23,42,0.18)]",
          )}
          style={
            activeDevice === "desktop"
              ? undefined
              : {
                  width: activeStage.width,
                  height: activeStage.height,
                  flex: "0 0 auto",
                  transform: `scale(${activeScale})`,
                  transformOrigin: "center",
                }
          }
        >
          <Suspense
            fallback={
              <PanelLoading
                label="正在准备浏览视图"
                caption="正在准备浏览视图…"
                className="h-full bg-background pt-6"
              />
            }
          >
            {tabs.map((tab) => (
              <div
                key={tab.id}
                data-browser-pane={tab.id}
                style={paneStyle(tab.id)}
                onFocusCapture={() => {
                  if (split && tab.id !== activeId) activateTab(tab.id);
                }}
                onMouseDownCapture={() => {
                  if (split && tab.id !== activeId) activateTab(tab.id);
                }}
              >
                {split && tab.id === activeId ? (
                  <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-primary" />
                ) : null}
                <WebviewTab
                  tab={tab}
                  active={tab.id === activeId}
                  visible={
                    tab.id === activeId ||
                    (!!split &&
                      (tab.id === split.leftId || tab.id === split.rightId))
                  }
                  renderDevice={
                    tab.id === activeId ? renderDevice : tab.device
                  }
                  onPatch={(patch) => patchTab(tab.id, patch)}
                  onClose={() => closeTab(tab.id)}
                  ref={(handle) => {
                    if (handle) {
                      handlesRef.current.set(tab.id, handle);
                      if (tab.id === activeId) {
                        setActiveHandle((prev) => prev ?? handle);
                      }
                    } else {
                      handlesRef.current.delete(tab.id);
                    }
                  }}
                />
              </div>
            ))}
          </Suspense>
          {split ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整分屏宽度"
              aria-valuenow={Math.round(split.ratio * 100)}
              className="group absolute inset-y-0 z-20 flex w-1.5 cursor-col-resize items-center justify-center bg-border-default hover:bg-primary/40"
              style={{ left: `calc(${split.ratio * 100}% - 3px)` }}
              onPointerDown={(event) => {
                event.preventDefault();
                setSplitDragging(true);
              }}
              onDoubleClick={() => setSplit({ ...split, ratio: 0.5 })}
            >
              <div className="absolute top-2 flex flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  title="左右交换"
                  aria-label="左右交换"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() =>
                    setSplit({
                      leftId: split.rightId,
                      rightId: split.leftId,
                      ratio: 1 - split.ratio,
                    })
                  }
                  className="grid size-6 place-items-center rounded-full border border-border-subtle bg-popover text-muted-foreground shadow-sm hover:text-foreground"
                >
                  <ArrowLeftRightIcon className="size-3" />
                </button>
                <button
                  type="button"
                  title="退出分屏"
                  aria-label="退出分屏"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setSplit(null)}
                  className="grid size-6 place-items-center rounded-full border border-border-subtle bg-popover text-muted-foreground shadow-sm hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            </div>
          ) : null}
          {split && splitDragging ? (
            <div
              className="absolute inset-0 z-30 cursor-col-resize"
              onPointerMove={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                if (box.width <= 0) return;
                setSplit({
                  ...split,
                  ratio: (event.clientX - box.left) / box.width,
                });
              }}
              onPointerUp={() => setSplitDragging(false)}
              onPointerLeave={() => setSplitDragging(false)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
