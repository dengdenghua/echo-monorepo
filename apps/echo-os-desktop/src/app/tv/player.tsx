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
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { saveCinemaProgress, type CinemaSubtitle } from "@/core/tv/cinema";
import { isRemoteBack } from "@/core/tv/navigation";
import {
  createBrowserPlayback,
  loadTrackedVideo,
  type PlaybackAdapter,
  type PlaybackState,
} from "@/core/tv/playback";
import type { TVAmbienceMode } from "@/core/tv/preferences";
import { uploadTVFrameSnapshot, type TVCapturedFrame } from "@/core/tv/tv-os";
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
  setRate: (rate: number) => void;
  cycleSubtitle: () => void;
  cycleSubSize: () => void;
  cycleAspect: () => void;
  nextEpisode: () => void;
  openNativeMpv: () => Promise<boolean>;
  close: () => void;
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
  ambience?: TVAmbienceMode;
  preferNativePlayer?: boolean;
  covered: boolean;
}) {
  const root = useRef<HTMLDivElement>(null),
    video = useRef<HTMLVideoElement>(null),
    adapter = useRef<PlaybackAdapter | null>(null),
    hudTimer = useRef(0),
    toastTimer = useRef(0),
    autoLaunchedRef = useRef<string | null>(null);
  const [state, setState] = useState<PlaybackState>({
    status: "loading",
    position: 0,
    duration: 0,
    error: null,
  });
  const [hudVisible, setHudVisible] = useState(true);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState<number>(1);
  const [feedback, setFeedback] = useState("");
  const [useTranscode, setUseTranscode] = useState(false);
  const [nativeMpvAvailable, setNativeMpvAvailable] = useState(false);
  const [videoResolution, setVideoResolution] = useState<string | null>(null);
  const subtitles = media.subtitles ?? [];
  const [subtitleIndex, setSubtitleIndex] = useState<number>(
    subtitles.length > 0 ? 0 : -1,
  );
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
  ];
  const hudOpen =
    hudVisible || state.status !== "playing" || Boolean(state.error) || episodesOpen;
  const flash = useCallback((message: string) => {
    window.clearTimeout(toastTimer.current);
    setFeedback(message);
    toastTimer.current = window.setTimeout(() => setFeedback(""), TOAST_MS);
  }, []);
  const scheduleHudHide = useCallback(() => {
    window.clearTimeout(hudTimer.current);
    if (state.status !== "playing" || covered || Boolean(state.error)) return;
    hudTimer.current = window.setTimeout(() => setHudVisible(false), HUD_HIDE_MS);
  }, [state.status, state.error, covered]);
  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudHide();
  }, [scheduleHudHide]);
  useTVDialogFocus(root);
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
    video.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    if (!video.current) return;
    video.current.playbackRate = rate;
  }, [rate]);
  useEffect(() => {
    setUseTranscode(false);
    setNextCountdown(null);
    setEpisodesOpen(false);
    setVideoResolution(null);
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
  const openNativeMpv = useCallback(async () => {
    const launch = window.echo?.nativePlayer?.launch;
    if (typeof launch !== "function") return false;
    adapter.current?.pause();
    const res = await launch({
      mediaId: media.id,
      title: media.title,
      url: activeUrl,
      startSeconds: Math.floor(state.position || 0),
      subtitleUrls: subtitles.map((s) => s.url).filter(Boolean),
      hdrPassthrough: true,
      audioPassthrough: true,
    });
    if (res.ok) {
      flash("已移交原生 MPV 硬件解码");
      return true;
    }
    flash(res.error || "原生 MPV 启动失败");
    return false;
  }, [media.id, media.title, activeUrl, state.position, subtitles, flash]);

  useEffect(() => {
    if (!preferNativePlayer || !nativeMpvAvailable) return;
    if (autoLaunchedRef.current === media.id) return;
    autoLaunchedRef.current = media.id;
    void openNativeMpv();
  }, [preferNativePlayer, nativeMpvAvailable, media.id, openNativeMpv]);

  const captureXRay = useCallback(async () => {
    revealHud();
    adapter.current?.pause();
    const el = video.current;
    const pos = Number.isFinite(el?.currentTime) ? (el?.currentTime ?? 0) : state.position;
    let subtitleCue = "";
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

    let dataUrl = "";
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
    }

    if (onXRayCapture) {
      onXRayCapture(frame);
      return;
    }
    const basePrompt =
      media.agentPrompt ??
      `我正在观看《${media.title}》第 ${timeLabel(pos)}，请帮我介绍这一幕可能涉及的人物、背景与看点。`;
    onAgent(basePrompt);
  }, [media.id, media.title, media.agentPrompt, state.position, revealHud, onXRayCapture, onAgent]);

  const cycleSubtitle = useCallback(() => {
    revealHud();
    if (subtitles.length === 0) return;
    setSubtitleIndex((prev) => {
      const next = prev + 1 >= subtitles.length ? -1 : prev + 1;
      flash(next === -1 ? "字幕已关闭" : `字幕：${subtitles[next]?.label ?? "外挂"}`);
      return next;
    });
  }, [revealHud, subtitles, flash]);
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

  const controllerStateRef = useRef({
    position: 0,
    nextEpisode: media.nextEpisode,
    onSelectMedia,
    onClose,
    openNativeMpv,
    cycleSubtitle,
    cycleSubSize,
    cycleAspect,
    flash,
    revealHud,
  });
  controllerStateRef.current = {
    position: state.position,
    nextEpisode: media.nextEpisode,
    onSelectMedia,
    onClose,
    openNativeMpv,
    cycleSubtitle,
    cycleSubSize,
    cycleAspect,
    flash,
    revealHud,
  };

  useEffect(() => {
    if (!onRegisterController) return;
    const ctrl: TVPlayerController = {
      pause: () => {
        controllerStateRef.current.revealHud();
        adapter.current?.pause();
        controllerStateRef.current.flash("已暂停");
      },
      resume: () => {
        controllerStateRef.current.revealHud();
        void adapter.current?.play();
        controllerStateRef.current.flash("继续播放");
      },
      seekBy: (delta) => {
        controllerStateRef.current.revealHud();
        const nextPos = Math.max(0, controllerStateRef.current.position + delta);
        adapter.current?.seek(nextPos);
        controllerStateRef.current.flash(delta > 0 ? `+${delta} 秒` : `${delta} 秒`);
      },
      seekTo: (pos) => {
        controllerStateRef.current.revealHud();
        adapter.current?.seek(Math.max(0, pos));
      },
      setMuted: (nextMuted) => {
        controllerStateRef.current.revealHud();
        setMuted(nextMuted);
        controllerStateRef.current.flash(nextMuted ? "已静音" : "已取消静音");
      },
      setRate: (nextRate) => {
        controllerStateRef.current.revealHud();
        setRate(nextRate);
        controllerStateRef.current.flash(`播放倍速 ${nextRate}x`);
      },
      cycleSubtitle: () => controllerStateRef.current.cycleSubtitle(),
      cycleSubSize: () => controllerStateRef.current.cycleSubSize(),
      cycleAspect: () => controllerStateRef.current.cycleAspect(),
      nextEpisode: () => {
        const { nextEpisode, onSelectMedia: select } = controllerStateRef.current;
        if (nextEpisode && select) select(nextEpisode);
      },
      openNativeMpv: () => controllerStateRef.current.openNativeMpv(),
      close: () => controllerStateRef.current.onClose(),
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
      // Space activates the focused Back, seek or Agent button on a keyboard.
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
    adapter.current?.seek(state.position + delta);
    flash(delta > 0 ? `+${delta} 秒` : `${delta} 秒`);
  };
  const togglePlay = () => {
    revealHud();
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
          const w = e.currentTarget.videoWidth;
          const h = e.currentTarget.videoHeight;
          if (w >= 3840 || h >= 2160) setVideoResolution("4K");
          else if (w >= 1920 || h >= 1080) setVideoResolution("1080P");
          else if (w >= 1280 || h >= 720) setVideoResolution("720P");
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
      {useStyledAss && activeSubtitle?.styled_url && (
        <TVAssSubtitleOverlay
          styledUrl={activeSubtitle.styled_url}
          videoRef={video}
          subSize={subtitleSize.id}
        />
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
            {state.status === "loading"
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
          <span>{media.isLive ? "LIVE" : timeLabel(state.position)}</span>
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
              aria-label={state.status === "playing" ? "暂停" : "播放"}
              onClick={togglePlay}
            >
              {state.status === "playing" ? <Pause /> : <Play />}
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
              </>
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
            <span>{media.isLive ? "直播中" : timeLabel(state.duration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
