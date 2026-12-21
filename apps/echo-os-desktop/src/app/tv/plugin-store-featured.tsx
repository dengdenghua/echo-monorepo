import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubPluginInfo } from "@/core/plugins/types";
import type { CinemaSourcePlugin } from "@/core/tv/cinema";
import { TVCapabilityIcon, tvCapabilityBadge } from "./plugin-shared";
import {
  TVBuiltinAppsGrid,
  TVCinemaPluginCard,
  TVStoreCapabilityCard,
  TVStoreLocalPluginCard,
} from "./plugin-store-cards";
import type {
  SelectedPluginTarget,
  StoreCategoryFilter,
  StoreTab,
  TVBuiltinAppItem,
} from "./plugin-store-types";
import { TVCinemaBrandIcon } from "./tv-cinema-brand-icon";
import {
  tvCategoryForCapability,
  tvCategoryLabel,
  tvCinemaCategoryBadge,
  type TVStoreCategoryId,
} from "./tv-store-curation";

export type TVSpotlightItem =
  | { kind: "cinema"; plugin: CinemaSourcePlugin }
  | { kind: "capability"; capability: CapabilityInfo };

export function TVPluginStoreFeaturedTab({
  spotlight,
  cinemaPlugins,
  categoryCounts,
  builtinApps,
  localPlugins,
  featuredCapabilities,
  installedCount,
  hiddenDesktopCount,
  isAccountFree,
  busy,
  copy,
  setSpotlightKey,
  setSelected,
  openCategory,
  setTab,
  onToggleCinemaPlugin,
  onInstallCapability,
}: {
  spotlight?: TVSpotlightItem;
  cinemaPlugins: readonly CinemaSourcePlugin[];
  categoryCounts: Record<TVStoreCategoryId, number>;
  builtinApps: readonly TVBuiltinAppItem[];
  localPlugins: HubPluginInfo[];
  featuredCapabilities: CapabilityInfo[];
  installedCount: number;
  hiddenDesktopCount: number;
  isAccountFree: boolean;
  busy: boolean;
  copy: ReturnType<typeof pluginStoreCopy>;
  setSpotlightKey: (key: string) => void;
  setSelected: (target: SelectedPluginTarget) => void;
  openCategory: (next: StoreCategoryFilter) => void;
  setTab: (next: StoreTab) => void;
  onToggleCinemaPlugin: (plugin: CinemaSourcePlugin) => void;
  onInstallCapability: (cap: CapabilityInfo) => void;
}) {
  const featuredCinema = cinemaPlugins.slice(0, 6);

  return (
    <>
      <div className="tv-store-bento">
        <div className="tv-store-hero">
          {spotlight?.kind === "cinema" ? (
            <>
              <div className="tv-store-hero-top">
                <TVCinemaBrandIcon
                  plugin={spotlight.plugin}
                  className="tv-store-hero-icon"
                />
                <div className="tv-store-hero-meta">
                  <span className="tv-store-hero-eyebrow">客厅大屏精选</span>
                  <h2>{spotlight.plugin.name}</h2>
                  <div className="tv-store-hero-tags">
                    <span className="tv-plugin-tag">
                      {tvCinemaCategoryBadge(spotlight.plugin)}
                    </span>
                    <span className="tv-plugin-tag">
                      {spotlight.plugin.zero_config ? "免配置即看" : "手机扫码接入"}
                    </span>
                    <span
                      className={`tv-plugin-status tv-plugin-status-${
                        spotlight.plugin.enabled ? "running" : "idle"
                      }`}
                    >
                      <span
                        className="tv-plugin-status-dot"
                        aria-hidden="true"
                      />
                      {spotlight.plugin.enabled ? "已启用" : "未启用"}
                    </span>
                  </div>
                </div>
              </div>
              {spotlight.plugin.summary && (
                <p className="tv-store-hero-desc">{spotlight.plugin.summary}</p>
              )}
              <div className="tv-actions">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  disabled={busy}
                  onClick={() => onToggleCinemaPlugin(spotlight.plugin)}
                >
                  {spotlight.plugin.enabled ? "停用该片源" : "一键启用"}
                </button>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() =>
                    setSelected({
                      kind: "cinema",
                      id: spotlight.plugin.id,
                    })
                  }
                >
                  查看详情
                </button>
              </div>
            </>
          ) : spotlight?.kind === "capability" ? (
            <>
              <div className="tv-store-hero-top">
                <TVCapabilityIcon
                  capability={spotlight.capability}
                  title={spotlight.capability.name_zh || spotlight.capability.name}
                  className="tv-store-hero-icon"
                />
                <div className="tv-store-hero-meta">
                  <span className="tv-store-hero-eyebrow">客厅 AI 精选</span>
                  <h2>
                    {spotlight.capability.name_zh || spotlight.capability.name}
                  </h2>
                  <div className="tv-store-hero-tags">
                    <span className="tv-plugin-tag">
                      {tvCategoryLabel(
                        tvCategoryForCapability(spotlight.capability),
                      )}
                    </span>
                    {(() => {
                      const badge = tvCapabilityBadge(
                        spotlight.capability,
                        copy,
                      );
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
              {(spotlight.capability.description_zh ||
                spotlight.capability.description) && (
                <p className="tv-store-hero-desc">
                  {spotlight.capability.description_zh ||
                    spotlight.capability.description}
                </p>
              )}
              <div className="tv-actions">
                {!spotlight.capability.installed ? (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-primary"
                    disabled={
                      busy || spotlight.capability.installable === false
                    }
                    onClick={() => onInstallCapability(spotlight.capability)}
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
                        id: spotlight.capability.id,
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
                      id: spotlight.capability.id,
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
                <span className="tv-store-hero-eyebrow">客厅大屏应用市场</span>
                <h2>只留大屏好用的影音、NAS 与语音技能</h2>
              </div>
              <p className="tv-store-hero-desc">
                已自动过滤办公、代码开发与复杂键鼠插件，专注客厅遥控与语音体验。
              </p>
              <div className="tv-actions">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-primary"
                  onClick={() => setTab("media")}
                >
                  浏览影音与 NAS 扩展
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
            onClick={() => openCategory("media")}
          >
            <EchoAppIcon icon="play" variant="square" />
            <span>
              <strong>影音流媒体</strong>
              <small>{categoryCounts.media} 项 · 剧场/IPTV/4K</small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-cyan"
            onClick={() => openCategory("nas")}
          >
            <EchoAppIcon icon="drive" variant="square" />
            <span>
              <strong>NAS 与云盘</strong>
              <small>{categoryCounts.nas} 项 · Emby/Jellyfin/刮削</small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-violet"
            onClick={() => openCategory("smarthome")}
          >
            <EchoAppIcon icon="pulse" variant="square" />
            <span>
              <strong>智能家居</strong>
              <small>{categoryCounts.smarthome} 项 · 米家/HA/天气早报</small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-emerald"
            onClick={() => openCategory("voice_ai")}
          >
            <EchoAppIcon icon="echo-brand" variant="square" />
            <span>
              <strong>客厅 AI 技能</strong>
              <small>{categoryCounts.voice_ai} 项 · 语音即用免登录</small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-amber"
            onClick={() =>
              builtinApps.length > 0 ? setTab("apps") : openCategory("connect")
            }
          >
            <EchoAppIcon icon="monitor" variant="square" />
            <span>
              <strong>大屏应用</strong>
              <small>
                {builtinApps.length > 0
                  ? `${builtinApps.length} 项 · 遥控点开即用`
                  : `${categoryCounts.connect} 项 · 跨屏投屏`}
              </small>
            </span>
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-store-metro-tile tv-store-metro-rose"
            onClick={() => setTab("installed")}
          >
            <EchoAppIcon icon="checklist" variant="square" />
            <span>
              <strong>我的已装</strong>
              <small>{installedCount} 项已装 · 启停管理</small>
            </span>
          </button>
        </div>
      </div>

      {hiddenDesktopCount > 0 && (
        <div className="tv-store-desktop-banner" role="note">
          <span>
            已为大屏自动过滤 <strong>{hiddenDesktopCount}</strong>{" "}
            项桌面办公/开发类插件，仅展示适合遥控与语音的客厅扩展。
          </span>
          <button
            type="button"
            data-tv-focus
            onClick={() => openCategory("desktop_extra")}
          >
            查看全部桌面能力
          </button>
        </div>
      )}

      {featuredCinema.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>影音与 NAS 精选</h2>
              <span className="tv-plugin-count">{cinemaPlugins.length}</span>
            </div>
            <button
              type="button"
              data-tv-focus
              onClick={() => setTab("media")}
            >
              查看全部
            </button>
          </div>
          <div className="tv-store-grid">
            {featuredCinema.map((plugin) => (
              <TVCinemaPluginCard
                key={plugin.id}
                plugin={plugin}
                onSpotlight={setSpotlightKey}
                onSelect={(id) => setSelected({ kind: "cinema", id })}
              />
            ))}
          </div>
        </div>
      )}

      {!isAccountFree && featuredCapabilities.length > 0 && (
        <div className="tv-store-section">
          <div className="tv-store-section-head">
            <div className="tv-store-section-title">
              <h2>客厅 AI 技能精选</h2>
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
                onSpotlight={setSpotlightKey}
                onSelect={(id) => setSelected({ kind: "capability", id })}
              />
            ))}
          </div>
        </div>
      )}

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
