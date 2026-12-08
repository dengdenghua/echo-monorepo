import { Puzzle } from "lucide-react";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubPluginInfo } from "@/core/plugins/types";
import {
  TVBuiltinAppsGrid,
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
      <div className="tv-store-section-head">
        <div className="tv-store-section-title">
          <h2>{copy.sectionTitle}</h2>
          <span className="tv-plugin-count">{localPlugins.length}</span>
        </div>
      </div>
      <p className="tv-muted">{copy.sectionHint}</p>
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
        !isLoading && <p className="tv-muted">暂无本地内置插件。</p>
      )}
    </div>
  );
}

export function TVPluginStoreCategoriesTab({
  category,
  categoryEntries,
  activeCategoryItems,
  localPlugins,
  visibleLimit,
  setVisibleLimit,
  showManual,
  setShowManual,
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
  activeCategoryItems: CapabilityInfo[];
  localPlugins: HubPluginInfo[];
  visibleLimit: number;
  setVisibleLimit: (updater: (n: number) => number) => void;
  showManual: boolean;
  setShowManual: (updater: (v: boolean) => boolean) => void;
  isAccountFree: boolean;
  isCatalogPending: boolean;
  copy: ReturnType<typeof pluginStoreCopy>;
  openCategory: (next: StoreCategoryFilter) => void;
  setSelected: (target: SelectedPluginTarget) => void;
}) {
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
                {!isAccountFree && isCatalogPending && entry.id !== "local"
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
              {categoryEntries.find((c) => c.id === category)?.label ?? "全部"}
            </h2>
            <span className="tv-plugin-count">
              {!isAccountFree && isCatalogPending && category !== "local"
                ? "…"
                : category === "local"
                  ? localPlugins.length
                  : activeCategoryItems.length}
            </span>
          </div>
          {category !== "local" && (
            <button
              type="button"
              data-tv-focus
              aria-pressed={showManual}
              onClick={() => setShowManual((v) => !v)}
            >
              需手动配置密钥：{showManual ? "显示" : "隐藏"}
            </button>
          )}
        </div>

        {category === "local" ? (
          localPlugins.length > 0 ? (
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
            <p className="tv-muted">暂无可显示的本地内置插件。</p>
          )
        ) : activeCategoryItems.length > 0 ? (
          <>
            <div className="tv-store-grid">
              {activeCategoryItems.slice(0, visibleLimit).map((cap) => (
                <TVStoreCapabilityCard
                  key={`${cap.source}:${cap.id}`}
                  capability={cap}
                  copy={copy}
                  onSelect={(id) => setSelected({ kind: "capability", id })}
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
          !isCatalogPending && <p className="tv-muted">当前分类暂无插件。</p>
        )}
      </div>
    </div>
  );
}

export function TVPluginStoreInstalledTab({
  installedCount,
  installedFilter,
  setInstalledFilter,
  installedCapabilities,
  installedLocalPlugins,
  copy,
  setTab,
  setSelected,
}: {
  installedCount: number;
  installedFilter: InstalledSourceFilter;
  setInstalledFilter: (next: InstalledSourceFilter) => void;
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
          <h2>已安装插件</h2>
          <span className="tv-plugin-count">{installedCount}</span>
        </div>
        <div
          className="tv-store-tabs"
          role="group"
          aria-label="筛选已安装插件"
        >
          {(
            [
              ["all", `全部已装 (${installedCount})`],
              ["marketplace", `插件市场 (${installedCapabilities.length})`],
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
          <h2>还没有已安装的插件</h2>
          <p>前往精选或分类频道挑选常用插件，装好即可在大屏使用。</p>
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
          {installedFilter !== "local" &&
            installedCapabilities.map((cap) => (
              <TVStoreCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                onSelect={(id) => setSelected({ kind: "capability", id })}
              />
            ))}
          {installedFilter !== "marketplace" &&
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
  showManual,
  setShowManual,
  searchedBuiltinApps,
  searchedCapabilities,
  searchedLocalPlugins,
  copy,
  setSelected,
}: {
  search: string;
  setSearch: (next: string) => void;
  deferredSearch: string;
  showManual: boolean;
  setShowManual: (updater: (v: boolean) => boolean) => void;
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
          placeholder="输入应用名、插件名或关键词…"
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
            aria-pressed={showManual}
            onClick={() => setShowManual((v) => !v)}
          >
            需手动配置密钥：{showManual ? "显示" : "隐藏"}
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

      {searchedCapabilities.length +
        searchedLocalPlugins.length +
        (deferredSearch ? searchedBuiltinApps.length : 0) >
      0 ? (
        <div className="tv-store-grid">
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
            ? `没有与“${deferredSearch}”匹配的应用或插件。`
            : "输入关键词或点选上方热门词开始搜索。"}
        </p>
      )}
    </div>
  );
}
