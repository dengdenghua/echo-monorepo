import { useEffect, useRef, type RefObject } from "react";
import {
  BookmarkIcon,
  BookOpenTextIcon,
  EyeOffIcon,
  HouseIcon,
  ImageIcon,
  LaptopIcon,
  MinusIcon,
  PaletteIcon,
  PanelLeftIcon,
  PlusIcon,
  PrinterIcon,
  PuzzleIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  Settings2Icon,
  SmartphoneIcon,
  TabletIcon,
  Trash2Icon,
} from "lucide-react";

import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import type { DevicePreset } from "../workspace/embedded-browser/browser-context";

const DEVICE_ORDER: DevicePreset[] = ["desktop", "tablet", "mobile"];
const DEVICE_ICONS = {
  desktop: LaptopIcon,
  tablet: TabletIcon,
  mobile: SmartphoneIcon,
} as const;

export interface BrowserActionsMenuProps {
  activeZoom: number;
  anchorRef: RefObject<HTMLButtonElement | null>;
  canAttachScreenshot: boolean;
  canCustomizeHome: boolean;
  canGoHome: boolean;
  canManageSiteData: boolean;
  canUsePageActions: boolean;
  device: DevicePreset;
  deviceLabelMap: Record<DevicePreset, string>;
  onClearSiteData: () => void;
  onClose: () => void;
  onAttachScreenshot: () => void;
  onDeviceChange: (device: DevicePreset) => void;
  onFindInPage: () => void;
  canPrint: boolean;
  onPrint: () => void;
  canRead: boolean;
  onReader: () => void;
  /** Desktop app only: private tabs need their own browser session. */
  onNewPrivateTab?: () => void;
  showBookmarksBar: boolean;
  onToggleBookmarksBar: () => void;
  onCustomizeHome: () => void;
  onGoHome: () => void;
  onOpenAppearance: () => void;
  onOpenExtensions?: () => void;
  onOpenDataCenter: () => void;
  onReload: () => void;
  onZoomChange: (zoom: number) => void;
  siteDataStatus: string | null;
}

export function BrowserActionsMenu({
  activeZoom,
  anchorRef,
  canAttachScreenshot,
  canCustomizeHome,
  canGoHome,
  canManageSiteData,
  canUsePageActions,
  device,
  deviceLabelMap,
  onClearSiteData,
  onClose,
  onAttachScreenshot,
  onDeviceChange,
  onFindInPage,
  canPrint,
  onPrint,
  canRead,
  onReader,
  onNewPrivateTab,
  showBookmarksBar,
  onToggleBookmarksBar,
  onCustomizeHome,
  onGoHome,
  onOpenAppearance,
  onOpenExtensions,
  onOpenDataCenter,
  onReload,
  onZoomChange,
  siteDataStatus,
}: BrowserActionsMenuProps) {
  const { t, locale } = useI18n();
  const appearanceCopy = getAppearanceThemeCopy(locale);
  const ub = t.browser.urlBar;
  const bp = t.browserPreviewPanel;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (ref.current?.contains(e.target)) return;
      if (anchorRef.current?.contains(e.target)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [anchorRef, onClose]);

  const menuButtonClass =
    "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-50 mt-1 w-[292px] overflow-hidden rounded-xl bg-popover p-2 text-popover-foreground shadow-lg"
    >
      <div className="px-1.5 pb-1.5 text-mini font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {ub.pageActions}
      </div>
      <button
        type="button"
        disabled={!canUsePageActions}
        onClick={() => {
          onReload();
          onClose();
        }}
        className={menuButtonClass}
      >
        <RefreshCwIcon className="size-4" />
        <span className="flex-1">{ub.refresh}</span>
        <kbd className="text-micro text-muted-foreground">Ctrl R</kbd>
      </button>
      <button
        type="button"
        disabled={!canUsePageActions}
        onClick={onFindInPage}
        className={menuButtonClass}
      >
        <SearchIcon className="size-4" />
        <span className="flex-1">{ub.findInPage}</span>
        <kbd className="text-micro text-muted-foreground">Ctrl F</kbd>
      </button>
      <button
        type="button"
        disabled={!canRead}
        onClick={onReader}
        className={menuButtonClass}
      >
        <BookOpenTextIcon className="size-4" />
        阅读模式
      </button>
      <button
        type="button"
        disabled={!canPrint}
        onClick={onPrint}
        className={menuButtonClass}
        title={canPrint ? undefined : "仅桌面版可打印"}
      >
        <PrinterIcon className="size-4" />
        <span className="flex-1">打印…</span>
        <kbd className="text-micro text-muted-foreground">Ctrl P</kbd>
      </button>
      {onNewPrivateTab ? (
        <button
          type="button"
          onClick={onNewPrivateTab}
          className={menuButtonClass}
        >
          <EyeOffIcon className="size-4" />
          <span className="flex-1">新建无痕标签页</span>
          <kbd className="text-micro text-muted-foreground">Ctrl ⇧ N</kbd>
        </button>
      ) : null}
      <button
        type="button"
        onClick={onToggleBookmarksBar}
        aria-pressed={showBookmarksBar}
        className={menuButtonClass}
      >
        <BookmarkIcon className="size-4" />
        <span className="flex-1">
          {showBookmarksBar ? "隐藏书签栏" : "显示书签栏"}
        </span>
        <kbd className="text-micro text-muted-foreground">Ctrl ⇧ B</kbd>
      </button>
      <button
        type="button"
        disabled={!canGoHome}
        onClick={() => {
          onGoHome();
          onClose();
        }}
        className={menuButtonClass}
      >
        <HouseIcon className="size-4" />
        {ub.backToHome}
      </button>
      {canCustomizeHome && (
        <button
          type="button"
          onClick={() => {
            onCustomizeHome();
            onClose();
          }}
          className={menuButtonClass}
        >
          <PanelLeftIcon className="size-4" />
          {t.browser.webviewTab.editDesktop}
        </button>
      )}
      <button
        type="button"
        disabled={!canAttachScreenshot}
        onClick={() => {
          onAttachScreenshot();
          onClose();
        }}
        className={menuButtonClass}
      >
        <ImageIcon className="size-4" />
        {bp.attachScreenshotToComposer}
      </button>

      <div className="my-2 h-px bg-border/55" />

      <div className="flex h-10 items-center gap-2 rounded-xl bg-background/45 px-2">
        <span className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
          {ub.zoom}
        </span>
        <button
          type="button"
          disabled={!canUsePageActions || activeZoom <= 50}
          onClick={() => onZoomChange(activeZoom - 10)}
          className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          title={ub.zoomOut}
          aria-label={ub.zoomOut}
        >
          <MinusIcon className="size-3.5" />
        </button>
        <span className="w-12 text-center text-sm font-semibold tabular-nums">
          {activeZoom}%
        </span>
        <button
          type="button"
          disabled={!canUsePageActions || activeZoom >= 200}
          onClick={() => onZoomChange(activeZoom + 10)}
          className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          title={ub.zoomIn}
          aria-label={ub.zoomIn}
        >
          <PlusIcon className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={!canUsePageActions || activeZoom === 100}
          onClick={() => onZoomChange(100)}
          className="grid size-7 place-items-center text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          title={ub.resetZoom}
          aria-label={ub.resetZoom}
        >
          <RotateCcwIcon className="size-3.5" />
        </button>
      </div>

      <div className="mt-2 rounded-xl bg-background/35 p-1">
        <div className="px-1.5 pb-1.5 text-mini font-medium text-muted-foreground">
          {ub.devicePreview}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {DEVICE_ORDER.map((d) => {
            const Icon = DEVICE_ICONS[d];
            const active = device === d;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onDeviceChange(d)}
                className={cn(
                  "flex h-8 items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                  active
                    ? "bg-background text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border-subtle"
                    : "text-muted-foreground hover:bg-background/65 hover:text-foreground",
                )}
                title={ub.switchToDevice(deviceLabelMap[d])}
                aria-label={ub.switchToDevice(deviceLabelMap[d])}
              >
                <Icon className="size-3.5" />
                <span>{deviceLabelMap[d]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="my-2 h-px bg-border/55" />

      <button
        type="button"
        data-testid="browser-actions-appearance"
        onClick={() => {
          onOpenAppearance();
          onClose();
        }}
        className={menuButtonClass}
      >
        <PaletteIcon className="size-4" />
        {appearanceCopy.quickTriggerLabel}
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenExtensions?.();
          onClose();
        }}
        className={menuButtonClass}
      >
        <PuzzleIcon className="size-4" />
        {ub.browserExtensions}
      </button>
      <button
        type="button"
        onClick={onOpenDataCenter}
        className={menuButtonClass}
      >
        <Settings2Icon className="size-4" />
        浏览器数据与隐私
      </button>
      <button
        type="button"
        disabled={!canManageSiteData}
        onClick={onClearSiteData}
        className={cn(
          menuButtonClass,
          "hover:bg-destructive/10 hover:text-destructive",
        )}
      >
        <Trash2Icon className="size-4" />
        {ub.clearData}
      </button>
      {siteDataStatus && (
        <div className="mt-1 rounded-lg border border-border-default px-2.5 py-2 text-mini text-muted-foreground">
          {siteDataStatus}
        </div>
      )}
    </div>
  );
}
