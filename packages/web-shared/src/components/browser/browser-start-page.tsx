import {
  useEffect,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  CloudSun,
  Compass,
  Globe,
  Grip,
  Newspaper,
  PlaneTakeoff,
  Scale,
  Search,
  Palette,
  Sparkles,
  UserRound,
  ArrowUpRight,
  type LucideIcon,
} from "lucide-react";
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
import {
  resolveWallpaperOption,
  type WallpaperOption,
} from "@/core/appearance/wallpapers";
import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import { useAppearance } from "@/hooks/use-appearance";
import { useAuth } from "@/providers/AuthProvider";
import { useDesktopShell } from "@/components/workspace/desktop-shell-context";
import { cn } from "@/lib/utils";
import { StaticEchoCosmos } from "./StaticEchoCosmos";
import { resolveBrowserInput } from "./task-browser-start";
import { describeWeather, useWeather } from "./weather";
import "./browser-start-page.css";

export type { WallpaperOption };

export interface StartSite {
  url: string;
  title: string;
  favicon?: string;
}

const SEARCH_MODE_KEY = "echo.browser.start.search-mode.v1";

function readSearchTargetMode(): "ai" | "search" {
  if (typeof window === "undefined") return "ai";
  try {
    return localStorage.getItem(SEARCH_MODE_KEY) === "search" ? "search" : "ai";
  } catch {
    return "ai";
  }
}

function formatEngineTabLabel(name: string): string {
  if (name === "Baidu") return "百度";
  return name;
}

/** The most visited web sites in browsing history, one tile per host. */
export function topSitesFromHistory(
  history: readonly { url: string; favicon?: string; visitedAt: number }[],
  limit = 8,
): StartSite[] {
  const byHost = new Map<string, StartSite & { count: number; last: number }>();
  for (const entry of history) {
    if (!/^https?:\/\//i.test(entry.url)) continue;
    let origin: URL;
    try {
      origin = new URL(entry.url);
    } catch {
      continue;
    }
    const host = origin.hostname.replace(/^www\./, "");
    const seen = byHost.get(host);
    if (seen) {
      seen.count += 1;
      seen.last = Math.max(seen.last, entry.visitedAt);
      seen.favicon ||= entry.favicon;
    } else {
      byHost.set(host, {
        url: `${origin.origin}/`,
        title: host,
        favicon: entry.favicon,
        count: 1,
        last: entry.visitedAt,
      });
    }
  }
  return [...byHost.values()]
    .sort((a, b) => b.count - a.count || b.last - a.last)
    .slice(0, limit)
    .map(({ url, title, favicon }) => ({ url, title, favicon }));
}

const PROMPTS: readonly { icon: LucideIcon; text: string }[] = [
  { icon: Newspaper, text: "今天有哪些值得看的科技新闻？" },
  { icon: Scale, text: "帮我对比 iPhone 16 和 Pixel 9 的拍照与续航" },
  { icon: Compass, text: "打开 GitHub，找本周最热门的 AI 开源项目" },
  { icon: PlaneTakeoff, text: "帮我规划一个周末两天的杭州行程" },
];

type StartOption = {
  kind: "open" | "ask" | "search";
  icon: LucideIcon;
  label: string;
  hint: string;
  run: () => void;
};

interface StartApp {
  name: string;
  url: string;
  icon: LucideIcon;
  description: string;
  category: string;
}
interface Props {
  children?: ReactNode;
  active: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onSearch: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  engines: { id?: string; name: string }[];
  selectedEngine: number;
  onEngineChange: (index: number) => void;
  apps: StartApp[];
  onOpen: (url: string) => void;
  onManageDesktop: () => void;
  /**
   * Ask the browser AI. When given, the box becomes "问 AI，或搜索、输入网址":
   * Enter asks AI unless the text is an address, and search stays one
   * arrow-key away.
   */
  onAsk?: (text: string) => void;
  /** Most visited sites, shown under the box on an empty start page. */
  topSites?: StartSite[];
}

export function BrowserStartPage({
  active,
  children,
  query,
  onQueryChange,
  onSearch,
  searchInputRef,
  engines,
  selectedEngine,
  onEngineChange,
  apps,
  onOpen,
  onManageDesktop,
  onAsk,
  topSites = [],
}: Props) {
  const { user, isAuthenticated } = useAuth();
  const { locale } = useI18n();
  const appearanceCopy = getAppearanceThemeCopy(locale);
  const framed = useDesktopShell();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<
    "apps" | "settings" | "account" | "weather" | null
  >(null);
  const [appQuery, setAppQuery] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const {
    city,
    setCity,
    weather,
    loading: weatherLoading,
    error: weatherError,
  } = useWeather();
  const [cityDraft, setCityDraft] = useState("");
  const weatherLook = weather
    ? describeWeather(weather.code, true, weather.isDay)
    : null;
  const [activeOption, setActiveOption] = useState(0);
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
  const image = resolveWallpaperOption(wallpaperId, customWallpaper);
  const [desktopHostTheme, setDesktopHostTheme] = useState<string | undefined>(
    () =>
      typeof document !== "undefined"
        ? document.documentElement.dataset.echoDesktopTheme
        : undefined,
  );
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const root = document.documentElement;
    const sync = () => setDesktopHostTheme(root.dataset.echoDesktopTheme);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-echo-desktop-theme"],
    });
    return () => observer.disconnect();
  }, []);
  const harmonizeLightDesktop =
    desktopHostTheme === "theme-white" && image.kind === "cosmos";
  const sectionEchoTheme = harmonizeLightDesktop
    ? "snow"
    : image.tone === "dark"
      ? "graphite"
      : image.tone === "light"
        ? "snow"
        : undefined;
  const visibleApps = apps.filter((app) =>
    `${app.name} ${app.description}`
      .toLowerCase()
      .includes(appQuery.trim().toLowerCase()),
  );
  const manageDesktop = () => {
    setPanel(null);
    onManageDesktop();
  };
  const aiMode = Boolean(onAsk);
  const [searchTargetMode, setSearchTargetMode] = useState<"ai" | "search">(
    readSearchTargetMode,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      localStorage.setItem(SEARCH_MODE_KEY, searchTargetMode);
    } catch {
      // Storage may be unavailable in restricted contexts.
    }
  }, [searchTargetMode]);
  const preferWebSearch = !aiMode || searchTargetMode === "search";
  const trimmed = query.trim();
  const engineName = engines[selectedEngine]?.name ?? "搜索引擎";
  const engineLabel = formatEngineTabLabel(engineName);
  const directUrl = (() => {
    if (!trimmed) return "";
    const resolved = resolveBrowserInput(trimmed, "search:");
    return resolved.startsWith("search:") ? "" : resolved;
  })();
  const searchOption: StartOption = {
    kind: "search",
    icon: Search,
    label: trimmed,
    hint: `用 ${engineName} 搜索`,
    run: onSearch,
  };
  const askOption: StartOption = {
    kind: "ask",
    icon: Sparkles,
    label: trimmed,
    hint: "问 AI",
    run: () => {
      onAsk?.(trimmed);
      onQueryChange("");
    },
  };
  const options: StartOption[] =
    aiMode && trimmed
      ? [
          ...(directUrl
            ? [
                {
                  kind: "open" as const,
                  icon: Globe,
                  label: directUrl,
                  hint: "打开网址",
                  run: () => onOpen(directUrl),
                },
              ]
            : []),
          ...(preferWebSearch
            ? [searchOption, askOption]
            : [askOption, searchOption]),
        ]
      : [];
  const current = Math.min(activeOption, Math.max(options.length - 1, 0));
  const submit = () => {
    if (options.length > 0) {
      setSuggestOpen(false);
      options[current]!.run();
    } else if (!aiMode) {
      onSearch();
    }
  };
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!aiMode || options.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveOption((current + step + options.length) % options.length);
    } else if (event.key === "Escape") {
      setSuggestOpen(false);
    }
  };
  const showPrompts = aiMode && !children && !trimmed;
  const showSites = !children && !trimmed && topSites.length > 0;
  return (
    <section
      aria-label="浏览器主页"
      className="browser-start-page"
      data-echo-theme={sectionEchoTheme}
      style={{ display: active ? undefined : "none" }}
    >
      {harmonizeLightDesktop || image.kind === "theme" ? (
        <div
          className="browser-start-wallpaper browser-backdrop-palette"
          aria-hidden="true"
        />
      ) : image.kind === "cosmos" ? (
        <StaticEchoCosmos />
      ) : image.url ? (
        <>
          <img
            className="browser-start-wallpaper"
            src={image.url}
            alt=""
            fetchPriority="high"
            decoding="async"
            draggable={false}
          />
          <div
            className="browser-start-wallpaper-scrim"
            data-tone={image.tone}
            aria-hidden="true"
          />
        </>
      ) : (
        <StaticEchoCosmos />
      )}
      <header className="browser-start-header">
        <button
          type="button"
          className="browser-start-icon"
          aria-label="应用"
          title="应用"
          aria-haspopup="dialog"
          onClick={() => setPanel("apps")}
        >
          <Grip size={20} strokeWidth={1.75} />
        </button>
        <div className="browser-start-actions">
          <button
            type="button"
            className="browser-start-weather"
            title={
              weather && weatherLook
                ? `${weather.city} · ${weatherLook.text}`
                : "设置天气城市"
            }
            aria-haspopup="dialog"
            onClick={() => {
              setCityDraft(city);
              setPanel("weather");
            }}
          >
            {weather && weatherLook ? (
              <>
                <weatherLook.icon
                  size={20}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>
                  {Math.round(weather.temperature)}° {weather.city}
                </span>
              </>
            ) : (
              <>
                <CloudSun size={20} strokeWidth={1.75} />
                <span>天气</span>
              </>
            )}
          </button>
          <button
            type="button"
            className="browser-start-icon"
            aria-label="主页外观"
            title="主页外观"
            aria-haspopup="dialog"
            onClick={() => setPanel("settings")}
          >
            <Palette size={20} strokeWidth={1.75} />
          </button>
          {!framed && (
            <button
              type="button"
              className="browser-start-account"
              aria-label={isAuthenticated ? "账号" : "登录"}
              title={isAuthenticated ? "账号" : "登录"}
              onClick={() =>
                isAuthenticated
                  ? setPanel("account")
                  : navigate("/login?returnTo=%2Fbrowser")
              }
            >
              {isAuthenticated ? (
                <UserRound size={20} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                "登录"
              )}
            </button>
          )}
        </div>
      </header>
      <div className="browser-start-main">
        {engines.length > 0 && (
          <div
            className="browser-start-engines"
            role="tablist"
            aria-label="搜索方式"
            data-testid="browser-start-engine-switcher"
          >
            {aiMode && (
              <button
                type="button"
                role="tab"
                aria-selected={!preferWebSearch}
                data-testid="browser-start-engine-ai"
                className="browser-start-engine-tab"
                onClick={() => {
                  setSearchTargetMode("ai");
                  searchInputRef.current?.focus();
                }}
              >
                <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>问 AI</span>
              </button>
            )}
            {engines.map((engine, index) => {
              const selected = preferWebSearch && index === selectedEngine;
              return (
                <button
                  key={engine.name}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`browser-start-engine-${(engine.id ?? engine.name).toLowerCase()}`}
                  className="browser-start-engine-tab"
                  onClick={() => {
                    onEngineChange(index);
                    setSearchTargetMode("search");
                    searchInputRef.current?.focus();
                  }}
                >
                  <span>{formatEngineTabLabel(engine.name)}</span>
                </button>
              );
            })}
          </div>
        )}
        <form
          className="browser-start-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {aiMode ? (
            preferWebSearch ? (
              <Search
                className="browser-start-search-mark"
                size={18}
                strokeWidth={1.8}
                aria-hidden="true"
              />
            ) : (
              <Sparkles
                className="browser-start-search-mark"
                size={18}
                strokeWidth={1.8}
                aria-hidden="true"
              />
            )
          ) : null}
          <input
            ref={searchInputRef}
            aria-label={aiMode ? "问 AI，或搜索、输入网址" : "搜索网页"}
            role={aiMode ? "combobox" : undefined}
            aria-expanded={
              aiMode ? suggestOpen && options.length > 0 : undefined
            }
            aria-controls={aiMode ? "browser-start-suggest" : undefined}
            aria-activedescendant={
              aiMode && suggestOpen && options.length > 0
                ? `browser-start-option-${current}`
                : undefined
            }
            value={query}
            onChange={(event) => {
              onQueryChange(event.target.value);
              setActiveOption(0);
              setSuggestOpen(true);
            }}
            onKeyDown={onSearchKey}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => setSuggestOpen(false)}
            placeholder={
              aiMode
                ? preferWebSearch
                  ? `使用 ${engineLabel} 搜索，或输入网址`
                  : "问 AI，或搜索、输入网址"
                : "搜索网页"
            }
            autoComplete="off"
            spellCheck={false}
            enterKeyHint={aiMode && !preferWebSearch ? "go" : "search"}
          />
          <button
            type="submit"
            aria-label={aiMode && !preferWebSearch ? "发送" : "搜索"}
            title={
              aiMode && !preferWebSearch
                ? (options[current]?.hint ?? "问 AI")
                : `使用 ${engineName} 搜索`
            }
          >
            {aiMode && !preferWebSearch && options[current]?.kind !== "search" ? (
              <Sparkles size={20} strokeWidth={1.8} />
            ) : (
              <Search size={22} strokeWidth={1.8} />
            )}
          </button>
          {aiMode && suggestOpen && options.length > 0 ? (
            <ul
              id="browser-start-suggest"
              role="listbox"
              className="browser-start-suggest"
            >
              {options.map((option, index) => (
                <li
                  key={option.kind}
                  id={`browser-start-option-${index}`}
                  role="option"
                  aria-selected={index === current}
                  className="browser-start-suggest-row"
                  data-active={index === current ? "true" : undefined}
                  // Keep focus in the box; act on mouse down before blur.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    setSuggestOpen(false);
                    option.run();
                  }}
                  onMouseEnter={() => setActiveOption(index)}
                >
                  <option.icon size={16} strokeWidth={1.8} aria-hidden="true" />
                  <span className="browser-start-suggest-label">
                    {option.label}
                  </span>
                  <span className="browser-start-suggest-hint">
                    {option.hint}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </form>
        {showPrompts ? (
          <div className="browser-start-prompts" aria-label="试试这样问">
            {PROMPTS.map((prompt) => (
              <button
                key={prompt.text}
                type="button"
                className="browser-start-prompt"
                onClick={() => {
                  onQueryChange(prompt.text);
                  setActiveOption(0);
                  searchInputRef.current?.focus();
                }}
              >
                <prompt.icon size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{prompt.text}</span>
              </button>
            ))}
          </div>
        ) : null}
        {showSites ? (
          <nav className="browser-start-sites" aria-label="常去网站">
            {topSites.map((site) => (
              <button
                key={site.url}
                type="button"
                className="browser-start-site"
                title={site.url}
                onClick={() => onOpen(site.url)}
              >
                <span className="browser-start-site-icon" aria-hidden="true">
                  {site.favicon ? (
                    <img
                      src={site.favicon}
                      alt=""
                      onError={(event) => {
                        event.currentTarget.style.display = "none";
                      }}
                    />
                  ) : null}
                  <span>{site.title.charAt(0).toUpperCase()}</span>
                </span>
                <span className="browser-start-site-name">{site.title}</span>
              </button>
            ))}
          </nav>
        ) : null}
      </div>
      {children && (
        <div className="browser-start-task-services bg-background text-foreground">
          {children}
        </div>
      )}
      <Dialog
        open={active && panel !== null}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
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
                  onChange={(event) => setAppQuery(event.target.value)}
                />
                <div className="browser-start-apps">
                  {visibleApps.map((app) => (
                    <button
                      type="button"
                      key={app.url}
                      title={app.description}
                      onClick={() => {
                        setPanel(null);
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
                  onClick={manageDesktop}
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
                    setCity(cityDraft);
                  }}
                >
                  <input
                    aria-label="城市"
                    value={cityDraft}
                    onChange={(event) => setCityDraft(event.target.value)}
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
                      setPanel(null);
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
                  {user?.username || "本地账号"}
                </p>
                <button
                  type="button"
                  className="browser-start-setting-row"
                  onClick={() => navigate("/settings?section=account")}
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
                  onSelectWallpaper={setWallpaperId}
                  onSaveCustomWallpaper={saveCustomWallpaper}
                  onClearCustomWallpaper={clearCustomWallpaper}
                  compact
                />
                <div className="mt-5 space-y-2 border-t border-border pt-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    {appearanceCopy.paletteSectionTitle}
                  </p>
                  <ThemePalettePicker
                    value={palette}
                    onChange={setPalette}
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
                    onSurfaceBackgroundChange={setSurfaceBackground}
                    onBackdropSoftnessChange={setBackdropSoftness}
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
                  onClick={manageDesktop}
                >
                  管理应用与小组件
                  <ArrowUpRight size={16} />
                </button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
