import { Puzzle } from "lucide-react";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubPluginInfo } from "@/core/plugins/types";
import type { CinemaSourcePlugin } from "@/core/tv/cinema";
import {
  TVBuiltinAppsGrid,
  TVCinemaPluginCard,
  TVStoreCapabilityCard,
  TVStoreLocalPluginCard,
} from "./plugin-store-cards";
import {
  CATEGORY_ICONS,
  HOT_SEARCH_TERMS,
  PAGE_SIZE,
  type InstalledSourceFilter,
  type SelectedPluginTarget,
  type StoreCategoryFilter,
  type StoreTab,
  type TVBuiltinAppItem,
} from "./plugin-store-types";
import { TVTextField } from "./text-field";

export function TVPluginStoreMediaTab({
  cinemaPlugins,
  setSelected,
}: {
  cinemaPlugins: readonly CinemaSourcePlugin[];
  setSelected: (target: SelectedPluginTarget) => void;
}) {
  const streaming = cinemaPlugins.filter(
    (p) => p.category === "streaming" || p.category === "instant" || p.category === "open",
  );
  const nasAndCloud = cinemaPlugins.filter(
    (p) => p.category === "server" || p.category === "cloud" || p.category === "scraper",
  );

  return (
    <div className="tv-store-section">
      {streaming.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>大屏影音与流媒体</h2>
              <span className="tv-plugin-count">{streaming.length}</span>
            </div>
          </div>
          <div className="tv-store-grid">
            {streaming.map((plugin) => (
              <TVCinemaPluginCard
                key={plugin.id}
                plugin={plugin}
                onSelect={(id) => setSelected({ kind: "cinema", id })}
              />
            ))}
          </div>
        </div>
      )}

      {nasAndCloud.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>NAS 媒体库、网盘与刮削</h2>
              <span className="tv-plugin-count">{nasAndCloud.length}</span>
            </div>
          </div>
          <div className="tv-store-grid">
            {nasAndCloud.map((plugin) => (
              <TVCinemaPluginCard
                key={plugin.id}
                plugin={plugin}
                onSelect={(id) => setSelected({ kind: "cinema", id })}
              />
            ))}
          </div>
        </div>
      )}

      {cinemaPlugins.length === 0 && (
        <p className="tv-muted">暂无可用的影音与 NAS 扩展。</p>
      )}
    </div>
  );
}

export function TVPluginStoreAppsTab({
  builtinApps,
  localPlugins,
  isError,
  isLoading,
  copy,
  refresh,
  setSelected,
}: {
  builtinApps: readonly TVBuiltinAppItem[];
  localPlugins: HubPluginInfo[];
  isError: boolean;
  isLoading: boolean;
  copy: ReturnType<typeof pluginStoreCopy>;
  refresh: () => Promise<void>;
  setSelected: (target: SelectedPluginTarget) => void;
}) {
  return (
    <div className="tv-store-section">
      {builtinApps.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>大屏常用应用</h2>
              <span className="tv-plugin-count">{builtinApps.length}</span>
            </div>
          </div>
          <TVBuiltinAppsGrid items={builtinApps} />
        </div>
      )}
      {localPlugins.length > 0 && (
        <>
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>{copy.sectionTitle}</h2>
              <span className="tv-plugin-count">{localPlugins.length}</span>
            </div>
          </div>
          <p className="tv-muted">{copy.sectionHint}</p>
        </>
      )}
      {isError && (
        <p role="alert">
          {copy.unavailable}
          <button data-tv-focus onClick={() => void refresh()}>
            重试
          </button>
        </p>
      )}
      {localPlugins.length > 0 ? (
        <div className="tv-store-grid">
          {localPlugins.map((plugin) => (
            <TVStoreLocalPluginCard
              key={plugin.id}
              plugin={plugin}
              copy={copy}
              onSelect={(id) => setSelected({ kind: "local", id })}
            />
          ))}
        </div>
      ) : (
        builtinApps.length === 0 &&
        !isLoading && <p className="tv-muted">暂无适配大屏的本地内置插件。</p>
      )}
    </div>
  );
}

export function TVPluginStoreCategoriesTab({
  category,
  categoryEntries,
  activeCinemaItems,
  activeCategoryItems,
  activeBuiltinApps,
  activeLocalPlugins,
  visibleLimit,
  setVisibleLimit,
  showDesktopExtras,
  setShowDesktopExtras,
  hiddenDesktopCount,
  isAccountFree,
  isCatalogPending,
  copy,
  openCategory,
  setSelected,
}: {
  category: StoreCategoryFilter;
  categoryEntries: ReadonlyArray<{
    id: StoreCategoryFilter;
    label: string;
    count: number;
  }>;
  activeCinemaItems: readonly CinemaSourcePlugin[];
  activeCategoryItems: CapabilityInfo[];
  activeBuiltinApps: readonly TVBuiltinAppItem[];
  activeLocalPlugins: HubPluginInfo[];
  visibleLimit: number;
  setVisibleLimit: (updater: (n: number) => number) => void;
  showDesktopExtras: boolean;
  setShowDesktopExtras: (next: boolean | ((v: boolean) => boolean)) => void;
  hiddenDesktopCount: number;
  isAccountFree: boolean;
  isCatalogPending: boolean;
  copy: ReturnType<typeof pluginStoreCopy>;
  openCategory: (next: StoreCategoryFilter) => void;
  setSelected: (target: SelectedPluginTarget) => void;
}) {
  const totalActive =
    activeCinemaItems.length +
    activeCategoryItems.length +
    activeBuiltinApps.length +
    activeLocalPlugins.length;

  return (
    <div className="tv-store-split">
      <div className="tv-store-rail" role="tablist" aria-label="插件分类">
        {categoryEntries.map((entry) => {
          const Icon = CATEGORY_ICONS[entry.id];
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              data-tv-focus
              aria-selected={category === entry.id}
              onClick={() => openCategory(entry.id)}
            >
              <Icon aria-hidden="true" />
              <span>{entry.label}</span>
              <span className="tv-store-rail-count">
                {!isAccountFree &&
                isCatalogPending &&
                entry.id !== "media" &&
                entry.id !== "nas" &&
                entry.id !== "connect"
                  ? "…"
                  : entry.count}
              </span>
            </button>
          );
        })}
      </div>
      <div className="tv-store-pane">
        <div className="tv-store-section-head">
          <div className="tv-store-section-title">
            <h2>
              {categoryEntries.find((c) => c.id === category)?.label ??
                "全部大屏推荐"}
            </h2>
            <span className="tv-plugin-count">
              {!isAccountFree && isCatalogPending && totalActive === 0
                ? "…"
                : totalActive}
            </span>
          </div>
          {hiddenDesktopCount > 0 || showDesktopExtras ? (
            <button
              type="button"
              data-tv-focus
              aria-pressed={showDesktopExtras}
              onClick={() => setShowDesktopExtras((v) => !v)}
            >
              桌面办公/开发能力：
              {showDesktopExtras
                ? "已显示"
                : `已隐藏 (${hiddenDesktopCount})`}
            </button>
          ) : null}
        </div>

        {category === "desktop_extra" && (
          <p className="tv-muted">
            以下为桌面端办公、设计与开发工具，部分插件需键鼠或扫码在工作台完成授权。
          </p>
        )}

        {activeBuiltinApps.length > 0 && (
          <div className="tv-store-section">
            <TVBuiltinAppsGrid items={activeBuiltinApps} />
          </div>
        )}

        {activeCinemaItems.length +
          activeCategoryItems.length +
          activeLocalPlugins.length >
        0 ? (
          <>
            <div className="tv-store-grid">
              {activeCinemaItems.map((plugin) => (
                <TVCinemaPluginCard
                  key={`cinema:${plugin.id}`}
                  plugin={plugin}
                  onSelect={(id) => setSelected({ kind: "cinema", id })}
                />
              ))}
              {activeCategoryItems.slice(0, visibleLimit).map((cap) => (
                <TVStoreCapabilityCard
                  key={`${cap.source}:${cap.id}`}
                  capability={cap}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "capability", id })}
                />
              ))}
              {activeLocalPlugins.map((plugin) => (
                <TVStoreLocalPluginCard
                  key={plugin.id}
                  plugin={plugin}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "local", id })}
                />
              ))}
            </div>
            {activeCategoryItems.length > visibleLimit && (
              <div className="tv-plugin-more">
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                >
                  展开更多（剩余 {activeCategoryItems.length - visibleLimit} 项）
                </button>
              </div>
            )}
          </>
        ) : (
          activeBuiltinApps.length === 0 &&
          !isCatalogPending && <p className="tv-muted">当前分类暂无适配大屏的扩展。</p>
        )}
      </div>
    </div>
  );
}

export function TVPluginStoreInstalledTab({
  installedCount,
  installedFilter,
  setInstalledFilter,
  enabledCinemaPlugins,
  installedCapabilities,
  installedLocalPlugins,
  copy,
  setTab,
  setSelected,
}: {
  installedCount: number;
  installedFilter: InstalledSourceFilter;
  setInstalledFilter: (next: InstalledSourceFilter) => void;
  enabledCinemaPlugins: readonly CinemaSourcePlugin[];
  installedCapabilities: CapabilityInfo[];
  installedLocalPlugins: HubPluginInfo[];
  copy: ReturnType<typeof pluginStoreCopy>;
  setTab: (next: StoreTab) => void;
  setSelected: (target: SelectedPluginTarget) => void;
}) {
  return (
    <div className="tv-store-section">
      <div className="tv-store-section-head">
        <div className="tv-store-section-title">
          <h2>已装与已启用</h2>
          <span className="tv-plugin-count">{installedCount}</span>
        </div>
        <div
          className="tv-store-tabs"
          role="group"
          aria-label="筛选已安装插件"
        >
          {(
            [
              ["all", `全部 (${installedCount})`],
              ["cinema", `影音与 NAS (${enabledCinemaPlugins.length})`],
              ["marketplace", `AI 技能 (${installedCapabilities.length})`],
              ["local", `本地内置 (${installedLocalPlugins.length})`],
            ] as const
          ).map(([filterId, label]) => (
            <button
              key={filterId}
              type="button"
              data-tv-focus
              aria-selected={installedFilter === filterId}
              onClick={() => setInstalledFilter(filterId)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {installedCount === 0 ? (
        <div className="tv-empty">
          <Puzzle />
          <h2>还没有已启用的扩展</h2>
          <p>前往精选或影音频道一键启用片源与客厅 AI 技能，打开电视就能用。</p>
          <button
            type="button"
            data-tv-focus
            className="tv-primary"
            onClick={() => setTab("featured")}
          >
            去精选市场看看
          </button>
        </div>
      ) : (
        <div className="tv-store-grid">
          {(installedFilter === "all" || installedFilter === "cinema") &&
            enabledCinemaPlugins.map((plugin) => (
              <TVCinemaPluginCard
                key={`cinema:${plugin.id}`}
                plugin={plugin}
                onSelect={(id) => setSelected({ kind: "cinema", id })}
              />
            ))}
          {(installedFilter === "all" || installedFilter === "marketplace") &&
            installedCapabilities.map((cap) => (
              <TVStoreCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                onSelect={(id) => setSelected({ kind: "capability", id })}
              />
            ))}
          {(installedFilter === "all" || installedFilter === "local") &&
            installedLocalPlugins.map((plugin) => (
              <TVStoreLocalPluginCard
                key={plugin.id}
                plugin={plugin}
                copy={copy}
                onSelect={(id) => setSelected({ kind: "local", id })}
              />
            ))}
        </div>
      )}
    </div>
  );
}

export function TVPluginStoreSearchTab({
  search,
  setSearch,
  deferredSearch,
  showDesktopExtras,
  setShowDesktopExtras,
  hiddenDesktopMatchCount,
  searchedCinemaPlugins,
  searchedBuiltinApps,
  searchedCapabilities,
  searchedLocalPlugins,
  copy,
  setSelected,
}: {
  search: string;
  setSearch: (next: string) => void;
  deferredSearch: string;
  showDesktopExtras: boolean;
  setShowDesktopExtras: (next: boolean | ((v: boolean) => boolean)) => void;
  hiddenDesktopMatchCount: number;
  searchedCinemaPlugins: readonly CinemaSourcePlugin[];
  searchedBuiltinApps: readonly TVBuiltinAppItem[];
  searchedCapabilities: CapabilityInfo[];
  searchedLocalPlugins: HubPluginInfo[];
  copy: ReturnType<typeof pluginStoreCopy>;
  setSelected: (target: SelectedPluginTarget) => void;
}) {
  return (
    <div className="tv-store-section">
      <div className="tv-plugin-toolbar">
        <TVTextField
          label="搜索应用与插件"
          value={search}
          onChange={setSearch}
          placeholder="搜索爱奇艺、Emby、IPTV、天气或客厅 AI 技能…"
        />
        <div className="tv-plugin-toolbar-actions">
          {search && (
            <button
              type="button"
              data-tv-focus
              onClick={() => setSearch("")}
            >
              清空搜索
            </button>
          )}
          <button
            type="button"
            data-tv-focus
            aria-pressed={showDesktopExtras}
            onClick={() => setShowDesktopExtras((v) => !v)}
          >
            包含桌面办公/开发工具：{showDesktopExtras ? "开" : "关"}
          </button>
        </div>
      </div>

      <div className="tv-store-chips" aria-label="热门搜索">
        <span className="tv-store-chips-label">热门搜索：</span>
        {HOT_SEARCH_TERMS.map((term) => (
          <button
            key={term}
            type="button"
            data-tv-focus
            onClick={() => setSearch(term)}
          >
            {term}
          </button>
        ))}
      </div>

      {!showDesktopExtras && hiddenDesktopMatchCount > 0 && deferredSearch && (
        <div className="tv-store-desktop-banner" role="status">
          <span>
            另有 <strong>{hiddenDesktopMatchCount}</strong>{" "}
            项桌面办公/开发能力匹配“{deferredSearch}”
          </span>
          <button
            type="button"
            data-tv-focus
            onClick={() => setShowDesktopExtras(true)}
          >
            展开桌面能力
          </button>
        </div>
      )}

      {searchedBuiltinApps.length > 0 && deferredSearch && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>匹配的大屏应用</h2>
              <span className="tv-plugin-count">
                {searchedBuiltinApps.length}
              </span>
            </div>
          </div>
          <TVBuiltinAppsGrid items={searchedBuiltinApps} />
        </div>
      )}

      {searchedCinemaPlugins.length +
        searchedCapabilities.length +
        searchedLocalPlugins.length +
        (deferredSearch ? searchedBuiltinApps.length : 0) >
      0 ? (
        <div className="tv-store-grid">
          {searchedCinemaPlugins.map((plugin) => (
            <TVCinemaPluginCard
              key={`cinema:${plugin.id}`}
              plugin={plugin}
              onSelect={(id) => setSelected({ kind: "cinema", id })}
            />
          ))}
          {searchedCapabilities.slice(0, 36).map((cap) => (
            <TVStoreCapabilityCard
              key={`${cap.source}:${cap.id}`}
              capability={cap}
              copy={copy}
              onSelect={(id) => setSelected({ kind: "capability", id })}
            />
          ))}
          {searchedLocalPlugins.map((plugin) => (
            <TVStoreLocalPluginCard
              key={plugin.id}
              plugin={plugin}
              copy={copy}
              onSelect={(id) => setSelected({ kind: "local", id })}
            />
          ))}
        </div>
      ) : (
        <p className="tv-muted">
          {deferredSearch
            ? `没有与“${deferredSearch}”匹配的大屏应用或扩展。`
            : "输入关键词或点选上方客厅热词开始搜索。"}
        </p>
      )}
    </div>
  );
}
