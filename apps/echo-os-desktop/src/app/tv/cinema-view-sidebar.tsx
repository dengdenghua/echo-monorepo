import {
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Heart,
  Layers,
  Library,
  PanelLeftClose,
  Play,
  Radio,
  RefreshCw,
  Settings,
  Sparkles,
  Tv,
  Wand2,
} from "lucide-react";
import type { CinemaPluginCategory } from "@/core/tv/cinema";
import { TVTextField } from "@/app/tv/text-field";
import type { CinemaHubTab } from "./cinema-sources-hub";
import type { CinemaFilter } from "./cinema-view-shared";

export type CinemaSidebarCounts = {
  all: number;
  continue: number;
  favorites: number;
  movie: number;
  series: number;
  emby: number;
  webdav: number;
  plugin: number;
  iptv: number;
  stremio: number;
};

export function TVCinemaSidebar({
  section,
  totalItemsCount,
  wallCount,
  continueCount,
  query,
  onQueryChange,
  filter,
  selectedGenre,
  channelRegion,
  sidebarCounts,
  hasFavorites,
  hasSeries,
  hasRemoteEmby,
  hasRemoteWebdav,
  hasPluginShowcase,
  hasIptv,
  hasStremio,
  globalChannelsCount,
  genreOptions,
  scrapingAll,
  onCollapse,
  onSelectFilter,
  onSelectGenre,
  onResetChannelRegion,
  onSelectOverseasChannels,
  onOpenSourcesHub,
  onQuickScrape,
  onOpenSettings,
  onRefresh,
  onOpenFile,
}: {
  section: "library" | "search";
  totalItemsCount: number;
  wallCount: number;
  continueCount: number;
  query: string;
  onQueryChange: (next: string) => void;
  filter: CinemaFilter;
  selectedGenre: string | null;
  channelRegion: "cn" | "global" | "all";
  sidebarCounts: CinemaSidebarCounts;
  hasFavorites: boolean;
  hasSeries: boolean;
  hasRemoteEmby: boolean;
  hasRemoteWebdav: boolean;
  hasPluginShowcase: boolean;
  hasIptv: boolean;
  hasStremio: boolean;
  globalChannelsCount: number;
  genreOptions: string[];
  scrapingAll: boolean;
  onCollapse: () => void;
  onSelectFilter: (next: CinemaFilter) => void;
  onSelectGenre: (genre: string | null) => void;
  onResetChannelRegion: () => void;
  onSelectOverseasChannels: () => void;
  onOpenSourcesHub: (opts?: {
    tab?: CinemaHubTab;
    category?: "all" | CinemaPluginCategory;
    focusTmdb?: boolean;
  }) => void;
  onQuickScrape: () => void;
  onOpenSettings: () => void;
  onRefresh?: () => void;
  onOpenFile?: () => void;
}) {
  return (
    <aside className="tv-cinema-sidebar" aria-label="影视库导航">
      <div className="tv-sidebar-header">
        <div className="tv-sidebar-title-row">
          <h1>{section === "search" ? "找到想看的" : "我的影视库"}</h1>
          {totalItemsCount > 0 && (
            <span className="tv-cinema-badge">{wallCount} 部</span>
          )}
        </div>
        <button
          type="button"
          data-tv-focus
          className="tv-sidebar-toggle"
          aria-label="收起侧边栏"
          title="收起侧边栏"
          onClick={onCollapse}
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      <div className="tv-sidebar-search">
        <TVTextField
          label="搜索影视库"
          value={query}
          onChange={onQueryChange}
          placeholder="搜索片名、导演或类型"
        />
      </div>

      {section === "library" && (
        <div
          className="tv-sidebar-nav"
          role="group"
          aria-label="影视库筛选"
        >
          {totalItemsCount > 0 && (
            <>
              <span className="tv-sidebar-group-title">片库</span>
              <button
                type="button"
                data-tv-focus
                aria-pressed={filter === "all" && !selectedGenre && channelRegion !== "global"}
                onClick={() => {
                  if (channelRegion === "global") onResetChannelRegion();
                  onSelectFilter("all");
                }}
              >
                <span className="tv-sidebar-item-label">
                  <Library size={14} /> 全部影片
                </span>
                <span className="tv-sidebar-count" aria-hidden="true">
                  {sidebarCounts.all}
                </span>
              </button>
              {continueCount > 0 && (
                <button
                  type="button"
                  data-tv-focus
                  aria-pressed={filter === "continue"}
                  onClick={() => onSelectFilter(filter === "continue" ? "all" : "continue")}
                >
                  <span className="tv-sidebar-item-label">
                    <Play size={14} /> 继续观看
                  </span>
                  <span className="tv-sidebar-count" aria-hidden="true">
                    {sidebarCounts.continue}
                  </span>
                </button>
              )}
              {(hasFavorites || filter === "favorites") && (
                <button
                  type="button"
                  data-tv-focus
                  aria-pressed={filter === "favorites"}
                  onClick={() => onSelectFilter(filter === "favorites" ? "all" : "favorites")}
                >
                  <span className="tv-sidebar-item-label">
                    <Heart size={14} /> 我的收藏
                  </span>
                  <span className="tv-sidebar-count" aria-hidden="true">
                    {sidebarCounts.favorites}
                  </span>
                </button>
              )}
              <button
                type="button"
                data-tv-focus
                aria-pressed={filter === "movie"}
                onClick={() => onSelectFilter(filter === "movie" ? "all" : "movie")}
              >
                <span className="tv-sidebar-item-label">
                  <Film size={14} /> 电影
                </span>
                <span className="tv-sidebar-count" aria-hidden="true">
                  {sidebarCounts.movie}
                </span>
              </button>
              {(hasSeries || filter === "series") && (
                <button
                  type="button"
                  data-tv-focus
                  aria-pressed={filter === "series"}
                  onClick={() => onSelectFilter(filter === "series" ? "all" : "series")}
                >
                  <span className="tv-sidebar-item-label">
                    <Tv size={14} /> 剧集
                  </span>
                  <span className="tv-sidebar-count" aria-hidden="true">
                    {sidebarCounts.series}
                  </span>
                </button>
              )}
            </>
          )}

          <span className="tv-sidebar-group-title">片源</span>
          {hasRemoteEmby ? (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "emby"}
              onClick={() => onSelectFilter(filter === "emby" ? "all" : "emby")}
            >
              <span className="tv-sidebar-item-label">
                <Layers size={14} /> Emby / Jellyfin
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {sidebarCounts.emby}
              </span>
            </button>
          ) : (
            <button
              type="button"
              data-tv-focus
              onClick={() => onOpenSourcesHub({ tab: "all", category: "server" })}
            >
              <span className="tv-sidebar-item-label">
                <HardDrive size={14} /> NAS / 媒体库
              </span>
              <span className="tv-sidebar-action-tag" aria-hidden="true">
                接入
              </span>
            </button>
          )}
          {hasRemoteWebdav ? (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "webdav"}
              onClick={() => onSelectFilter(filter === "webdav" ? "all" : "webdav")}
            >
              <span className="tv-sidebar-item-label">
                <FolderOpen size={14} /> WebDAV / 网盘
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {sidebarCounts.webdav}
              </span>
            </button>
          ) : (
            <button
              type="button"
              data-tv-focus
              onClick={() => onOpenSourcesHub({ tab: "plugins", category: "cloud" })}
            >
              <span className="tv-sidebar-item-label">
                <FolderOpen size={14} /> 云盘 / WebDAV
              </span>
              <span className="tv-sidebar-action-tag" aria-hidden="true">
                接入
              </span>
            </button>
          )}
          {globalChannelsCount > 0 && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "all" && !query.trim() && channelRegion === "global"}
              onClick={onSelectOverseasChannels}
            >
              <span className="tv-sidebar-item-label">
                <Globe size={14} /> 海外流媒体
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {globalChannelsCount}
              </span>
            </button>
          )}
          {hasPluginShowcase && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "plugin"}
              onClick={() => onSelectFilter(filter === "plugin" ? "all" : "plugin")}
            >
              <span className="tv-sidebar-item-label">
                <Sparkles size={14} /> 开源影院
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {sidebarCounts.plugin}
              </span>
            </button>
          )}
          {hasIptv && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "iptv"}
              onClick={() => onSelectFilter(filter === "iptv" ? "all" : "iptv")}
            >
              <span className="tv-sidebar-item-label">
                <Radio size={14} /> 直播 / IPTV
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {sidebarCounts.iptv}
              </span>
            </button>
          )}
          {hasStremio && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={filter === "stremio"}
              onClick={() => onSelectFilter(filter === "stremio" ? "all" : "stremio")}
            >
              <span className="tv-sidebar-item-label">
                <Globe size={14} /> Stremio 插件
              </span>
              <span className="tv-sidebar-count" aria-hidden="true">
                {sidebarCounts.stremio}
              </span>
            </button>
          )}
        </div>
      )}

      {section === "library" &&
        filter === "all" &&
        !query.trim() &&
        genreOptions.length > 1 && (
          <div
            className="tv-sidebar-genres"
            role="group"
            aria-label="类型筛选"
          >
            <span className="tv-sidebar-group-title">题材</span>
            <div className="tv-genre-rail">
              <button
                type="button"
                data-tv-focus
                className="tv-tag-chip"
                aria-pressed={!selectedGenre}
                onClick={() => onSelectGenre(null)}
              >
                全部类型
              </button>
              {genreOptions.map((g) => (
                <button
                  key={g}
                  type="button"
                  data-tv-focus
                  className="tv-tag-chip"
                  aria-pressed={selectedGenre === g}
                  onClick={() => onSelectGenre(selectedGenre === g ? null : g)}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        )}

      <div className="tv-sidebar-footer">
        <span className="tv-sidebar-group-title">片库管理</span>
        <button
          type="button"
          data-tv-focus
          className="tv-sidebar-cta tv-sidebar-cta-primary"
          onClick={() => onOpenSourcesHub()}
        >
          <Sparkles size={14} /> 添加插件来源
        </button>
        <button
          type="button"
          data-tv-focus
          className="tv-sidebar-cta"
          disabled={scrapingAll}
          onClick={onQuickScrape}
        >
          <Wand2 size={14} /> {scrapingAll ? "刮削中..." : "自动刮削海报"}
        </button>
        <div className="tv-sidebar-utils">
          <button type="button" data-tv-focus onClick={onOpenSettings}>
            <Settings size={13} /> 管理来源
          </button>
          {onRefresh && (
            <button type="button" data-tv-focus onClick={onRefresh}>
              <RefreshCw size={13} /> 刷新
            </button>
          )}
          {onOpenFile && (
            <button type="button" data-tv-focus onClick={onOpenFile}>
              <FolderOpen size={13} /> 打开文件
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
