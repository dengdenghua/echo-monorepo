import { useCallback, useEffect, useRef, useState } from "react";
import { SkipForward } from "lucide-react";
import {
  fetchCinemaPipelineCapabilities,
  type CinemaMediaPipelineCapabilities,
} from "@/core/tv/cinema-api";
import type { PlaybackAdapter, PlaybackState } from "@/core/tv/playback";
import type { TVAmbienceMode } from "@/core/tv/preferences";
import type { TVCapturedFrame } from "@/core/tv/tv-os";
import { TVAssSubtitleOverlay } from "./ass-overlay";
import {
  launchNativeMpvSession,
  useTVPlayerControllerAndKeys,
  useTVPlayerMediaLifecycle,
  useTVPlayerProgressSync,
} from "./player-hooks";
import {
  TVPlayerControlsBar,
  TVPlayerEpisodeDrawer,
  TVPlayerMpvCard,
  TVPlayerNextOverlay,
  TVPlayerTopBar,
} from "./player-overlays";
import {
  ASPECT_MODES,
  capturePlayerXRayFrame,
  HUD_HIDE_MS,
  PLAYBACK_RATES,
  resolveNextPlayerMedia,
  SUBTITLE_SIZES,
  timeLabel,
  TOAST_MS,
  type ExperimentalAudioTrackList,
  type TVMedia,
  type TVPlayerController,
} from "./player-types";
import { useTVDialogFocus } from "./use-tv-focus";

export { resolveNextPlayerMedia, timeLabel, type TVMedia, type TVPlayerController };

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
  const [pipelineCaps, setPipelineCaps] = useState<CinemaMediaPipelineCapabilities | null>(null);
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
  const activeSubtitle =
    subtitleIndex >= 0 ? subtitles[subtitleIndex] : undefined;
  const useStyledAss = Boolean(activeSubtitle?.styled_url);
  const activeUrl =
    useTranscode && media.fallbackStreamUrl ? media.fallbackStreamUrl : media.url;
  const techBadges = [
    ...(media.badges ?? []),
    ...(videoResolution && !(media.badges ?? []).includes(videoResolution)
      ? [videoResolution]
      : []),
    ...(useStyledAss ? ["ASS 特效字幕"] : []),
    ...(nativeMpvActive
      ? [
          "MPV 原画播放",
          ...(pipelineCaps?.hdr_passthrough_supported ? ["HDR 直通"] : []),
          ...(pipelineCaps?.audio_passthrough_supported ? ["音频直通"] : []),
        ]
      : useTranscode
        ? ["兼容播放 · H.264/双声道"]
        : ["原画播放"]),
  ];
  const hudOpen =
    hudVisible ||
    state.status !== "playing" ||
    Boolean(state.error) ||
    episodesOpen ||
    nativeMpvActive;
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
    if (
      state.status !== "playing" ||
      covered ||
      Boolean(state.error) ||
      nativeMpvActive
    )
      return;
    hudTimer.current = window.setTimeout(
      () => setHudVisible(false),
      HUD_HIDE_MS,
    );
  }, [state.status, state.error, covered, nativeMpvActive]);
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

  useTVPlayerMediaLifecycle({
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
    stateDuration: state.duration,
  });

  useTVPlayerProgressSync({
    media,
    state,
    onPlaybackStateChange,
    onSelectMedia,
    setNextCountdown,
  });

  useEffect(() => {
    let active = true;
    void fetchCinemaPipelineCapabilities().then((caps) => {
      if (active && caps) setPipelineCaps(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  const openNativeMpv = useCallback(async () => {
    adapter.current?.pause();
    const hdrPassthrough = Boolean(pipelineCaps?.hdr_passthrough_supported);
    const audioPassthrough = Boolean(pipelineCaps?.audio_passthrough_supported);
    const res = await launchNativeMpvSession({
      mediaId: media.id,
      mediaTitle: media.title,
      activeUrl,
      startSeconds: state.position || 0,
      subtitles,
      hdrPassthrough,
      audioPassthrough,
    });
    if (!res) return false;
    if (res.ok) {
      setNativeMpvActive(true);
      setMpvPosition(state.position || 0);
      setMpvDuration(state.duration || 0);
      setMpvPaused(false);
      flash(
        pipelineCaps?.recommended_mode === "mpv_hardware"
          ? "已移交原生 MPV 硬件解码"
          : "已移交原生 MPV 原画播放",
      );
      return true;
    }
    flash(res.error || "原生 MPV 启动失败");
    return false;
  }, [
    media.id,
    media.title,
    activeUrl,
    state.position,
    state.duration,
    subtitles,
    pipelineCaps,
    flash,
  ]);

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
    const frame = await capturePlayerXRayFrame({
      videoEl: el,
      mediaTitle: media.title,
      activeUrl,
      pos,
      nativeMpvActive,
      useStyledAss,
      activeAssCue: activeAssCueRef.current,
    });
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
      flash(
        next === -1
          ? "字幕已关闭"
          : `字幕：${subtitles[next]?.label ?? "外挂"}`,
      );
      return next;
    });
  }, [revealHud, nativeMpvActive, subtitles, flash]);

  const adjustSubtitleDelay = useCallback(
    (deltaSeconds: number) => {
      revealHud();
      if (nativeMpvActive) {
        void window.echo?.nativePlayer?.command?.(
          "sub_delay_delta",
          deltaSeconds,
        );
      }
      setSubDelay((prev) => {
        const next = Math.max(
          -10,
          Math.min(10, Number((prev + deltaSeconds).toFixed(1))),
        );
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
    const el = video.current as
      | (HTMLVideoElement & { audioTracks?: ExperimentalAudioTrackList })
      | null;
    const tracks = el?.audioTracks;
    if (!tracks || tracks.length <= 1) {
      flash(
        nativeMpvAvailable
          ? "当前仅单音轨，可切至 MPV 换多音轨"
          : "当前媒体仅包含默认音轨",
      );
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
    flash(
      `音轨：${chosen?.label || chosen?.language || `音轨 ${nextIdx + 1}`}`,
    );
  }, [
    revealHud,
    nativeMpvActive,
    nativeMpvAvailable,
    audioTrackIndex,
    flash,
  ]);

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
    const target = Math.min(
      Math.max(0, state.duration - 2),
      state.position + 90,
    );
    adapter.current?.seek(target);
    flash("已跳过片头 (+90 秒)");
  }, [revealHud, nativeMpvActive, state.duration, state.position, flash]);

  useTVPlayerControllerAndKeys({
    root,
    video,
    adapter,
    covered,
    hudVisible,
    episodesOpen,
    setEpisodesOpen,
    subtitleCount: subtitles.length,
    statePosition: state.position,
    nativeMpvActive,
    nextEpisode: media.nextEpisode,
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
    setDucking: setDucked,
    setRate,
    setMpvPaused,
    flash,
    revealHud,
  });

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
      const index = PLAYBACK_RATES.indexOf(
        prev as (typeof PLAYBACK_RATES)[number],
      );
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
        <TVPlayerMpvCard
          mpvPosition={mpvPosition}
          mpvDuration={mpvDuration}
          fallbackDuration={state.duration}
          mpvPaused={mpvPaused}
          togglePlay={togglePlay}
          seekBy={seekBy}
          cycleSubtitle={cycleSubtitle}
          cycleAudioTrack={cycleAudioTrack}
          onCaptureXRay={() => void captureXRay()}
          onExitMpv={() =>
            void window.echo?.nativePlayer
              ?.stop?.()
              .then(() => setNativeMpvActive(false))
          }
        />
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
        <TVPlayerNextOverlay
          nextCountdown={nextCountdown}
          nextEpisode={media.nextEpisode}
          onPlayNext={() => {
            const next = media.nextEpisode;
            setNextCountdown(null);
            if (next) onSelectMedia(next);
          }}
          onCancel={() => setNextCountdown(null)}
        />
      )}
      {episodesOpen && drawerEpisodes.length > 1 && onSelectMedia && (
        <TVPlayerEpisodeDrawer
          seriesTitle={media.seriesTitle}
          currentMediaId={media.id}
          episodes={drawerEpisodes}
          onClose={() => setEpisodesOpen(false)}
          onSelectEpisode={(ep) => {
            setEpisodesOpen(false);
            onSelectMedia(ep);
          }}
        />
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
      <TVPlayerTopBar
        title={media.title}
        techBadges={techBadges}
        nativeMpvAvailable={nativeMpvAvailable}
        agentPrompt={media.agentPrompt}
        onClose={onClose}
        onTriggerCinemaScene={onTriggerCinemaScene}
        onOpenPictureSettings={onOpenPictureSettings}
        onOpenNativeMpv={() => void openNativeMpv()}
        onCaptureXRay={() => void captureXRay()}
        onAgent={onAgent}
        revealHud={revealHud}
        flash={flash}
      />
      <TVPlayerControlsBar
        media={media}
        state={state}
        nativeMpvActive={nativeMpvActive}
        mpvPaused={mpvPaused}
        mpvPosition={mpvPosition}
        mpvDuration={mpvDuration}
        useTranscode={useTranscode}
        subtitles={subtitles}
        subtitleIndex={subtitleIndex}
        subtitleSizeLabel={subtitleSize.label}
        subDelay={subDelay}
        audioTrackCount={audioTrackCount}
        audioTrackIndex={audioTrackIndex}
        drawerEpisodes={drawerEpisodes}
        episodesOpen={episodesOpen}
        aspectLabel={aspectMode.label}
        muted={muted}
        rate={rate}
        onRetry={retry}
        onEnableTranscode={() => {
          setUseTranscode(true);
          flash("已切换至兼容播放（H.264 / 双声道）");
        }}
        onDisableTranscode={() => {
          setUseTranscode(false);
          flash("已切回原画播放");
        }}
        onSeekTo={(pos) => {
          revealHud();
          adapter.current?.seek(pos);
        }}
        onSeekBy={seekBy}
        onTogglePlay={togglePlay}
        onCycleSubtitle={cycleSubtitle}
        onCycleSubSize={cycleSubSize}
        onAdjustSubtitleDelay={adjustSubtitleDelay}
        onCycleAudioTrack={cycleAudioTrack}
        onToggleEpisodes={() => {
          revealHud();
          setEpisodesOpen((prev) => !prev);
        }}
        onSelectMedia={onSelectMedia}
        onCycleAspect={cycleAspect}
        onToggleMute={toggleMute}
        onCycleRate={cycleRate}
      />
    </div>
  );
}
