import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Cpu,
  Lightbulb,
  ListVideo,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ScanEye,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { authHeaders } from "@/core/auth/api";
import { saveCinemaProgress, type CinemaSubtitle } from "@/core/tv/cinema";
import { isRemoteBack } from "@/core/tv/navigation";
import {
  createBrowserPlayback,
  loadTrackedVideo,
  type PlaybackAdapter,
  type PlaybackState,
} from "@/core/tv/playback";
import type { TVAmbienceMode } from "@/core/tv/preferences";
import {
  extractTVFrameSnapshot,
  uploadTVFrameSnapshot,
  type TVCapturedFrame,
} from "@/core/tv/tv-os";
import { TVAssSubtitleOverlay } from "./ass-overlay";
import { useTVDialogFocus } from "./use-tv-focus";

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

interface ExperimentalAudioTrackList {
  length: number;
  [index: number]: { enabled: boolean; label?: string; language?: string } | undefined;
}

function isHlsStreamUrl(url: string): boolean {
  if (/\.m3u8(?:$|[?#&])/i.test(url) || url.includes("/api/appliance/cinema/proxy/iptv/")) {
    return true;
  }
  try {
    const parsed = new URL(url, "http://localhost");
    const target = parsed.searchParams.get("url") ?? "";
    const decoded = decodeURIComponent(target);
    return /\.m3u8(?:$|[?#&])/i.test(target) || /\.m3u8(?:$|[?#&])/i.test(decoded);
  } catch {
    return false;
  }
}

function resolveAbsoluteMediaUrl(rawUrl: string): string {
  if (!rawUrl.startsWith("/")) return rawUrl;
  if (typeof window === "undefined") return rawUrl;
  try {
    return new URL(rawUrl, window.location.origin).href;
  } catch {
    return rawUrl;
  }
}

function isLoopbackHttpUrl(absUrl: string): boolean {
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

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
const ASPECT_MODES = [
  { id: "contain", label: "适应" },
  { id: "cover", label: "铺满" },
  { id: "fill", label: "拉伸" },
] as const;
const SUBTITLE_SIZES = [
  { id: "sm", label: "小" },
  { id: "md", label: "中" },
  { id: "lg", label: "大" },
] as const;
const HUD_HIDE_MS = 3500;
const TOAST_MS = 1100;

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

export function TVPlayer({
  media,
  actor,
  onClose,
  onAgent,
  onSelectMedia,
  onRegisterController,
  onXRayCapture,
  onTriggerCinemaScene,
  onOpenPictureSettings,
  onPlaybackStateChange,
  ambience = "normal",
  preferNativePlayer = false,
  covered,
}: {
  media: TVMedia;
  actor: string;
  onClose: () => void;
  onAgent: (prompt?: string) => void;
  onSelectMedia?: (next: TVMedia) => void;
  onRegisterController?: (controller: TVPlayerController | null) => void;
  onXRayCapture?: (frame: TVCapturedFrame) => void;
  onTriggerCinemaScene?: () => void;
  onOpenPictureSettings?: () => void;
  onPlaybackStateChange?: (status: "playing" | "paused" | "ended") => void;
  ambience?: TVAmbienceMode;
  preferNativePlayer?: boolean;
  covered: boolean;
}) {
  const root = useRef<HTMLDivElement>(null),
    video = useRef<HTMLVideoElement>(null),
    adapter = useRef<PlaybackAdapter | null>(null),
    hudTimer = useRef(0),
    toastTimer = useRef(0),
    autoLaunchedRef = useRef<string | null>(null),
    activeAssCueRef = useRef("");

  const [state, setState] = useState<PlaybackState>({
    status: "loading",
    position: 0,
    duration: 0,
    error: null,
  });
  const [hudVisible, setHudVisible] = useState(true);
  const [muted, setMuted] = useState(false);
  const [ducked, setDucked] = useState(false);
  const [rate, setRate] = useState<number>(1);
  const [feedback, setFeedback] = useState("");
  const [useTranscode, setUseTranscode] = useState(false);
  const [nativeMpvAvailable, setNativeMpvAvailable] = useState(false);
  const [nativeMpvActive, setNativeMpvActive] = useState(false);
  const [mpvPaused, setMpvPaused] = useState(false);
  const [mpvPosition, setMpvPosition] = useState(0);
  const [mpvDuration, setMpvDuration] = useState(0);
  const [videoResolution, setVideoResolution] = useState<string | null>(null);
  const subtitles = media.subtitles ?? [];
  const [subtitleIndex, setSubtitleIndex] = useState<number>(
    subtitles.length > 0 ? 0 : -1,
  );
  const [subDelay, setSubDelay] = useState(0);
  const [audioTrackCount, setAudioTrackCount] = useState(1);
  const [audioTrackIndex, setAudioTrackIndex] = useState(0);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [aspectIndex, setAspectIndex] = useState(0);
  const [subSizeIndex, setSubSizeIndex] = useState(1);
  const [episodesOpen, setEpisodesOpen] = useState(false);

  const aspectMode = ASPECT_MODES[aspectIndex]!;
  const subtitleSize = SUBTITLE_SIZES[subSizeIndex]!;
  const drawerEpisodes = media.episodes ?? [];
  const activeSubtitle = subtitleIndex >= 0 ? subtitles[subtitleIndex] : undefined;
  const useStyledAss = Boolean(activeSubtitle?.styled_url);
  const activeUrl =
    useTranscode && media.fallbackStreamUrl ? media.fallbackStreamUrl : media.url;
  const techBadges = [
    ...(media.badges ?? []),
    ...(videoResolution && !(media.badges ?? []).includes(videoResolution)
      ? [videoResolution]
      : []),
    ...(useStyledAss ? ["ASS 特效字幕"] : []),
    ...(nativeMpvActive ? ["MPV 硬解接管"] : []),
  ];
  const hudOpen =
    hudVisible || state.status !== "playing" || Boolean(state.error) || episodesOpen || nativeMpvActive;
  const showSkipIntro =
    !media.isLive &&
    !nativeMpvActive &&
    state.duration >= 300 &&
    state.position >= 5 &&
    state.position <= 165;

  const flash = useCallback((message: string) => {
    window.clearTimeout(toastTimer.current);
    setFeedback(message);
    toastTimer.current = window.setTimeout(() => setFeedback(""), TOAST_MS);
  }, []);
  const scheduleHudHide = useCallback(() => {
    window.clearTimeout(hudTimer.current);
    if (state.status !== "playing" || covered || Boolean(state.error) || nativeMpvActive) return;
    hudTimer.current = window.setTimeout(() => setHudVisible(false), HUD_HIDE_MS);
  }, [state.status, state.error, covered, nativeMpvActive]);
  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudHide();
  }, [scheduleHudHide]);

  useTVDialogFocus(root);

  useEffect(() => {
    if (
      state.status === "playing" ||
      state.status === "paused" ||
      state.status === "ended"
    ) {
      onPlaybackStateChange?.(state.status);
    }
  }, [state.status, onPlaybackStateChange]);

  useEffect(() => {
    let alive = true;
    const probe = window.echo?.nativePlayer?.getCapabilities;
    if (typeof probe === "function") {
      void probe()
        .then((caps) => {
          if (alive && caps?.available) setNativeMpvAvailable(true);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    scheduleHudHide();
    return () => window.clearTimeout(hudTimer.current);
  }, [scheduleHudHide]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!video.current) return;
    video.current.muted = muted || nativeMpvActive;
  }, [muted, nativeMpvActive]);

  useEffect(() => {
    if (!video.current) return;
    video.current.volume = ducked ? 0.2 : 1;
  }, [ducked]);

  useEffect(() => {
    if (!video.current) return;
    video.current.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    setUseTranscode(false);
    setNextCountdown(null);
    setEpisodesOpen(false);
    setVideoResolution(null);
    setSubDelay(0);
    setAudioTrackCount(1);
    setAudioTrackIndex(0);
    setNativeMpvActive(false);
    setSubtitleIndex((media.subtitles?.length ?? 0) > 0 ? 0 : -1);
  }, [media.id, media.url, media.subtitles?.length]);

  useEffect(() => {
    const el = video.current;
    const tracks = el?.textTracks;
    if (!tracks) return;
    const syncModes = () => {
      for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        if (track) {
          track.mode = !useStyledAss && i === subtitleIndex ? "showing" : "disabled";
        }
      }
    };
    syncModes();
    tracks.addEventListener?.("addtrack", syncModes);
    tracks.addEventListener?.("removetrack", syncModes);
    return () => {
      tracks.removeEventListener?.("addtrack", syncModes);
      tracks.removeEventListener?.("removetrack", syncModes);
    };
  }, [subtitleIndex, useStyledAss, media.id, activeUrl]);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let disposed = false;
    let hlsInstance: { destroy: () => void } | null = null;

    const player = createBrowserPlayback(el);
    adapter.current = player;
    const unsubscribe = player.subscribe(setState);
    const stopTracking = loadTrackedVideo(player, actor, {
      id: media.id,
      title: media.title,
      url: activeUrl,
      resumePosition: media.resumePosition,
    });

    const canNativeHls =
      typeof el.canPlayType === "function" &&
      Boolean(
        el.canPlayType("application/vnd.apple.mpegurl") ||
          el.canPlayType("application/x-mpegURL"),
      );

    if (isHlsStreamUrl(activeUrl) && !canNativeHls) {
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (disposed || !video.current || !Hls.isSupported()) {
            void player.play();
            return;
          }
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: Boolean(media.isLive),
          });
          hlsInstance = hls;
          hls.on(Hls.Events.ERROR, (_evt, data) => {
            if (data?.fatal) {
              setState((prev) => ({
                ...prev,
                status: "error",
                error: "HLS 直播或点播流解析失败，可尝试切换兼容转码。",
              }));
            }
          });
          hls.loadSource(activeUrl);
          hls.attachMedia(video.current);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (!disposed) void player.play();
          });
        })
        .catch(() => {
          if (!disposed) void player.play();
        });
    } else {
      void player.play();
    }

    return () => {
      disposed = true;
      hlsInstance?.destroy();
      stopTracking();
      unsubscribe();
      player.dispose();
      adapter.current = null;
    };
  }, [actor, media.id, media.title, media.isLive, activeUrl]);

  const progressRef = useRef({
    position: 0,
    duration: 0,
    status: "loading" as PlaybackState["status"],
    lastSentAt: 0,
    lastSentPos: -1,
    lastSentCompleted: false,
  });
  const flushProgressRef = useRef<((force: boolean) => void) | null>(null);
  useEffect(() => {
    progressRef.current = {
      position: 0,
      duration: 0,
      status: "loading",
      lastSentAt: Date.now(),
      lastSentPos: -1,
      lastSentCompleted: false,
    };
    const { id, isLive, sourceId, remoteItemId } = media;
    const flush = (force: boolean) => {
      const snap = progressRef.current;
      if (isLive || !Number.isFinite(snap.duration) || snap.duration <= 0) {
        return;
      }
      const completed = snap.status === "ended";
      const pos = completed ? snap.duration : snap.position;
      if (pos <= 0 && !completed) return;
      if (Math.abs(pos - snap.lastSentPos) < 1 && completed === snap.lastSentCompleted) {
        return;
      }
      const now = Date.now();
      if (!force && now - snap.lastSentAt < 15_000) return;
      snap.lastSentAt = now;
      snap.lastSentPos = pos;
      snap.lastSentCompleted = completed;
      void saveCinemaProgress({
        media_id: id,
        position: pos,
        duration: snap.duration,
        completed,
        source_id: sourceId,
        remote_item_id: remoteItemId,
      });
    };
    flushProgressRef.current = flush;
    return () => {
      flush(true);
      flushProgressRef.current = null;
    };
  }, [media.id, media.isLive, media.sourceId, media.remoteItemId]);

  useEffect(() => {
    progressRef.current.position = state.position;
    progressRef.current.duration = state.duration;
    progressRef.current.status = state.status;
    const flush = flushProgressRef.current;
    if (!flush || media.isLive || !Number.isFinite(state.duration) || state.duration <= 0) {
      return;
    }
    if (state.status === "ended") {
      flush(true);
      return;
    }
    if (state.status === "paused") {
      const timer = window.setTimeout(() => flush(true), 250);
      return () => window.clearTimeout(timer);
    }
    if (state.status === "playing") {
      flush(false);
    }
  }, [state.status, state.position, state.duration, media.isLive]);

  useEffect(() => {
    if (state.status !== "ended" || !media.nextEpisode || !onSelectMedia) {
      setNextCountdown(null);
      return;
    }
    setNextCountdown(8);
  }, [state.status, media.nextEpisode, onSelectMedia]);

  useEffect(() => {
    if (nextCountdown === null || !media.nextEpisode || !onSelectMedia) return;
    if (nextCountdown <= 0) {
      const next = media.nextEpisode;
      setNextCountdown(null);
      onSelectMedia(next);
      return;
    }
    const timer = window.setTimeout(() => {
      setNextCountdown((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextCountdown, media.nextEpisode, onSelectMedia]);

  // Poll bidirectional native MPV status and persist progress back when MPV exits.
  useEffect(() => {
    if (!nativeMpvActive) return;
    const getStatus = window.echo?.nativePlayer?.getStatus;
    if (typeof getStatus !== "function") return;
    const timer = window.setInterval(() => {
      void getStatus()
        .then((st) => {
          setMpvPaused(Boolean(st.paused));
          if (st.duration > 0) setMpvDuration(st.duration);
          if (st.position >= 0) setMpvPosition(st.position);
          if (!st.running) {
            setNativeMpvActive(false);
            const finalPos = Math.max(0, st.position || 0);
            const finalDur = st.duration > 0 ? st.duration : state.duration;
            if (finalPos > 0) {
              adapter.current?.seek(finalPos);
              if (!media.isLive && finalDur > 0) {
                void saveCinemaProgress({
                  media_id: media.id,
                  position: finalPos,
                  duration: finalDur,
                  completed: finalPos / finalDur >= 0.94,
                  source_id: media.sourceId,
                  remote_item_id: media.remoteItemId,
                });
              }
            }
            flash("原生 MPV 已退出，已同步最新观看进度");
          }
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [nativeMpvActive, media.id, media.isLive, media.sourceId, media.remoteItemId, state.duration, flash]);

  useEffect(() => {
    return () => {
      if (nativeMpvActive) {
        void window.echo?.nativePlayer?.stop?.();
      }
    };
  }, [nativeMpvActive]);

  const openNativeMpv = useCallback(async () => {
    const launch = window.echo?.nativePlayer?.launch;
    if (typeof launch !== "function") return false;
    adapter.current?.pause();
    const targetUrl = resolveAbsoluteMediaUrl(activeUrl);
    const subUrls = subtitles.map((s) => resolveAbsoluteMediaUrl(s.url)).filter(Boolean);
    const hdrs = isLoopbackHttpUrl(targetUrl) ? authHeaders() : {};
    const res = await launch({
      mediaId: media.id,
      title: media.title,
      url: targetUrl,
      startSeconds: Math.floor(state.position || 0),
      subtitleUrls: subUrls,
      ...(Object.keys(hdrs).length > 0 ? { httpHeaders: hdrs } : {}),
      hdrPassthrough: true,
      audioPassthrough: true,
    });
    if (res.ok) {
      setNativeMpvActive(true);
      setMpvPosition(state.position || 0);
      setMpvDuration(state.duration || 0);
      setMpvPaused(false);
      flash("已移交原生 MPV 硬件解码");
      return true;
    }
    flash(res.error || "原生 MPV 启动失败");
    return false;
  }, [media.id, media.title, activeUrl, state.position, state.duration, subtitles, flash]);

  useEffect(() => {
    if (!preferNativePlayer || !nativeMpvAvailable) return;
    if (autoLaunchedRef.current === media.id) return;
    autoLaunchedRef.current = media.id;
    void openNativeMpv();
  }, [preferNativePlayer, nativeMpvAvailable, media.id, openNativeMpv]);

  const captureXRay = useCallback(async () => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("pause");
    } else {
      adapter.current?.pause();
    }
    const el = video.current;
    const pos = nativeMpvActive
      ? mpvPosition
      : Number.isFinite(el?.currentTime)
        ? (el?.currentTime ?? 0)
        : state.position;

    let subtitleCue = useStyledAss ? activeAssCueRef.current.trim() : "";
    if (!subtitleCue) {
      try {
        const tracks = el?.textTracks;
        if (tracks) {
          for (let i = 0; i < tracks.length; i += 1) {
            const track = tracks[i] as TextTrack & { activeCues?: TextTrackCueList | null };
            const activeCue = track?.activeCues?.[0] as (TextTrackCue & { text?: string }) | undefined;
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
      const mpvShot = await window.echo.nativePlayer.screenshot().catch(() => null);
      if (mpvShot?.ok && mpvShot.dataUrl) {
        dataUrl = mpvShot.dataUrl;
      }
    }

    if (!dataUrl) {
      try {
        if (el && el.videoWidth > 0 && el.videoHeight > 0) {
          const targetWidth = Math.min(1280, el.videoWidth);
          const targetHeight = Math.max(
            1,
            Math.round((el.videoHeight / el.videoWidth) * targetWidth),
          );
          const canvas = document.createElement("canvas");
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(el, 0, 0, targetWidth, targetHeight);
            dataUrl = canvas.toDataURL("image/jpeg", 0.84);
          }
        }
      } catch {
        dataUrl = "";
      }
    }

    let frame: TVCapturedFrame = {
      previewUrl: dataUrl,
      mediaTitle: media.title,
      positionSeconds: Math.max(0, Math.round(pos)),
      ...(subtitleCue ? { subtitleCue } : {}),
    };

    if (dataUrl.startsWith("data:image/")) {
      try {
        const uploaded = await uploadTVFrameSnapshot({
          data_url: dataUrl,
          media_title: media.title,
          position_seconds: pos,
          subtitle_cue: subtitleCue,
        });
        if (uploaded?.ok && uploaded.snapshot) {
          frame = {
            id: uploaded.snapshot.id,
            path: uploaded.snapshot.path,
            previewUrl: dataUrl || uploaded.snapshot.preview_url,
            mediaTitle: media.title,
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
          media_title: media.title,
          position_seconds: pos,
          subtitle_cue: subtitleCue,
        });
        if (extracted?.ok && extracted.snapshot) {
          frame = {
            id: extracted.snapshot.id,
            path: extracted.snapshot.path,
            previewUrl: extracted.snapshot.data_url || extracted.snapshot.preview_url,
            mediaTitle: media.title,
            positionSeconds: Math.max(0, Math.round(pos)),
            ...(subtitleCue ? { subtitleCue } : {}),
          };
        }
      } catch {
        // Ignore when server-side ffmpeg fallback is unavailable.
      }
    }

    if (onXRayCapture) {
      onXRayCapture(frame);
      return;
    }
    const basePrompt =
      media.agentPrompt ??
      `我正在观看《${media.title}》第 ${timeLabel(pos)}，请帮我介绍这一幕可能涉及的人物、背景与看点。`;
    onAgent(basePrompt);
  }, [
    activeUrl,
    media.agentPrompt,
    media.title,
    mpvPosition,
    nativeMpvActive,
    onAgent,
    onXRayCapture,
    revealHud,
    state.position,
    useStyledAss,
  ]);

  const cycleSubtitle = useCallback(() => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("cycle_sub");
      flash("已切换 MPV 字幕轨");
      return;
    }
    if (subtitles.length === 0) return;
    setSubtitleIndex((prev) => {
      const next = prev + 1 >= subtitles.length ? -1 : prev + 1;
      flash(next === -1 ? "字幕已关闭" : `字幕：${subtitles[next]?.label ?? "外挂"}`);
      return next;
    });
  }, [revealHud, nativeMpvActive, subtitles, flash]);

  const adjustSubtitleDelay = useCallback(
    (deltaSeconds: number) => {
      revealHud();
      if (nativeMpvActive) {
        void window.echo?.nativePlayer?.command?.("sub_delay_delta", deltaSeconds);
      }
      setSubDelay((prev) => {
        const next = Math.max(-10, Math.min(10, Number((prev + deltaSeconds).toFixed(1))));
        flash(`字幕偏移：${next >= 0 ? `+${next}` : next}s`);
        return next;
      });
    },
    [revealHud, nativeMpvActive, flash],
  );

  const cycleAudioTrack = useCallback(() => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("cycle_audio");
      flash("已切换 MPV 音轨");
      return;
    }
    const el = video.current as (HTMLVideoElement & { audioTracks?: ExperimentalAudioTrackList }) | null;
    const tracks = el?.audioTracks;
    if (!tracks || tracks.length <= 1) {
      flash(nativeMpvAvailable ? "当前仅单音轨，可切至 MPV 换多音轨" : "当前媒体仅包含默认音轨");
      return;
    }
    const nextIdx = (audioTrackIndex + 1) % tracks.length;
    for (let i = 0; i < tracks.length; i += 1) {
      const t = tracks[i];
      if (t) t.enabled = i === nextIdx;
    }
    setAudioTrackIndex(nextIdx);
    setAudioTrackCount(tracks.length);
    const chosen = tracks[nextIdx];
    flash(`音轨：${chosen?.label || chosen?.language || `音轨 ${nextIdx + 1}`}`);
  }, [revealHud, nativeMpvActive, nativeMpvAvailable, audioTrackIndex, flash]);

  const cycleAspect = useCallback(() => {
    revealHud();
    setAspectIndex((prev) => {
      const next = (prev + 1) % ASPECT_MODES.length;
      flash(`画面比例：${ASPECT_MODES[next]!.label}`);
      return next;
    });
  }, [revealHud, flash]);

  const cycleSubSize = useCallback(() => {
    revealHud();
    setSubSizeIndex((prev) => {
      const next = (prev + 1) % SUBTITLE_SIZES.length;
      flash(`字幕字号：${SUBTITLE_SIZES[next]!.label}`);
      return next;
    });
  }, [revealHud, flash]);

  const skipIntro = useCallback(() => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("seek", 90);
      flash("已跳过片头 (+90 秒)");
      return;
    }
    const target = Math.min(Math.max(0, state.duration - 2), state.position + 90);
    adapter.current?.seek(target);
    flash("已跳过片头 (+90 秒)");
  }, [revealHud, nativeMpvActive, state.duration, state.position, flash]);

  const controllerStateRef = useRef({
    position: 0,
    nativeMpvActive: false,
    nextEpisode: media.nextEpisode,
    onSelectMedia,
    onClose,
    openNativeMpv,
    cycleSubtitle,
    cycleSubSize,
    adjustSubtitleDelay,
    cycleAspect,
    cycleAudioTrack,
    skipIntro,
    captureXRay,
    flash,
    revealHud,
  });
  controllerStateRef.current = {
    position: state.position,
    nativeMpvActive,
    nextEpisode: media.nextEpisode,
    onSelectMedia,
    onClose,
    openNativeMpv,
    cycleSubtitle,
    cycleSubSize,
    adjustSubtitleDelay,
    cycleAspect,
    cycleAudioTrack,
    skipIntro,
    captureXRay,
    flash,
    revealHud,
  };

  useEffect(() => {
    if (!onRegisterController) return;
    const ctrl: TVPlayerController = {
      pause: () => {
        controllerStateRef.current.revealHud();
        if (controllerStateRef.current.nativeMpvActive) {
          void window.echo?.nativePlayer?.command?.("pause");
          setMpvPaused(true);
        } else {
          adapter.current?.pause();
        }
        controllerStateRef.current.flash("已暂停");
      },
      resume: () => {
        controllerStateRef.current.revealHud();
        if (controllerStateRef.current.nativeMpvActive) {
          void window.echo?.nativePlayer?.command?.("resume");
          setMpvPaused(false);
        } else {
          void adapter.current?.play();
        }
        controllerStateRef.current.flash("继续播放");
      },
      seekBy: (delta) => {
        controllerStateRef.current.revealHud();
        if (controllerStateRef.current.nativeMpvActive) {
          void window.echo?.nativePlayer?.command?.("seek", delta);
        } else {
          const nextPos = Math.max(0, controllerStateRef.current.position + delta);
          adapter.current?.seek(nextPos);
        }
        controllerStateRef.current.flash(delta > 0 ? `+${delta} 秒` : `${delta} 秒`);
      },
      seekTo: (pos) => {
        controllerStateRef.current.revealHud();
        adapter.current?.seek(Math.max(0, pos));
      },
      setMuted: (nextMuted) => {
        controllerStateRef.current.revealHud();
        if (controllerStateRef.current.nativeMpvActive) {
          void window.echo?.nativePlayer?.command?.("mute");
        }
        setMuted(nextMuted);
        controllerStateRef.current.flash(nextMuted ? "已静音" : "已取消静音");
      },
      setDucking: (nextDucked) => {
        setDucked(nextDucked);
      },
      setRate: (nextRate) => {
        controllerStateRef.current.revealHud();
        setRate(nextRate);
        controllerStateRef.current.flash(`播放倍速 ${nextRate}x`);
      },
      cycleSubtitle: () => controllerStateRef.current.cycleSubtitle(),
      cycleSubSize: () => controllerStateRef.current.cycleSubSize(),
      adjustSubtitleDelay: (d) => controllerStateRef.current.adjustSubtitleDelay(d),
      cycleAspect: () => controllerStateRef.current.cycleAspect(),
      cycleAudioTrack: () => controllerStateRef.current.cycleAudioTrack(),
      skipIntro: () => controllerStateRef.current.skipIntro(),
      captureXRay: () => controllerStateRef.current.captureXRay(),
      nextEpisode: () => {
        const { nextEpisode, onSelectMedia: select } = controllerStateRef.current;
        if (nextEpisode && select) select(nextEpisode);
      },
      openNativeMpv: () => controllerStateRef.current.openNativeMpv(),
      close: () => {
        if (controllerStateRef.current.nativeMpvActive) {
          void window.echo?.nativePlayer?.stop?.();
        }
        controllerStateRef.current.onClose();
      },
    };
    onRegisterController(ctrl);
    return () => onRegisterController(null);
  }, [onRegisterController]);

  useEffect(() => {
    if (covered) return;
    const handler = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      revealHud();
      if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !hudVisible &&
        !(event.target instanceof Element && event.target.closest('input[type="range"]'))
      ) {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.key === "ArrowRight" ? 10 : -10;
        adapter.current?.seek(state.position + delta);
        flash(delta > 0 ? "+10 秒" : "-10 秒");
        return;
      }
      if (event.key === "x" || event.key === "X") {
        event.preventDefault();
        void captureXRay();
        return;
      }
      if (event.key === "a" || event.key === "A") {
        event.preventDefault();
        cycleAspect();
        return;
      }
      if ((event.key === "s" || event.key === "S") && subtitles.length > 0) {
        event.preventDefault();
        cycleSubtitle();
        return;
      }
      if ((event.key === "Escape" || isRemoteBack(event.key)) && episodesOpen) {
        event.preventDefault();
        event.stopPropagation();
        setEpisodesOpen(false);
        return;
      }
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        setMuted((prev) => {
          const next = !prev;
          flash(next ? "已静音" : "已取消静音");
          return next;
        });
        return;
      }
      if (
        event.code === "Space" &&
        event.target instanceof Element &&
        event.target.closest("button")
      )
        return;
      if (event.key === "MediaPlayPause" || event.code === "Space") {
        event.preventDefault();
        if (video.current?.paused) void adapter.current?.play();
        else adapter.current?.pause();
      }
    };
    const element = root.current;
    element?.addEventListener("keydown", handler, true);
    return () => element?.removeEventListener("keydown", handler, true);
  }, [covered, hudVisible, state.position, revealHud, flash, captureXRay, cycleAspect, cycleSubtitle, subtitles.length, episodesOpen]);

  const retry = () => {
    revealHud();
    adapter.current?.load(activeUrl, state.position);
    void adapter.current?.play();
  };
  const seekBy = (delta: number) => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("seek", delta);
    } else {
      adapter.current?.seek(state.position + delta);
    }
    flash(delta > 0 ? `+${delta} 秒` : `${delta} 秒`);
  };
  const togglePlay = () => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("toggle_pause");
      setMpvPaused((prev) => {
        const next = !prev;
        flash(next ? "已暂停" : "继续播放");
        return next;
      });
      return;
    }
    if (state.status === "playing") {
      adapter.current?.pause();
      flash("已暂停");
    } else {
      void adapter.current?.play();
      flash("继续播放");
    }
  };
  const toggleMute = () => {
    revealHud();
    if (nativeMpvActive) {
      void window.echo?.nativePlayer?.command?.("mute");
    }
    setMuted((prev) => {
      const next = !prev;
      flash(next ? "已静音" : "已取消静音");
      return next;
    });
  };
  const cycleRate = () => {
    revealHud();
    setRate((prev) => {
      const index = PLAYBACK_RATES.indexOf(prev as (typeof PLAYBACK_RATES)[number]);
      const next = PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length]!;
      flash(`播放倍速 ${next}x`);
      return next;
    });
  };

  return (
    <div
      ref={root}
      className="tv-player"
      data-tv-dialog
      data-hud={hudOpen ? "visible" : "hidden"}
      data-sub-size={subtitleSize.id}
      data-ambience={ambience}
      role="dialog"
      aria-modal="true"
      aria-label={`播放：${media.title}`}
      inert={covered || undefined}
      onPointerMove={revealHud}
      onPointerDown={revealHud}
      onFocusCapture={revealHud}
    >
      <video
        ref={video}
        playsInline
        preload="metadata"
        aria-label={media.title}
        style={{ objectFit: aspectMode.id }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget as HTMLVideoElement & {
            audioTracks?: ExperimentalAudioTrackList;
          };
          const w = el.videoWidth;
          const h = el.videoHeight;
          if (w >= 3840 || h >= 2160) setVideoResolution("4K");
          else if (w >= 1920 || h >= 1080) setVideoResolution("1080P");
          else if (w >= 1280 || h >= 720) setVideoResolution("720P");
          if (el.audioTracks && el.audioTracks.length > 0) {
            setAudioTrackCount(el.audioTracks.length);
          }
        }}
        onClick={togglePlay}
      >
        {subtitles.map((sub, idx) => (
          <track
            key={sub.id}
            kind="subtitles"
            src={sub.url}
            srcLang={sub.lang}
            label={sub.label}
            default={!useStyledAss && idx === subtitleIndex}
          />
        ))}
      </video>
      {useStyledAss && activeSubtitle?.styled_url && !nativeMpvActive && (
        <TVAssSubtitleOverlay
          styledUrl={activeSubtitle.styled_url}
          videoRef={video}
          subSize={subtitleSize.id}
          offsetSeconds={-subDelay}
          onActiveTextChange={(text) => {
            activeAssCueRef.current = text;
          }}
        />
      )}
      {nativeMpvActive && (
        <div className="tv-player-native-mpv-card" role="region" aria-label="MPV 硬件解码遥控">
          <div className="tv-player-native-mpv-head">
            <Cpu size={18} aria-hidden="true" />
            <strong>MPV 原生硬件解码接管中</strong>
            <span>
              {timeLabel(mpvPosition)} / {timeLabel(mpvDuration || state.duration)}
            </span>
          </div>
          <p className="tv-muted">
            已暂停浏览器音视频，由原生 MPV 全屏渲染；可通过以下按钮或手机/语音实时遥控：
          </p>
          <div className="tv-cinema-actions">
            <button type="button" data-tv-focus onClick={togglePlay}>
              {mpvPaused ? "继续播放" : "暂停"}
            </button>
            <button type="button" data-tv-focus onClick={() => seekBy(-15)}>
              -15 秒
            </button>
            <button type="button" data-tv-focus onClick={() => seekBy(15)}>
              +15 秒
            </button>
            <button type="button" data-tv-focus onClick={cycleSubtitle}>
              切换字幕
            </button>
            <button type="button" data-tv-focus onClick={cycleAudioTrack}>
              切换音轨
            </button>
            <button type="button" data-tv-focus onClick={() => void captureXRay()}>
              识图 X-Ray
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() => void window.echo?.nativePlayer?.stop?.().then(() => setNativeMpvActive(false))}
            >
              退出 MPV 回到网页端
            </button>
          </div>
        </div>
      )}
      {showSkipIntro && (
        <button
          type="button"
          data-tv-focus
          data-testid="tv-player-skip-intro"
          className="tv-player-skip-intro"
          onClick={skipIntro}
        >
          <SkipForward size={15} aria-hidden="true" />
          跳过片头 +90s
        </button>
      )}
      {nextCountdown !== null && media.nextEpisode && onSelectMedia && (
        <div className="tv-player-next-overlay" role="status">
          <span className="tv-cinema-episode-code">
            {nextCountdown} 秒后自动连播
          </span>
          <h3>{media.nextEpisode.title}</h3>
          <div className="tv-cinema-actions">
            <button
              type="button"
              data-tv-focus
              onClick={() => {
                const next = media.nextEpisode;
                setNextCountdown(null);
                if (next) onSelectMedia(next);
              }}
            >
              <SkipForward size={16} /> 立即播放下一集
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() => setNextCountdown(null)}
            >
              取消连播
            </button>
          </div>
        </div>
      )}
      {episodesOpen && drawerEpisodes.length > 1 && onSelectMedia && (
        <div className="tv-player-episode-drawer" role="region" aria-label="播放选集列表">
          <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
            <strong>{media.seriesTitle ? `${media.seriesTitle} · 选集` : "选集列表"}</strong>
            <button
              type="button"
              data-tv-focus
              data-tv-back
              onClick={() => setEpisodesOpen(false)}
            >
              收起
            </button>
          </div>
          <div className="tv-player-episode-list">
            {drawerEpisodes.map((ep) => {
              const active = ep.id === media.id;
              return (
                <button
                  key={ep.id}
                  type="button"
                  data-tv-focus
                  aria-pressed={active}
                  onClick={() => {
                    setEpisodesOpen(false);
                    onSelectMedia(ep);
                  }}
                >
                  <span>{ep.episodeLabel ?? ep.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {feedback && (
        <div
          className="tv-player-toast"
          data-testid="tv-player-toast"
          aria-live="polite"
        >
          {feedback}
        </div>
      )}
      <div className="tv-player-top">
        <button data-tv-focus data-tv-back onClick={onClose}>
          <ArrowLeft />
          返回
        </button>
        <div className="tv-player-title-wrap">
          <h2>{media.title}</h2>
          {techBadges.length > 0 && (
            <div className="tv-player-tech-badges" aria-label="媒体规格">
              {techBadges.slice(0, 5).map((badge) => (
                <span key={badge} className="tv-cinema-badge">
                  {badge}
                </span>
              ))}
            </div>
          )}
        </div>
        {onTriggerCinemaScene && (
          <button
            type="button"
            data-tv-focus
            aria-label="观影灯光"
            onClick={() => {
              revealHud();
              onTriggerCinemaScene();
              flash("已切换观影灯光场景");
            }}
          >
            <Lightbulb />
            观影灯光
          </button>
        )}
        {onOpenPictureSettings && (
          <button
            type="button"
            data-tv-focus
            aria-label="画质调色"
            onClick={() => {
              revealHud();
              onOpenPictureSettings();
            }}
          >
            <SlidersHorizontal />
            画质调色
          </button>
        )}
        {nativeMpvAvailable && (
          <button
            type="button"
            data-tv-focus
            aria-label="硬件解码"
            onClick={() => void openNativeMpv()}
          >
            <Cpu />
            硬件解码
          </button>
        )}
        <button
          type="button"
          data-tv-focus
          aria-label="识图"
          onClick={() => void captureXRay()}
        >
          <ScanEye />
          识图
        </button>
        <button
          data-tv-focus
          onClick={() => (media.agentPrompt ? onAgent(media.agentPrompt) : onAgent())}
        >
          <Bot />
          Echo Agent
        </button>
      </div>
      <div className="tv-player-controls">
        {state.error ? (
          <div role="alert" className="tv-player-error">
            <p>{state.error}</p>
            <div className="tv-cinema-actions" style={{ justifyContent: "center" }}>
              <button data-tv-focus onClick={retry}>
                重新连接
              </button>
              {media.fallbackStreamUrl && !useTranscode && (
                <button
                  data-tv-focus
                  onClick={() => {
                    setUseTranscode(true);
                    flash("已切换至兼容转码播放");
                  }}
                >
                  <Sparkles size={16} /> 兼容转码
                </button>
              )}
            </div>
          </div>
        ) : (
          <p role="status">
            {nativeMpvActive
              ? mpvPaused
                ? "MPV 已暂停"
                : "MPV 原生播放中"
              : state.status === "loading"
                ? "正在打开视频…"
                : state.status === "buffering"
                  ? "正在缓冲…"
                  : state.status === "ended"
                    ? "播放结束"
                    : state.status === "paused"
                      ? "已暂停"
                      : "正在播放"}
          </p>
        )}
        {!media.isLive && Number.isFinite(state.duration) ? (
          <input
            type="range"
            className="tv-player-scrubber"
            data-tv-focus
            aria-label="播放进度"
            min={0}
            max={state.duration || 1}
            step={1}
            value={Math.min(state.position, state.duration || 1)}
            onChange={(e) => {
              revealHud();
              adapter.current?.seek(Number(e.target.value));
            }}
          />
        ) : (
          <div className="tv-player-live-bar">
            <span className="tv-cinema-badge tv-live-pill">直播 LIVE</span>
          </div>
        )}
        <div className="tv-playback-row">
          <span>{media.isLive ? "LIVE" : timeLabel(nativeMpvActive ? mpvPosition : state.position)}</span>
          <div className="tv-player-transport">
            <button
              data-tv-focus
              aria-label="后退 10 秒"
              onClick={() => seekBy(-10)}
            >
              <RotateCcw />
            </button>
            <button
              data-tv-focus
              aria-label={(nativeMpvActive ? !mpvPaused : state.status === "playing") ? "暂停" : "播放"}
              onClick={togglePlay}
            >
              {(nativeMpvActive ? !mpvPaused : state.status === "playing") ? <Pause /> : <Play />}
            </button>
            <button
              data-tv-focus
              aria-label="前进 10 秒"
              onClick={() => seekBy(10)}
            >
              <RotateCw />
            </button>
          </div>
          <div className="tv-player-extra-actions">
            {subtitles.length > 0 && (
              <>
                <button
                  type="button"
                  data-tv-focus
                  aria-label="切换字幕"
                  onClick={cycleSubtitle}
                >
                  <Subtitles />
                  {subtitleIndex >= 0
                    ? (subtitles[subtitleIndex]?.label ?? "字幕")
                    : "字幕关"}
                </button>
                <button
                  type="button"
                  data-tv-focus
                  aria-label="字幕字号"
                  onClick={cycleSubSize}
                >
                  字号 {subtitleSize.label}
                </button>
                <button
                  type="button"
                  data-tv-focus
                  aria-label="字幕提前 0.5 秒"
                  onClick={() => adjustSubtitleDelay(-0.5)}
                >
                  字幕 -0.5s
                </button>
                <button
                  type="button"
                  data-tv-focus
                  aria-label="字幕延后 0.5 秒"
                  onClick={() => adjustSubtitleDelay(0.5)}
                >
                  字幕 +0.5s{subDelay !== 0 ? ` (${subDelay > 0 ? `+${subDelay}` : subDelay}s)` : ""}
                </button>
              </>
            )}
            {(audioTrackCount > 1 || nativeMpvActive) && (
              <button
                type="button"
                data-tv-focus
                aria-label="切换音轨"
                onClick={cycleAudioTrack}
              >
                音轨 {audioTrackIndex + 1}/{audioTrackCount}
              </button>
            )}
            {drawerEpisodes.length > 1 && onSelectMedia && (
              <button
                type="button"
                data-tv-focus
                aria-label="选集"
                aria-expanded={episodesOpen}
                onClick={() => {
                  revealHud();
                  setEpisodesOpen((prev) => !prev);
                }}
              >
                <ListVideo />
                选集 ({drawerEpisodes.length})
              </button>
            )}
            {media.nextEpisode && onSelectMedia && (
              <button
                type="button"
                data-tv-focus
                aria-label="下一集"
                onClick={() => onSelectMedia(media.nextEpisode!)}
              >
                <SkipForward />
                下一集
              </button>
            )}
            <button
              type="button"
              data-tv-focus
              aria-label="画面比例"
              onClick={cycleAspect}
            >
              <Maximize2 />
              {aspectMode.label}
            </button>
            <button
              type="button"
              data-tv-focus
              aria-label={muted ? "取消静音" : "静音"}
              aria-pressed={muted}
              onClick={toggleMute}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </button>
            <button
              type="button"
              data-tv-focus
              aria-label="播放倍速"
              onClick={cycleRate}
            >
              {rate}x
            </button>
            <span>{media.isLive ? "直播中" : timeLabel(nativeMpvActive ? (mpvDuration || state.duration) : state.duration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
