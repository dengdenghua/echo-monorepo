import { ArrowUpRight, type LucideIcon } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SurfaceBackgroundPicker } from "@/components/workspace/appearance/surface-background-picker";
import { ThemePalettePicker } from "@/components/workspace/appearance/theme-palette-picker";
import { WallpaperGallery } from "@/components/workspace/appearance/wallpaper-gallery";
import type { WallpaperId } from "@/core/appearance/wallpapers";
import type { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import type {
  BackdropSoftness,
  Palette,
  SurfaceBackground,
} from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";
import type { StartEngineOption } from "./browser-start-engine-picker";
import type { WeatherNow } from "./weather";

export type StartPanelKind = "apps" | "settings" | "account" | "weather" | null;

export interface StartApp {
  name: string;
  url: string;
  icon: LucideIcon;
  description: string;
  category: string;
}

interface WeatherLook {
  icon: LucideIcon;
  text: string;
}

interface BrowserStartDialogProps {
  active: boolean;
  panel: StartPanelKind;
  onClose: () => void;
  appQuery: string;
  onAppQueryChange: (value: string) => void;
  visibleApps: StartApp[];
  onOpen: (url: string) => void;
  onManageDesktop: () => void;
  city: string;
  cityDraft: string;
  onCityDraftChange: (value: string) => void;
  onSaveCity: (city: string) => void;
  weather: WeatherNow | undefined;
  weatherLook: WeatherLook | null;
  weatherLoading: boolean;
  weatherError: boolean;
  username?: string | null;
  onOpenAccountSettings: () => void;
  appearanceCopy: ReturnType<typeof getAppearanceThemeCopy>;
  wallpaperId: WallpaperId;
  customWallpaper: string;
  onSelectWallpaper: (id: WallpaperId) => void;
  onSaveCustomWallpaper: (dataUrl: string) => boolean;
  onClearCustomWallpaper: () => void;
  palette: Palette;
  onPaletteChange: (palette: Palette) => void;
  surfaceBackground: SurfaceBackground;
  backdropSoftness: BackdropSoftness;
  onSurfaceBackgroundChange: (id: SurfaceBackground) => void;
  onBackdropSoftnessChange: (softness: BackdropSoftness) => void;
  engines: StartEngineOption[];
  selectedEngine: number;
  onEngineChange: (index: number) => void;
}

export function BrowserStartDialog({
  active,
  panel,
  onClose,
  appQuery,
  onAppQueryChange,
  visibleApps,
  onOpen,
  onManageDesktop,
  city,
  cityDraft,
  onCityDraftChange,
  onSaveCity,
  weather,
  weatherLook,
  weatherLoading,
  weatherError,
  username,
  onOpenAccountSettings,
  appearanceCopy,
  wallpaperId,
  customWallpaper,
  onSelectWallpaper,
  onSaveCustomWallpaper,
  onClearCustomWallpaper,
  palette,
  onPaletteChange,
  surfaceBackground,
  backdropSoftness,
  onSurfaceBackgroundChange,
  onBackdropSoftnessChange,
  engines,
  selectedEngine,
  onEngineChange,
}: BrowserStartDialogProps) {
  return (
    <Dialog
      open={active && panel !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className={cn(
          "browser-start-panel flex flex-col overflow-hidden",
          panel === "apps" && "browser-start-app-panel",
        )}
      >
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle>
            {panel === "apps"
              ? "应用"
              : panel === "account"
                ? "账号"
                : panel === "weather"
                  ? "天气"
                  : "主页设置"}
          </DialogTitle>
          <DialogDescription>
            {panel === "apps"
              ? "打开常用网站与 ECHO AI 工作台"
              : panel === "account"
                ? "当前 ECHO 账户"
                : panel === "weather"
                  ? "数据来自 Open-Meteo，只会发送你填的城市名"
                  : "设置主页背景、搜索引擎与应用"}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {panel === "apps" ? (
            <>
              <input
                className="browser-start-app-search"
                aria-label="搜索应用"
                placeholder="搜索应用…"
                value={appQuery}
                onChange={(event) => onAppQueryChange(event.target.value)}
              />
              <div className="browser-start-apps">
                {visibleApps.map((app) => (
                  <button
                    type="button"
                    key={app.url}
                    title={app.description}
                    onClick={() => {
                      onClose();
                      onOpen(app.url);
                    }}
                  >
                    <span>
                      <app.icon size={23} strokeWidth={1.6} />
                    </span>
                    <span>{app.name}</span>
                  </button>
                ))}
              </div>
              {!visibleApps.length && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  没有找到相关应用
                </p>
              )}
              <button
                type="button"
                className="browser-start-setting-row"
                onClick={onManageDesktop}
              >
                管理应用与小组件
                <ArrowUpRight size={16} />
              </button>
            </>
          ) : panel === "weather" ? (
            <div className="grid gap-4">
              {weather && weatherLook ? (
                <div className="flex items-center gap-3">
                  <weatherLook.icon
                    className="size-8 text-foreground"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-2xl font-semibold">
                      {Math.round(weather.temperature)}°C
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {weather.city} · {weatherLook.text}
                    </p>
                  </div>
                </div>
              ) : city && weatherLoading ? (
                <p className="text-sm text-muted-foreground">正在获取天气…</p>
              ) : city && weatherError ? (
                <p className="text-sm text-destructive">
                  找不到「{city}
                  」的天气，换个写法试试（如「杭州」「Hangzhou」）。
                </p>
              ) : null}
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSaveCity(cityDraft);
                }}
              >
                <input
                  aria-label="城市"
                  value={cityDraft}
                  onChange={(event) => onCityDraftChange(event.target.value)}
                  placeholder="输入城市，如 杭州"
                  className="h-9 min-w-0 flex-1 rounded-lg border bg-background px-3 text-sm outline-none focus:border-ring"
                />
                <button
                  type="submit"
                  className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                >
                  保存
                </button>
              </form>
              {city ? (
                <button
                  type="button"
                  className="w-fit text-sm text-primary hover:underline"
                  onClick={() => {
                    onClose();
                    onOpen(
                      "https://www.bing.com/search?q=" +
                        encodeURIComponent(
                          `${weather?.city ?? city} 天气预报`,
                        ),
                    );
                  }}
                >
                  查看未来几天的预报
                </button>
              ) : null}
            </div>
          ) : panel === "account" ? (
            <>
              <p className="mb-4 text-sm font-medium">
                {username || "本地账号"}
              </p>
              <button
                type="button"
                className="browser-start-setting-row"
                onClick={onOpenAccountSettings}
              >
                账号设置
                <ArrowUpRight size={16} />
              </button>
            </>
          ) : (
            <>
              <p className="mb-3 text-xs font-medium text-muted-foreground">
                主页背景
              </p>
              <WallpaperGallery
                wallpaperId={wallpaperId}
                customWallpaper={customWallpaper}
                onSelectWallpaper={onSelectWallpaper}
                onSaveCustomWallpaper={onSaveCustomWallpaper}
                onClearCustomWallpaper={onClearCustomWallpaper}
                compact
              />
              <div className="mt-5 space-y-2 border-t border-border pt-4">
                <p className="text-xs font-medium text-muted-foreground">
                  {appearanceCopy.paletteSectionTitle}
                </p>
                <ThemePalettePicker
                  value={palette}
                  onChange={onPaletteChange}
                  compact
                />
              </div>
              <div className="mt-4 space-y-2 border-t border-border pt-4">
                <p className="text-xs font-medium text-muted-foreground">
                  {appearanceCopy.surfaceSectionTitle}
                </p>
                <SurfaceBackgroundPicker
                  surfaceBackground={surfaceBackground}
                  backdropSoftness={backdropSoftness}
                  onSurfaceBackgroundChange={onSurfaceBackgroundChange}
                  onBackdropSoftnessChange={onBackdropSoftnessChange}
                  compact
                />
              </div>
              {panel === "settings" && (
                <label className="mt-5 block text-sm">
                  搜索引擎
                  <select
                    className="browser-start-app-search mt-2"
                    value={selectedEngine}
                    onChange={(event) =>
                      onEngineChange(Number(event.target.value))
                    }
                  >
                    {engines.map((engine, index) => (
                      <option key={engine.name} value={index}>
                        {engine.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                className="browser-start-setting-row mt-5"
                onClick={onManageDesktop}
              >
                管理应用与小组件
                <ArrowUpRight size={16} />
              </button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
