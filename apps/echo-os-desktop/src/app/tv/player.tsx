import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  ListVideo,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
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
};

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
  covered,
}: {
  media: TVMedia;
  actor: string;
  onClose: () => void;
  onAgent: (prompt?: string) => void;
  onSelectMedia?: (next: TVMedia) => void;
  covered: boolean;
}) {
  const root = useRef<HTMLDivElement>(null),
    video = useRef<HTMLVideoElement>(null),
    adapter = useRef<PlaybackAdapter | null>(null),
    hudTimer = useRef(0),
    toastTimer = useRef(0);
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
  const activeUrl =
    useTranscode && media.fallbackStreamUrl ? media.fallbackStreamUrl : media.url;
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
    setSubtitleIndex((media.subtitles?.length ?? 0) > 0 ? 0 : -1);
  }, [media.id, media.url, media.subtitles?.length]);
  useEffect(() => {
    const el = video.current;
    const tracks = el?.textTracks;
    if (!tracks) return;
    const syncModes = () => {
      for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        if (track) track.mode = i === subtitleIndex ? "showing" : "disabled";
      }
    };
    syncModes();
    tracks.addEventListener?.("addtrack", syncModes);
    tracks.addEventListener?.("removetrack", syncModes);
    return () => {
      tracks.removeEventListener?.("addtrack", syncModes);
      tracks.removeEventListener?.("removetrack", syncModes);
    };
  }, [subtitleIndex, media.id, activeUrl]);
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
  }, [covered, hudVisible, state.position, revealHud, flash, cycleAspect, cycleSubtitle, subtitles.length, episodesOpen]);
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
        onClick={togglePlay}
      >
        {subtitles.map((sub, idx) => (
          <track
            key={sub.id}
            kind="subtitles"
            src={sub.url}
            srcLang={sub.lang}
            label={sub.label}
            default={idx === subtitleIndex}
          />
        ))}
      </video>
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
        <h2>{media.title}</h2>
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
