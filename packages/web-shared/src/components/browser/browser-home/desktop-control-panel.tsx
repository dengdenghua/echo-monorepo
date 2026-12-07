/** Browser desktop drawer panel (theme, widgets, wallpaper, games, add app, settings). */

import {
  CalendarDaysIcon,
  CheckIcon,
  Clock3Icon,
  FileTextIcon,
  Gamepad2Icon,
  HomeIcon,
  LayoutGridIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useCallback, useMemo } from "react";

import { SurfaceBackgroundPicker } from "@/components/workspace/appearance/surface-background-picker";
import { ThemePalettePicker } from "@/components/workspace/appearance/theme-palette-picker";
import { WallpaperGallery } from "@/components/workspace/appearance/wallpaper-gallery";
import { useI18n } from "@/core/i18n/hooks";
import { useAppearance } from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

import {
  GAME_PANEL_URLS,
  WIDGET_PANEL_TYPES,
  type BrowserDesktopApp,
  type DesktopPanelId,
  type Widget,
} from "./catalog";
import { DesktopAppLogo } from "./logos";

export function DesktopControlPanel({
  apps,
  panel,
  onClose,
  onOpen,
  dockAppUrls,
  onAddToDock,
  workspaceShortcutUrls,
  onToggleWorkspaceShortcut,
  widgets,
  onAddWidget,
  onFocusSearch,
  onResetLayout,
  onToggleEditMode,
}: {
  apps: readonly BrowserDesktopApp[];
  panel: DesktopPanelId;
  onClose: () => void;
  onOpen: (url: string) => void;
  dockAppUrls: string[];
  onAddToDock: (url: string) => void;
  workspaceShortcutUrls: readonly string[];
  onToggleWorkspaceShortcut: (url: string) => void;
  widgets: Widget[];
  onAddWidget: (type?: Widget["type"], title?: string) => void;
  onFocusSearch: () => void;
  onResetLayout: () => void;
  onToggleEditMode: () => void;
}) {
  const { t } = useI18n();
  const {
    palette,
    surfaceBackground,
    backdropSoftness,
    wallpaperId,
    customWallpaper,
    setPalette,
    setSurfaceBackground,
    setBackdropSoftness,
    setWallpaperId,
    saveCustomWallpaper,
    clearCustomWallpaper,
  } = useAppearance();
  const wt = t.browser.webviewTab;
  const bt = t.browserHome;

  const title =
    panel === "theme"
      ? wt.panelTitleTheme
      : panel === "widgets"
        ? wt.panelTitleWidgets
        : panel === "wallpaper"
          ? wt.panelTitleWallpaper
          : panel === "games"
            ? wt.panelTitleGames
            : panel === "add"
              ? wt.panelTitleAddApp
              : wt.panelTitleDesktopSettings;

  const appNameMap = useMemo<Record<string, string>>(
    () => ({
      Doubao: bt.appNameDoubao,
      "Tongyi Qianwen": bt.appNameTongyiQianwen,
      "Wenxin Yiyan": bt.appNameWenxinYiyan,
      "Tencent Yuanbao": bt.appNameTencentYuanbao,
      Zhihu: bt.appNameZhihu,
    }),
    [bt],
  );

  const getAppName = useCallback(
    (name: string) => appNameMap[name] ?? name,
    [appNameMap],
  );
  const countWidgetsByType = useCallback(
    (type: Widget["type"]) =>
      widgets.filter((widget) => widget.type === type).length,
    [widgets],
  );
  const runSettingAction = useCallback(
    (index: number) => {
      if (index === 0) {
        onFocusSearch();
        return;
      }
      if (index === 1) {
        onToggleEditMode();
        return;
      }
      if (index === 2) {
        onClose();
        onOpen("echo://home");
        return;
      }
      onResetLayout();
    },
    [onClose, onFocusSearch, onOpen, onResetLayout, onToggleEditMode],
  );

  return (
    <div
      className={cn(
        "absolute bottom-3 left-3 right-3 top-3 z-20 w-auto overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl sm:bottom-7 sm:left-16 sm:right-auto sm:top-8 sm:w-[360px] sm:max-w-[calc(100%-5rem)]",
      )}
    >
      <div className="flex items-center justify-between border-b border-white/15 px-5 py-4">
        <div>
          <div className="text-base font-semibold">{title}</div>
          <div className="text-xs text-muted-foreground">
            {wt.panelSubtitle}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1 text-xs font-medium text-muted-foreground transition hover:bg-white/10 hover:text-foreground liquid-glass-subtle"
        >
          {wt.panelClose}
        </button>
      </div>
      <div className="max-h-[calc(100%-72px)] overflow-y-auto p-5">
        {panel === "theme" && (
          <div className="space-y-4">
            <ThemePalettePicker value={palette} onChange={setPalette} compact />
            <SurfaceBackgroundPicker
              surfaceBackground={surfaceBackground}
              backdropSoftness={backdropSoftness}
              onSurfaceBackgroundChange={setSurfaceBackground}
              onBackdropSoftnessChange={setBackdropSoftness}
              compact
            />
          </div>
        )}
        {panel === "widgets" && (
          <div className="space-y-3">
            {[CalendarDaysIcon, FileTextIcon, Clock3Icon, LayoutGridIcon].map(
              (Icon, index) => {
                const widgetType = WIDGET_PANEL_TYPES[index] ?? "notes";
                const count = countWidgetsByType(widgetType);
                return (
                  <button
                    key={wt.widgetPanelNames[index]}
                    type="button"
                    onClick={() =>
                      onAddWidget(widgetType, wt.widgetPanelNames[index])
                    }
                    className="flex items-center gap-3 rounded-xl p-3 transition hover:bg-white/8"
                  >
                    <span className="grid size-10 place-items-center rounded-xl bg-primary/90 text-primary-foreground">
                      <Icon className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold">
                        {wt.widgetPanelNames[index]}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {wt.widgetPanelDescs[index]}
                      </div>
                    </div>
                    <span className="rounded-lg bg-primary/15 px-2 py-1 text-micro font-medium text-primary">
                      {count > 0 ? `${wt.widgetEnabled} ${count}` : bt.add}
                    </span>
                  </button>
                );
              },
            )}
          </div>
        )}
        {panel === "wallpaper" && (
          <WallpaperGallery
            wallpaperId={wallpaperId}
            customWallpaper={customWallpaper}
            onSelectWallpaper={setWallpaperId}
            onSaveCustomWallpaper={saveCustomWallpaper}
            onClearCustomWallpaper={clearCustomWallpaper}
            compact
          />
        )}
        {panel === "games" && (
          <div className="space-y-3">
            {wt.gameNames.map((name, index) => {
              const Icon = index === 0 ? Gamepad2Icon : SparklesIcon;
              const url = GAME_PANEL_URLS[index] ?? GAME_PANEL_URLS[0]!;
              return (
                <button
                  key={name}
                  type="button"
                  className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-white/8"
                  onClick={() => onOpen(url)}
                >
                  <span className="grid size-10 place-items-center rounded-xl bg-primary/90 text-primary-foreground">
                    <Icon className="size-5" />
                  </span>
                  <span className="text-sm font-semibold">{name}</span>
                </button>
              );
            })}
          </div>
        )}
        {panel === "add" && (
          <div className="space-y-3">
            {apps.map((app) => {
              const inDock = dockAppUrls.includes(app.url);
              const inWorkspaceSidebar = workspaceShortcutUrls.includes(
                app.url,
              );
              return (
                <div
                  key={app.url}
                  className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-white/8"
                >
                  <button
                    type="button"
                    onClick={() => onOpen(app.url)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <DesktopAppLogo app={app} className="size-10 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">
                        {getAppName(app.name)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {app.url}
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!app.workspaceRoute && (
                      <button
                        type="button"
                        onClick={() => onToggleWorkspaceShortcut(app.url)}
                        className={cn(
                          "rounded-xl px-3 py-1.5 text-xs font-semibold transition liquid-glass-subtle",
                          inWorkspaceSidebar &&
                            "bg-primary/12 text-primary ring-1 ring-primary/20",
                        )}
                      >
                        {inWorkspaceSidebar ? "移出侧栏" : "加入侧栏"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={inDock}
                      onClick={() => onAddToDock(app.url)}
                      className={cn(
                        "rounded-xl px-3 py-1.5 text-xs font-semibold transition liquid-glass-subtle",
                        inDock
                          ? "opacity-50"
                          : "bg-primary/90 text-primary-foreground hover:bg-primary",
                      )}
                    >
                      {inDock ? bt.alreadyInDock : bt.add}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {panel === "settings" && (
          <div className="space-y-3">
            {wt.settingNames.map((name, index) => (
              <button
                key={name}
                type="button"
                onClick={() => runSettingAction(index)}
                className="w-full rounded-xl p-3 text-left transition hover:bg-white/8"
              >
                <div className="flex items-start gap-3 text-left">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/90 text-primary-foreground">
                    {index === 0 ? (
                      <SearchIcon className="size-4" />
                    ) : index === 1 ? (
                      <LayoutGridIcon className="size-4" />
                    ) : index === 2 ? (
                      <HomeIcon className="size-4" />
                    ) : (
                      <CheckIcon className="size-4" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{name}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {wt.settingDescs[index]}
                    </span>
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
