import { useEffect, useState, type CSSProperties } from "react";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { resolveCinemaUrl, type CinemaSourcePlugin } from "@/core/tv/cinema";
import { tvCinemaPluginIcon } from "./tv-store-curation";

export interface CinemaBrandIconAsset {
  src: string;
  fit: "cover" | "contain";
  bg?: string;
}

/**
 * Official brand logos stored under `public/brands/cinema/` for all 33 built-in
 * Echo OS TV streaming, NAS, cloud drive, and metadata scraper plugins.
 */
export const CINEMA_BRAND_ICON_ASSETS: Readonly<
  Record<string, CinemaBrandIconAsset>
> = {
  open_cinema: { src: "/brands/cinema/open_cinema.svg", fit: "contain", bg: "#EA7600" },
  iqiyi: { src: "/brands/cinema/iqiyi.png", fit: "cover" },
  tencent_video: { src: "/brands/cinema/tencent_video.png", fit: "cover" },
  youku: { src: "/brands/cinema/youku.png", fit: "cover" },
  mgtv: { src: "/brands/cinema/mgtv.png", fit: "cover" },
  bilibili: { src: "/brands/cinema/bilibili.png", fit: "cover" },
  cctv: { src: "/brands/cinema/cctv.png", fit: "cover" },
  netflix: { src: "/brands/cinema/netflix.png", fit: "cover" },
  youtube: { src: "/brands/cinema/youtube.png", fit: "cover" },
  disney_plus: { src: "/brands/cinema/disney_plus.png", fit: "cover" },
  apple_tv_plus: { src: "/brands/cinema/apple_tv_plus.png", fit: "cover" },
  prime_video: { src: "/brands/cinema/prime_video.png", fit: "cover" },
  crunchyroll: { src: "/brands/cinema/crunchyroll.png", fit: "cover" },
  max_hbo: { src: "/brands/cinema/max_hbo.png", fit: "cover" },
  tubi: { src: "/brands/cinema/tubi.png", fit: "cover" },
  iptv_m3u: { src: "/brands/cinema/iptv_m3u.svg", fit: "contain", bg: "#17B2E7" },
  stremio_addon: { src: "/brands/cinema/stremio_addon.svg", fit: "contain", bg: "#7B5BF5" },
  jellyfin: { src: "/brands/cinema/jellyfin.png", fit: "cover" },
  emby: { src: "/brands/cinema/emby.svg", fit: "contain", bg: "#52B54B" },
  plex: { src: "/brands/cinema/plex.png", fit: "cover" },
  nas_media: { src: "/brands/cinema/nas_media.png", fit: "cover" },
  alist: { src: "/brands/cinema/alist.svg", fit: "contain", bg: "#0EA5E9" },
  aliyun_pan: { src: "/brands/cinema/aliyun_pan.png", fit: "cover" },
  quark_pan: { src: "/brands/cinema/quark_pan.png", fit: "cover" },
  pan_115: { src: "/brands/cinema/pan_115.png", fit: "cover" },
  baidu_pan: { src: "/brands/cinema/baidu_pan.svg", fit: "contain", bg: "#2932E1" },
  pan_123: { src: "/brands/cinema/pan_123.png", fit: "cover" },
  pikpak: { src: "/brands/cinema/pikpak.svg", fit: "contain", bg: "#06B6D4" },
  google_drive: { src: "/brands/cinema/google_drive.svg", fit: "contain", bg: "#1A73E8" },
  onedrive: { src: "/brands/cinema/onedrive.png", fit: "cover" },
  webdav_nas: { src: "/brands/cinema/webdav_nas.svg", fit: "contain", bg: "#0082C9" },
  tvmaze_scraper: { src: "/brands/cinema/tvmaze_scraper.svg", fit: "contain", bg: "#ED1C24" },
  tmdb_scraper: { src: "/brands/cinema/tmdb_scraper.svg", fit: "contain", bg: "#01B4E4" },
};

export function TVCinemaBrandIcon({
  plugin,
  className = "",
}: {
  plugin: Pick<CinemaSourcePlugin, "id" | "art_url" | "category">;
  className?: string;
}) {
  const staticAsset = CINEMA_BRAND_ICON_ASSETS[plugin.id];
  const fallbackArtUrl = plugin.art_url ? resolveCinemaUrl(plugin.art_url) : "";
  const primaryUrl = staticAsset?.src ?? fallbackArtUrl;

  const [stage, setStage] = useState<"primary" | "artwork" | "fallback">(
    primaryUrl ? "primary" : "fallback",
  );

  useEffect(() => {
    setStage(primaryUrl ? "primary" : "fallback");
  }, [primaryUrl]);

  const activeUrl =
    stage === "primary"
      ? primaryUrl
      : stage === "artwork"
        ? fallbackArtUrl
        : "";
  const fit = stage === "primary" && staticAsset ? staticAsset.fit : "cover";
  const plateStyle: CSSProperties | undefined =
    stage === "primary" && staticAsset?.bg
      ? { backgroundColor: staticAsset.bg }
      : undefined;

  return (
    <span
      className={`${className} tv-store-cinema-icon`.trim()}
      data-brand-icon={plugin.id}
      style={plateStyle}
      aria-hidden="true"
    >
      {activeUrl ? (
        <img
          src={activeUrl}
          alt=""
          loading="lazy"
          className={
            fit === "contain"
              ? "tv-store-cinema-icon-img tv-store-cinema-icon-img--contain"
              : "tv-store-cinema-icon-img tv-store-cinema-icon-img--cover"
          }
          onError={() => {
            if (stage === "primary" && fallbackArtUrl && fallbackArtUrl !== primaryUrl) {
              setStage("artwork");
            } else {
              setStage("fallback");
            }
          }}
        />
      ) : (
        <EchoAppIcon
          icon={tvCinemaPluginIcon(plugin as CinemaSourcePlugin)}
          variant="square"
        />
      )}
    </span>
  );
}
