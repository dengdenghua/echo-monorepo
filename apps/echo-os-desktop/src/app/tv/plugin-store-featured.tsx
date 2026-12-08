import {
  Briefcase,
  Code2,
  Grid2X2,
  PackageCheck,
  Palette,
  Puzzle,
} from "lucide-react";
import {
  DEFAULT_TYPE_META,
  TYPE_META,
  type CapabilityCategoryId,
} from "@/components/store/capability-categories";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubPluginInfo } from "@/core/plugins/types";
import { TVCapabilityIcon, tvCapabilityBadge } from "./plugin-shared";
import {
  TVBuiltinAppsGrid,
  TVStoreCapabilityCard,
  TVStoreLocalPluginCard,
} from "./plugin-store-cards";
import type {
  SelectedPluginTarget,
  StoreCategoryFilter,
  StoreTab,
  TVBuiltinAppItem,
} from "./plugin-store-types";

export function TVPluginStoreFeaturedTab({
  spotlightCap,
  allCapabilities,
  categoryBuckets,
  builtinApps,
  localPlugins,
  featuredCapabilities,
  installedCount,
  isAccountFree,
  busy,
  copy,
  setSpotlightId,
  setSelected,
  openCategory,
  setTab,
  onInstallCapability,
}: {
  spotlightCap?: CapabilityInfo;
  allCapabilities: CapabilityInfo[];
  categoryBuckets: Record<
    Exclude<CapabilityCategoryId, "installed">,
    CapabilityInfo[]
  >;
  builtinApps: readonly TVBuiltinAppItem[];
  localPlugins: HubPluginInfo[];
  featuredCapabilities: CapabilityInfo[];
  installedCount: number;
  isAccountFree: boolean;
  busy: boolean;
  copy: ReturnType<typeof pluginStoreCopy>;
  setSpotlightId: (id: string) => void;
  setSelected: (target: SelectedPluginTarget) => void;
  openCategory: (next: StoreCategoryFilter) => void;
  setTab: (next: StoreTab) => void;
  onInstallCapability: (cap: CapabilityInfo) => void;
}) {
  return (
    <>
      <div className="tv-store-bento">
        <div className="tv-store-hero">
          {spotlightCap ? (
            <>
              <div className="tv-store-hero-top">
                <TVCapabilityIcon
                  capability={spotlightCap}
                  title={spotlightCap.name_zh || spotlightCap.name}
                  className="tv-store-hero-icon"
                />
                <div className="tv-store-hero-meta">
                  <span className="tv-store-hero-eyebrow">精选推荐</span>
                  <h2>
                    {spotlightCap.name_zh || spotlightCap.name}
                    {spotlightCap.version ? ` · v${spotlightCap.version}` : ""}
                  </h2>
                  <div className="tv-store-hero-tags">
                    <span className="tv-plugin-tag">
                      {(TYPE_META[spotlightCap.type] ?? DEFAULT_TYPE_META).label}
                    </span>
                    {spotlightCap.author && (
                      <span className="tv-plugin-tag">
                        来自 {spotlightCap.author}
                      </span>
                    )}
                    {(() => {
                      const badge = tvCapabilityBadge(spotlightCap, copy);
                      return (
                        <span
                          className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
                        >
                          <span
                            className="tv-plugin-status-dot"
                            aria-hidden="true"
                          />
                          {badge.label}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              </div>
              {(spotlightCap.description_zh || spotlightCap.description) && (
                <p className="tv-store-hero-desc">
                  {spotlightCap.description_zh || spotlightCap.description}
                </p>
              )}
              <div className="tv-actions">
                {!spotlightCap.installed ? (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-primary"
                    disabled={busy || spotlightCap.installable === false}
                    onClick={() => onInstallCapability(spotlightCap)}
                  >
                    立即安装
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-primary"
                    onClick={() =>
                      setSelected({
                        kind: "capability",
                        id: spotlightCap.id,
                      })
                    }
                  >
                    管理 / 查看详情
                  </button>
                )}
                <button
                  type="button"
                  data-tv-focus
                  onClick={() =>
                    setSelected({
                      kind: "capability",
                      id: spotlightCap.id,
                    })
                  }
                >
                  查看详情
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="tv-store-hero-meta">
                <span className="tv-store-hero-eyebrow">
                  {copy.sectionTitle}
                </span>
                <h2>按需扩展大屏与智能体工具</h2>
              </div>
              <p className="tv-store-hero-desc">{copy.sectionHint}</p>
              <div className="tv-actions">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  onClick={() => openCategory("local")}
                >
                  浏览本地内置插件
                </button>
              </div>
            </>
          )}
        </div>

        <div className="tv-store-metro" aria-label="快捷分类入口">
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-blue"
            onClick={() => openCategory("all")}
          >
            <Grid2X2 aria-hidden="true" />
            <span>
              <strong>全部插件</strong>
              <small>{allCapabilities.length} 项完整目录</small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-cyan"
            onClick={() => openCategory("productivity")}
          >
            <Briefcase aria-hidden="true" />
            <span>
              <strong>效率办公</strong>
              <small>
                {categoryBuckets.productivity.length} 项 · 飞书/钉钉/文档
              </small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-violet"
            onClick={() => openCategory("creative")}
          >
            <Palette aria-hidden="true" />
            <span>
              <strong>创意设计</strong>
              <small>
                {categoryBuckets.creative.length} 项 · Figma/Canva/创作
              </small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-emerald"
            onClick={() => openCategory("developer")}
          >
            <Code2 aria-hidden="true" />
            <span>
              <strong>开发工具</strong>
              <small>
                {categoryBuckets.developer.length} 项 · GitHub/Linear/云
              </small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-amber"
            onClick={() =>
              builtinApps.length > 0 ? setTab("apps") : openCategory("local")
            }
          >
            <Puzzle aria-hidden="true" />
            <span>
              {builtinApps.length > 0 ? (
                <>
                  <strong>大屏应用</strong>
                  <small>{builtinApps.length} 项 · 点开即用</small>
                </>
              ) : (
                <>
                  <strong>本地内置</strong>
                  <small>
                    {localPlugins.length} 项 · 剪辑/ComfyUI/3D
                  </small>
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-rose"
            onClick={() => setTab("installed")}
          >
            <PackageCheck aria-hidden="true" />
            <span>
              <strong>我的已装</strong>
              <small>{installedCount} 项已装 · 启停管理</small>
            </span>
          </button>
        </div>
      </div>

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

      {!isAccountFree && featuredCapabilities.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>热门精选</h2>
              <span className="tv-plugin-count">
                {featuredCapabilities.length}
              </span>
            </div>
          </div>
          <div className="tv-store-grid">
            {featuredCapabilities.map((cap) => (
              <TVStoreCapabilityCard
                key={`${cap.source}:${cap.id}`}
                capability={cap}
                copy={copy}
                onSpotlight={setSpotlightId}
                onSelect={(id) => setSelected({ kind: "capability", id })}
              />
            ))}
          </div>
        </div>
      )}

      {localPlugins.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>{copy.sectionTitle}</h2>
              <span className="tv-plugin-count">{localPlugins.length}</span>
            </div>
          </div>
          <p className="tv-muted">{copy.sectionHint}</p>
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
        </div>
      )}
    </>
  );
}
