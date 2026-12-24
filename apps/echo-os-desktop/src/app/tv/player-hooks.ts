import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import { authHeaders } from "@/core/auth/api";
import { saveCinemaProgress } from "@/core/tv/cinema";
import { isRemoteBack } from "@/core/tv/navigation";
import {
  createBrowserPlayback,
  loadTrackedVideo,
  type PlaybackAdapter,
  type PlaybackState,
} from "@/core/tv/playback";
import {
  isHlsStreamUrl,
  isLoopbackHttpUrl,
  resolveAbsoluteMediaUrl,
  type TVMedia,
  type TVPlayerController,
} from "./player-types";

export function useTVPlayerMediaLifecycle({
  media,
  actor,
  activeUrl,
  video,
  adapter,
  setState,
  subtitleIndex,
  useStyledAss,
  nativeMpvActive,
  setNativeMpvActive,
  setMpvPaused,
  setMpvPosition,
  setMpvDuration,
  setNativeMpvAvailable,
  onPlaybackStateChange,
  onSelectMedia,
  nextCountdown,
  setNextCountdown,
  flash,
  stateDuration,
}: {
  media: TVMedia;
  actor: string;
  activeUrl: string;
  video: RefObject<HTMLVideoElement | null>;
  adapter: MutableRefObject<PlaybackAdapter | null>;
  setState: React.Dispatch<React.SetStateAction<PlaybackState>>;
  subtitleIndex: number;
  useStyledAss: boolean;
  nativeMpvActive: boolean;
  setNativeMpvActive: (v: boolean) => void;
  setMpvPaused: (v: boolean) => void;
  setMpvPosition: (v: number) => void;
  setMpvDuration: (v: number) => void;
  setNativeMpvAvailable: (v: boolean) => void;
  onPlaybackStateChange?: (status: "playing" | "paused" | "ended") => void;
  onSelectMedia?: (next: TVMedia) => void;
  nextCountdown: number | null;
  setNextCountdown: React.Dispatch<React.SetStateAction<number | null>>;
  flash: (msg: string) => void;
  stateDuration: number;
}) {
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
  }, [setNativeMpvAvailable]);

  useEffect(() => {
    const el = video.current;
    const tracks = el?.textTracks;
    if (!tracks) return;
    const syncModes = () => {
      for (let i = 0; i < tracks.length; i += 1) {
        const track = tracks[i];
        if (track) {
          track.mode =
            !useStyledAss && i === subtitleIndex ? "showing" : "disabled";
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
  }, [subtitleIndex, useStyledAss, media.id, activeUrl, video]);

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
  }, [actor, media.id, media.title, media.isLive, activeUrl, video, adapter, setState]);

  useEffect(() => {
    if (
      nextCountdown === null ||
      !media.nextEpisode ||
      !onSelectMedia
    )
      return;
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
  }, [nextCountdown, media.nextEpisode, onSelectMedia, setNextCountdown]);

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
            const finalDur = st.duration > 0 ? st.duration : stateDuration;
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
  }, [
    nativeMpvActive,
    media.id,
    media.isLive,
    media.sourceId,
    media.remoteItemId,
    stateDuration,
    flash,
    adapter,
    setMpvPaused,
    setMpvDuration,
    setMpvPosition,
    setNativeMpvActive,
  ]);

  useEffect(() => {
    return () => {
      if (nativeMpvActive) {
        void window.echo?.nativePlayer?.stop?.();
      }
    };
  }, [nativeMpvActive]);
}

export function useTVPlayerProgressSync({
  media,
  state,
  onPlaybackStateChange,
  onSelectMedia,
  setNextCountdown,
}: {
  media: TVMedia;
  state: PlaybackState;
  onPlaybackStateChange?: (status: "playing" | "paused" | "ended") => void;
  onSelectMedia?: (next: TVMedia) => void;
  setNextCountdown: React.Dispatch<React.SetStateAction<number | null>>;
}) {
  useEffect(() => {
    if (
      state.status === "playing" ||
      state.status === "paused" ||
      state.status === "ended"
    ) {
      onPlaybackStateChange?.(state.status);
    }
  }, [state.status, onPlaybackStateChange]);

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
      if (
        Math.abs(pos - snap.lastSentPos) < 1 &&
        completed === snap.lastSentCompleted
      ) {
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
    if (
      !flush ||
      media.isLive ||
      !Number.isFinite(state.duration) ||
      state.duration <= 0
    ) {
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
  }, [state.status, media.nextEpisode, onSelectMedia, setNextCountdown]);
}

export function useTVPlayerControllerAndKeys({
  root,
  video,
  adapter,
  covered,
  hudVisible,
  episodesOpen,
  setEpisodesOpen,
  subtitleCount,
  statePosition,
  nativeMpvActive,
  nextEpisode,
  onSelectMedia,
  onClose,
  onRegisterController,
  openNativeMpv,
  cycleSubtitle,
  cycleSubSize,
  adjustSubtitleDelay,
  cycleAspect,
  cycleAudioTrack,
  skipIntro,
  captureXRay,
  setMuted,
  setDucking,
  setRate,
  setMpvPaused,
  flash,
  revealHud,
}: {
  root: RefObject<HTMLDivElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  adapter: MutableRefObject<PlaybackAdapter | null>;
  covered: boolean;
  hudVisible: boolean;
  episodesOpen: boolean;
  setEpisodesOpen: (v: boolean) => void;
  subtitleCount: number;
  statePosition: number;
  nativeMpvActive: boolean;
  nextEpisode?: TVMedia | null;
  onSelectMedia?: (next: TVMedia) => void;
  onClose: () => void;
  onRegisterController?: (controller: TVPlayerController | null) => void;
  openNativeMpv: () => Promise<boolean>;
  cycleSubtitle: () => void;
  cycleSubSize: () => void;
  adjustSubtitleDelay: (deltaSeconds: number) => void;
  cycleAspect: () => void;
  cycleAudioTrack: () => void;
  skipIntro: () => void;
  captureXRay: () => Promise<void>;
  setMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setDucking: (ducked: boolean) => void;
  setRate: (rate: number) => void;
  setMpvPaused: (v: boolean) => void;
  flash: (msg: string) => void;
  revealHud: () => void;
}) {
  const controllerStateRef = useRef({
    position: 0,
    nativeMpvActive: false,
    nextEpisode,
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
    position: statePosition,
    nativeMpvActive,
    nextEpisode,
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
          const nextPos = Math.max(
            0,
            controllerStateRef.current.position + delta,
          );
          adapter.current?.seek(nextPos);
        }
        controllerStateRef.current.flash(
          delta > 0 ? `+${delta} 秒` : `${delta} 秒`,
        );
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
        controllerStateRef.current.flash(
          nextMuted ? "已静音" : "已取消静音",
        );
      },
      setDucking: (nextDucked) => {
        setDucking(nextDucked);
      },
      setRate: (nextRate) => {
        controllerStateRef.current.revealHud();
        setRate(nextRate);
        controllerStateRef.current.flash(`播放倍速 ${nextRate}x`);
      },
      cycleSubtitle: () => controllerStateRef.current.cycleSubtitle(),
      cycleSubSize: () => controllerStateRef.current.cycleSubSize(),
      adjustSubtitleDelay: (d) =>
        controllerStateRef.current.adjustSubtitleDelay(d),
      cycleAspect: () => controllerStateRef.current.cycleAspect(),
      cycleAudioTrack: () => controllerStateRef.current.cycleAudioTrack(),
      skipIntro: () => controllerStateRef.current.skipIntro(),
      captureXRay: () => controllerStateRef.current.captureXRay(),
      nextEpisode: () => {
        const { nextEpisode: ep, onSelectMedia: select } =
          controllerStateRef.current;
        if (ep && select) select(ep);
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
  }, [onRegisterController, adapter, setDucking, setMpvPaused, setMuted, setRate]);

  useEffect(() => {
    if (covered) return;
    const handler = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      revealHud();
      if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !hudVisible &&
        !(
          event.target instanceof Element &&
          event.target.closest('input[type="range"]')
        )
      ) {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.key === "ArrowRight" ? 10 : -10;
        adapter.current?.seek(statePosition + delta);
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
      if ((event.key === "s" || event.key === "S") && subtitleCount > 0) {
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
  }, [
    covered,
    hudVisible,
    statePosition,
    revealHud,
    flash,
    captureXRay,
    cycleAspect,
    cycleSubtitle,
    subtitleCount,
    episodesOpen,
    setEpisodesOpen,
    setMuted,
    adapter,
    root,
    video,
  ]);
}

export async function launchNativeMpvSession({
  mediaId,
  mediaTitle,
  activeUrl,
  startSeconds,
  subtitles,
  hdrPassthrough = false,
  audioPassthrough = false,
}: {
  mediaId: string;
  mediaTitle: string;
  activeUrl: string;
  startSeconds: number;
  subtitles: { url: string }[];
  hdrPassthrough?: boolean;
  audioPassthrough?: boolean;
}) {
  const launch = window.echo?.nativePlayer?.launch;
  if (typeof launch !== "function") return null;
  const targetUrl = resolveAbsoluteMediaUrl(activeUrl);
  const subUrls = subtitles
    .map((s) => resolveAbsoluteMediaUrl(s.url))
    .filter(Boolean);
  const hdrs = isLoopbackHttpUrl(targetUrl) ? authHeaders() : {};
  return launch({
    mediaId,
    title: mediaTitle,
    url: targetUrl,
    startSeconds: Math.floor(startSeconds || 0),
    subtitleUrls: subUrls,
    ...(Object.keys(hdrs).length > 0 ? { httpHeaders: hdrs } : {}),
    hdrPassthrough,
    audioPassthrough,
  });
}
