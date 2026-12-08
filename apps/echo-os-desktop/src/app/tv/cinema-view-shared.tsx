import { useEffect, useState } from "react";
import { Film, Tv } from "lucide-react";
import {
  formatCinemaTime,
  resolveCinemaUrl,
  type CinemaCatalog,
  type CinemaEpisode,
  type CinemaItem,
} from "@/core/tv/cinema";

export type CinemaFilter =
  | "all"
  | "continue"
  | "favorites"
  | "movie"
  | "series"
  | "emby"
  | "webdav"
  | "plugin"
  | "iptv"
  | "stremio";

export type CinemaSort = "default" | "rating" | "year" | "title";

export type TVCinemaViewProps = {
  section?: "library" | "search";
  catalog: CinemaCatalog;
  loading: boolean;
  error: string | null;
  partial?: boolean;
  resumeMessage?: string;
  returnToDesktop?: boolean;
  onReturnToDesktop?: () => void;
  query: string;
  onQueryChange: (next: string) => void;
  filter: CinemaFilter;
  onFilterChange: (next: CinemaFilter) => void;
  onPlay: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onOpenSettings: () => void;
  onRefresh?: () => void;
  onOpenFile?: () => void;
  onAskEcho: (prompt: string) => void;
  onCatalogRefresh?: () => void;
  frames?: ReadonlyMap<string, string>;
  kidsMode?: boolean;
};

export function SourceBadgeLabel(kind: CinemaItem["source_kind"]): string {
  if (kind === "emby") return "Emby";
  if (kind === "jellyfin") return "Jellyfin";
  if (kind === "webdav") return "WebDAV";
  if (kind === "plugin") return "开源影院";
  if (kind === "iptv") return "IPTV 直播";
  if (kind === "stremio") return "Stremio";
  if (kind === "channel") return "正版频道";
  return "本地 NAS";
}

export function parseStremioRef(item: CinemaItem): { type: "movie" | "series"; id: string } {
  const raw = item.remote_item_id || item.id;
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0) {
    const prefix = raw.slice(0, colonIdx);
    const rest = raw.slice(colonIdx + 1);
    if (prefix === "movie" || prefix === "series") {
      return { type: prefix, id: rest };
    }
  }
  return { type: item.media_type, id: raw };
}

export function openExternalStreamUrl(url: string) {
  if (typeof window !== "undefined" && window.echo?.isElectron && window.echo.app?.openExternal) {
    void window.echo.app.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function resolveStillFallback(
  item: CinemaItem,
  frames?: ReadonlyMap<string, string>,
): string | null {
  if (!frames || !item.stream_url) return null;
  const resolved = resolveCinemaUrl(item.stream_url);
  return frames.get(item.stream_url) ?? (resolved ? frames.get(resolved) : undefined) ?? null;
}

export function PosterArtwork({
  item,
  posterUrl,
}: {
  item: CinemaItem;
  posterUrl: string | null;
}) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setBroken(false);
    setLoaded(false);
  }, [posterUrl]);

  if (posterUrl && !broken) {
    return (
      <>
        {!loaded && <span className="tv-poster-skeleton" aria-hidden="true" />}
        <img
          src={posterUrl}
          alt={item.title}
          loading="lazy"
          className={loaded ? "tv-poster-img is-loaded" : "tv-poster-img"}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
        />
      </>
    );
  }

  return (
    <div className="tv-poster-fallback">
      <div style={{ display: "flex", flexDirection: "column", gap: "0.45em", marginTop: "auto" }}>
        {item.media_type === "series" ? (
          <Tv size={28} strokeWidth={1.6} style={{ opacity: 0.78 }} />
        ) : (
          <Film size={28} strokeWidth={1.6} style={{ opacity: 0.78 }} />
        )}
        {item.badges.length > 1 && (
          <div className="tv-cinema-badges">
            {item.badges.slice(1, 3).map((b) => (
              <span
                key={b}
                className={`tv-cinema-badge ${b === "Dolby Vision" || b === "Atmos" ? "tv-cinema-badge-dolby" : ""}`}
              >
                {b}
              </span>
            ))}
          </div>
        )}
        {(item.year || item.runtime_minutes) && (
          <div className="tv-poster-sub">
            {[item.year, item.runtime_minutes ? `${item.runtime_minutes} 分钟` : null]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}

export function ContinueCard({
  item,
  frames,
  onSelect,
}: {
  item: CinemaItem;
  frames?: ReadonlyMap<string, string>;
  onSelect: () => void;
}) {
  const pct =
    item.duration_seconds > 0
      ? Math.min(100, Math.round((item.resume_seconds / item.duration_seconds) * 100))
      : 0;
  const imgUrl =
    resolveCinemaUrl(item.backdrop_url ?? item.poster_url) ?? resolveStillFallback(item, frames);
  return (
    <button
      type="button"
      data-tv-focus
      className="tv-media-card"
      onClick={onSelect}
    >
      <div className="tv-media-art">
        {imgUrl ? (
          <img
            src={imgUrl}
            alt=""
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <Film className="tv-media-fallback" />
        )}
        <span className="tv-media-progress" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </span>
      </div>
      <strong className="tv-media-title">{item.title}</strong>
      <span className="tv-media-sub">
        继续播放 · {formatCinemaTime(item.resume_seconds)} /{" "}
        {formatCinemaTime(item.duration_seconds)}
      </span>
    </button>
  );
}
