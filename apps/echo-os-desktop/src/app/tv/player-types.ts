import type { CinemaSubtitle } from "@/core/tv/cinema";
import {
  extractTVFrameSnapshot,
  uploadTVFrameSnapshot,
  type TVCapturedFrame,
} from "@/core/tv/tv-os";

export type TVMedia = {
  id: string;
  title: string;
  url: string;
  fallbackStreamUrl?: string | null;
  isLive?: boolean;
  subtitles?: CinemaSubtitle[];
  nextEpisode?: TVMedia | null;
  episodes?: TVMedia[];
  seriesTitle?: string;
  episodeLabel?: string;
  sourceId?: string;
  remoteItemId?: string;
  resumePosition?: number;
  agentPrompt?: string;
  badges?: string[];
};

export interface TVPlayerController {
  pause: () => void;
  resume: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (positionSeconds: number) => void;
  setMuted: (muted: boolean) => void;
  setDucking: (ducked: boolean) => void;
  setRate: (rate: number) => void;
  cycleSubtitle: () => void;
  cycleSubSize: () => void;
  adjustSubtitleDelay: (deltaSeconds: number) => void;
  cycleAspect: () => void;
  cycleAudioTrack: () => void;
  skipIntro: () => void;
  captureXRay: () => Promise<void>;
  nextEpisode: () => void;
  openNativeMpv: () => Promise<boolean>;
  close: () => void;
}

export interface ExperimentalAudioTrackList {
  length: number;
  [index: number]:
    | { enabled: boolean; label?: string; language?: string }
    | undefined;
}

export function isHlsStreamUrl(url: string): boolean {
  if (
    /\.m3u8(?:$|[?#&])/i.test(url) ||
    url.includes("/api/appliance/cinema/proxy/iptv/")
  ) {
    return true;
  }
  try {
    const parsed = new URL(url, "http://localhost");
    const target = parsed.searchParams.get("url") ?? "";
    const decoded = decodeURIComponent(target);
    return (
      /\.m3u8(?:$|[?#&])/i.test(target) || /\.m3u8(?:$|[?#&])/i.test(decoded)
    );
  } catch {
    return false;
  }
}

export function resolveAbsoluteMediaUrl(rawUrl: string): string {
  if (!rawUrl.startsWith("/")) return rawUrl;
  if (typeof window === "undefined") return rawUrl;
  try {
    return new URL(rawUrl, window.location.origin).href;
  } catch {
    return rawUrl;
  }
}

export function isLoopbackHttpUrl(absUrl: string): boolean {
  try {
    const parsed = new URL(absUrl);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export const ASPECT_MODES = [
  { id: "contain", label: "适应" },
  { id: "cover", label: "铺满" },
  { id: "fill", label: "拉伸" },
] as const;

export const SUBTITLE_SIZES = [
  { id: "sm", label: "小" },
  { id: "md", label: "中" },
  { id: "lg", label: "大" },
] as const;

export const HUD_HIDE_MS = 3500;
export const TOAST_MS = 1100;

export function timeLabel(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

export function resolveNextPlayerMedia(
  prev: TVMedia | null,
  next: TVMedia,
): TVMedia {
  const eps = next.episodes ?? prev?.episodes;
  if (!eps) return next;
  const nextIdx = eps.findIndex((ep) => ep.id === next.id);
  const nextEp =
    nextIdx >= 0 && nextIdx + 1 < eps.length ? eps[nextIdx + 1]! : null;
  return {
    ...next,
    episodes: eps,
    nextEpisode: next.nextEpisode ?? nextEp,
  };
}

export async function capturePlayerXRayFrame({
  videoEl,
  mediaTitle,
  activeUrl,
  pos,
  nativeMpvActive,
  useStyledAss,
  activeAssCue,
}: {
  videoEl: HTMLVideoElement | null;
  mediaTitle: string;
  activeUrl: string;
  pos: number;
  nativeMpvActive: boolean;
  useStyledAss: boolean;
  activeAssCue: string;
}): Promise<TVCapturedFrame> {
  let subtitleCue = useStyledAss ? activeAssCue.trim() : "";
  if (!subtitleCue) {
    try {
      const tracks = videoEl?.textTracks;
      if (tracks) {
        for (let i = 0; i < tracks.length; i += 1) {
          const track = tracks[i] as TextTrack & {
            activeCues?: TextTrackCueList | null;
          };
          const activeCue = track?.activeCues?.[0] as
            | (TextTrackCue & { text?: string })
            | undefined;
          if (activeCue?.text) {
            subtitleCue = activeCue.text.trim();
            break;
          }
        }
      }
    } catch {
      subtitleCue = "";
    }
  }

  let dataUrl = "";
  if (nativeMpvActive && window.echo?.nativePlayer?.screenshot) {
    const mpvShot = await window.echo.nativePlayer
      .screenshot()
      .catch(() => null);
    if (mpvShot?.ok && mpvShot.dataUrl) {
      dataUrl = mpvShot.dataUrl;
    }
  }

  if (!dataUrl) {
    try {
      if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        const targetWidth = Math.min(1280, videoEl.videoWidth);
        const targetHeight = Math.max(
          1,
          Math.round((videoEl.videoHeight / videoEl.videoWidth) * targetWidth),
        );
        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
          dataUrl = canvas.toDataURL("image/jpeg", 0.84);
        }
      }
    } catch {
      dataUrl = "";
    }
  }

  let frame: TVCapturedFrame = {
    previewUrl: dataUrl,
    mediaTitle,
    positionSeconds: Math.max(0, Math.round(pos)),
    ...(subtitleCue ? { subtitleCue } : {}),
  };

  if (dataUrl.startsWith("data:image/")) {
    try {
      const uploaded = await uploadTVFrameSnapshot({
        data_url: dataUrl,
        media_title: mediaTitle,
        position_seconds: pos,
        subtitle_cue: subtitleCue,
      });
      if (uploaded?.ok && uploaded.snapshot) {
        frame = {
          id: uploaded.snapshot.id,
          path: uploaded.snapshot.path,
          previewUrl: dataUrl || uploaded.snapshot.preview_url,
          mediaTitle,
          positionSeconds: Math.max(0, Math.round(pos)),
          ...(subtitleCue ? { subtitleCue } : {}),
        };
      }
    } catch {
      // Keep local preview fallback if snapshot persistence is unavailable.
    }
  } else if (activeUrl) {
    try {
      const extracted = await extractTVFrameSnapshot({
        media_url: activeUrl,
        media_title: mediaTitle,
        position_seconds: pos,
        subtitle_cue: subtitleCue,
      });
      if (extracted?.ok && extracted.snapshot) {
        frame = {
          id: extracted.snapshot.id,
          path: extracted.snapshot.path,
          previewUrl:
            extracted.snapshot.data_url || extracted.snapshot.preview_url,
          mediaTitle,
          positionSeconds: Math.max(0, Math.round(pos)),
          ...(subtitleCue ? { subtitleCue } : {}),
        };
      }
    } catch {
      // Ignore when server-side ffmpeg fallback is unavailable.
    }
  }

  return frame;
}
