import { useRef, type CSSProperties, type ReactNode } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Heart,
  KeyRound,
  Server,
  Share2,
  Sparkles,
  Trash2,
  Tv,
  Wand2,
  X,
} from "lucide-react";
import {
  buildPluginShareManifest,
  encodeCinemaPluginShareCode,
  resolveCinemaUrl,
  type CinemaPluginCategory,
  type CinemaSourcePlugin,
} from "@/core/tv/cinema";
import {
  TMDB_API_SETTINGS_URL,
  downloadPluginJsonFile,
  getPluginAccent,
  openExternalUrl,
  originBadgeText,
} from "./cinema-sources-catalog";

export function PluginIcon({ category }: { category: CinemaPluginCategory }) {
  if (category === "streaming") return <Tv size={18} />;
  if (category === "instant") return <Sparkles size={18} />;
  if (category === "server") return <Server size={18} />;
  if (category === "cloud") return <Cloud size={18} />;
  if (category === "open") return <Globe size={18} />;
  return <Wand2 size={18} />;
}

export function PluginShelfRow({
  title,
  count,
  onSeeAll,
  children,
}: {
  title: string;
  count: number;
  onSeeAll: () => void;
  children: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const scrollByDirection = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: direction * 640, behavior: "smooth" });
    } else {
      el.scrollLeft += direction * 640;
    }
  };

  return (
    <section className="tv-plugin-shelf" aria-label={title}>
      <div className="tv-plugin-shelf-head">
        <div className="tv-plugin-shelf-title-row">
          <h4 className="tv-plugin-shelf-title">{title}</h4>
          <span className="tv-cinema-badge tv-shelf-count-badge" aria-hidden="true">
            {count}
          </span>
        </div>
        <div className="tv-plugin-shelf-controls">
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-arrow-btn"
            aria-label={`${title} 向左滚动`}
            onClick={() => scrollByDirection(-1)}
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-arrow-btn"
            aria-label={`${title} 向右滚动`}
            onClick={() => scrollByDirection(1)}
          >
            <ChevronRight size={15} />
          </button>
          <button
            type="button"
            data-tv-focus
            className="tv-shelf-more-btn"
            aria-label={`展开全部 ${title}`}
            onClick={onSeeAll}
          >
            展开全部
          </button>
        </div>
      </div>
      <div ref={trackRef} className="tv-plugin-shelf-track">
        {children}
      </div>
    </section>
  );
}

export function PluginCard({
  plugin,
  starState,
  hasTmdbApiKey,
  busy,
  onToggleStar,
  onShare,
  onOpenTmdbConfig,
  onOneClickZeroConfig,
  onOpenConnect,
  onRequestDelete,
}: {
  plugin: CinemaSourcePlugin;
  starState: { starred: boolean; count: number };
  hasTmdbApiKey: boolean;
  busy: boolean;
  onToggleStar: (plugin: CinemaSourcePlugin) => void;
  onShare: (plugin: CinemaSourcePlugin) => void;
  onOpenTmdbConfig: () => void;
  onOneClickZeroConfig: (plugin: CinemaSourcePlugin) => void;
  onOpenConnect: (plugin: CinemaSourcePlugin) => void;
  onRequestDelete: (plugin: CinemaSourcePlugin) => void;
}) {
  const accent = getPluginAccent(plugin);
  const rawArt = plugin.art_url || `/api/appliance/cinema/channel-art/${plugin.id}`;
  const coverUrl = resolveCinemaUrl(
    rawArt.includes("/api/appliance/cinema/channel-art/") && !rawArt.includes("?")
      ? `${rawArt}?v=2`
      : rawArt,
  );

  return (
    <div
      className="tv-plugin-card"
      data-enabled={plugin.enabled ? "true" : undefined}
      style={{ "--plugin-accent": accent } as CSSProperties}
    >
      <div className="tv-plugin-card-cover">
        <div className="tv-plugin-cover-fallback" aria-hidden="true">
          <PluginIcon category={plugin.category} />
        </div>
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            className="tv-plugin-cover-img"
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
          />
        )}
        <div className="tv-plugin-cover-scrim" aria-hidden="true" />
        <div className="tv-plugin-cover-top">
          <div className="tv-plugin-cover-badges">
            {plugin.enabled && <span className="tv-plugin-live-pill">已启用</span>}
            {originBadgeText(plugin) && (
              <span className="tv-plugin-origin-pill">{originBadgeText(plugin)}</span>
            )}
          </div>
          <div className="tv-plugin-cover-actions">
            <button
              type="button"
              data-tv-focus
              className="tv-plugin-icon-btn"
              aria-label={`收藏插件 ${plugin.name}`}
              aria-pressed={starState.starred}
              onClick={() => onToggleStar(plugin)}
            >
              <Heart
                size={13}
                fill={starState.starred ? "currentColor" : "none"}
              />
              {starState.count > 0 && <span>{starState.count}</span>}
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-plugin-icon-btn"
              aria-label={`分享插件 ${plugin.name}`}
              onClick={() => onShare(plugin)}
            >
              <Share2 size={13} />
            </button>
          </div>
        </div>
      </div>

      <div className="tv-plugin-card-body">
        <strong className="tv-plugin-card-title" title={plugin.summary}>
          {plugin.name}
        </strong>

        <div className="tv-plugin-card-foot">
          {plugin.id === "tmdb_scraper" ? (
            <>
              <button
                type="button"
                data-tv-focus
                onClick={() => openExternalUrl(TMDB_API_SETTINGS_URL)}
              >
                <ExternalLink size={14} /> 申请个人 Key
              </button>
              <button
                type="button"
                data-tv-focus
                className={hasTmdbApiKey ? undefined : "tv-primary"}
                onClick={onOpenTmdbConfig}
              >
                <KeyRound size={14} />
                {hasTmdbApiKey ? "管理 TMDB Key" : "填写 Key"}
              </button>
            </>
          ) : plugin.zero_config ? (
            <button
              type="button"
              data-tv-focus
              className={plugin.enabled ? undefined : "tv-primary"}
              disabled={busy}
              title={plugin.enabled ? "点击关闭" : "一键启用"}
              onClick={() => onOneClickZeroConfig(plugin)}
            >
              {plugin.enabled ? (
                <>
                  <CheckCircle2 size={14} /> 已启用
                </>
              ) : (
                "一键启用"
              )}
            </button>
          ) : (
            <button
              type="button"
              data-tv-focus
              onClick={() => onOpenConnect(plugin)}
            >
              {plugin.connected_count > 0
                ? `已接入 (${plugin.connected_count})`
                : "选择接入"}
            </button>
          )}
          {plugin.is_custom && (
            <button
              type="button"
              data-tv-focus
              aria-label={`删除插件 ${plugin.name}`}
              disabled={busy}
              onClick={() => onRequestDelete(plugin)}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PluginShareInlinePanel({
  plugin,
  shareNote,
  onClose,
  copyTextSafely,
}: {
  plugin: CinemaSourcePlugin;
  shareNote: string | null;
  onClose: () => void;
  copyTextSafely: (text: string, notice: string) => Promise<void>;
}) {
  return (
    <div
      className="tv-share-panel"
      role="region"
      aria-label={`分享插件 ${plugin.name}`}
    >
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <div>
          <strong>
            <Share2 size={14} style={{ marginRight: "0.35em" }} />
            分享「{plugin.name}」插件包
          </strong>
          <div className="tv-setting-hint">
            已剔除密码与密钥 · 可安全分享给好友（支持 <code>echo-cinema://v1/</code> 分享码或 .json 文件）
          </div>
        </div>
        <button
          type="button"
          data-tv-focus
          aria-label="关闭分享面板"
          onClick={onClose}
        >
          <X size={14} /> 关闭
        </button>
      </div>
      <code className="tv-share-code-box">
        {plugin.share_code || encodeCinemaPluginShareCode(plugin)}
      </code>
      <div className="tv-cinema-actions" style={{ marginTop: "0.5em" }}>
        <button
          type="button"
          data-tv-focus
          className="tv-primary"
          onClick={() =>
            void copyTextSafely(
              plugin.share_code || encodeCinemaPluginShareCode(plugin),
              `已复制「${plugin.name}」分享码`,
            )
          }
        >
          <Copy size={14} /> 复制分享码
        </button>
        <button
          type="button"
          data-tv-focus
          onClick={() => downloadPluginJsonFile(plugin)}
        >
          <Download size={14} /> 导出 .json 插件包
        </button>
        <button
          type="button"
          data-tv-focus
          onClick={() =>
            void copyTextSafely(
              JSON.stringify(buildPluginShareManifest(plugin), null, 2),
              `已复制「${plugin.name}」JSON 清单`,
            )
          }
        >
          <Copy size={14} /> 复制 JSON
        </button>
      </div>
      {shareNote && (
        <p className="tv-setting-hint" role="status" style={{ marginTop: "0.4em", color: "#9dd7ff" }}>
          {shareNote}
        </p>
      )}
    </div>
  );
}
