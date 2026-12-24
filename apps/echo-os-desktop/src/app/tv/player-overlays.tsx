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
import type { CinemaSubtitle } from "@/core/tv/cinema";
import type { PlaybackState } from "@/core/tv/playback";
import { timeLabel, type TVMedia } from "./player-types";

export function TVPlayerMpvCard({
  mpvPosition,
  mpvDuration,
  fallbackDuration,
  mpvPaused,
  togglePlay,
  seekBy,
  cycleSubtitle,
  cycleAudioTrack,
  onCaptureXRay,
  onExitMpv,
}: {
  mpvPosition: number;
  mpvDuration: number;
  fallbackDuration: number;
  mpvPaused: boolean;
  togglePlay: () => void;
  seekBy: (delta: number) => void;
  cycleSubtitle: () => void;
  cycleAudioTrack: () => void;
  onCaptureXRay: () => void;
  onExitMpv: () => void;
}) {
  return (
    <div
      className="tv-player-native-mpv-card"
      role="region"
      aria-label="MPV 硬件解码遥控"
    >
      <div className="tv-player-native-mpv-head">
        <Cpu size={18} aria-hidden="true" />
        <strong>MPV 原生硬件解码接管中</strong>
        <span>
          {timeLabel(mpvPosition)} /{" "}
          {timeLabel(mpvDuration || fallbackDuration)}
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
        <button type="button" data-tv-focus onClick={onCaptureXRay}>
          识图 X-Ray
        </button>
        <button type="button" data-tv-focus onClick={onExitMpv}>
          退出 MPV 回到网页端
        </button>
      </div>
    </div>
  );
}

export function TVPlayerNextOverlay({
  nextCountdown,
  nextEpisode,
  onPlayNext,
  onCancel,
}: {
  nextCountdown: number;
  nextEpisode: TVMedia;
  onPlayNext: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="tv-player-next-overlay" role="status">
      <span className="tv-cinema-episode-code">
        {nextCountdown} 秒后自动连播
      </span>
      <h3>{nextEpisode.title}</h3>
      <div className="tv-cinema-actions">
        <button type="button" data-tv-focus onClick={onPlayNext}>
          <SkipForward size={16} /> 立即播放下一集
        </button>
        <button type="button" data-tv-focus onClick={onCancel}>
          取消连播
        </button>
      </div>
    </div>
  );
}

export function TVPlayerEpisodeDrawer({
  seriesTitle,
  currentMediaId,
  episodes,
  onClose,
  onSelectEpisode,
}: {
  seriesTitle?: string;
  currentMediaId: string;
  episodes: TVMedia[];
  onClose: () => void;
  onSelectEpisode: (ep: TVMedia) => void;
}) {
  return (
    <div
      className="tv-player-episode-drawer"
      role="region"
      aria-label="播放选集列表"
    >
      <div className="tv-cinema-section-head" style={{ marginTop: 0 }}>
        <strong>{seriesTitle ? `${seriesTitle} · 选集` : "选集列表"}</strong>
        <button type="button" data-tv-focus data-tv-back onClick={onClose}>
          收起
        </button>
      </div>
      <div className="tv-player-episode-list">
        {episodes.map((ep) => {
          const active = ep.id === currentMediaId;
          return (
            <button
              key={ep.id}
              type="button"
              data-tv-focus
              aria-pressed={active}
              onClick={() => onSelectEpisode(ep)}
            >
              <span>{ep.episodeLabel ?? ep.title}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function TVPlayerTopBar({
  title,
  techBadges,
  nativeMpvAvailable,
  agentPrompt,
  onClose,
  onTriggerCinemaScene,
  onOpenPictureSettings,
  onOpenNativeMpv,
  onCaptureXRay,
  onAgent,
  revealHud,
  flash,
}: {
  title: string;
  techBadges: string[];
  nativeMpvAvailable: boolean;
  agentPrompt?: string;
  onClose: () => void;
  onTriggerCinemaScene?: () => void;
  onOpenPictureSettings?: () => void;
  onOpenNativeMpv: () => void;
  onCaptureXRay: () => void;
  onAgent: (prompt?: string) => void;
  revealHud: () => void;
  flash: (msg: string) => void;
}) {
  return (
    <div className="tv-player-top">
      <button data-tv-focus data-tv-back onClick={onClose}>
        <ArrowLeft />
        返回
      </button>
      <div className="tv-player-title-wrap">
        <h2>{title}</h2>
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
          onClick={onOpenNativeMpv}
        >
          <Cpu />
          硬件解码
        </button>
      )}
      <button
        type="button"
        data-tv-focus
        aria-label="识图"
        onClick={onCaptureXRay}
      >
        <ScanEye />
        识图
      </button>
      <button
        data-tv-focus
        onClick={() => (agentPrompt ? onAgent(agentPrompt) : onAgent())}
      >
        <Bot />
        Echo Agent
      </button>
    </div>
  );
}

export function TVPlayerControlsBar({
  media,
  state,
  nativeMpvActive,
  mpvPaused,
  mpvPosition,
  mpvDuration,
  useTranscode,
  subtitles,
  subtitleIndex,
  subtitleSizeLabel,
  subDelay,
  audioTrackCount,
  audioTrackIndex,
  drawerEpisodes,
  episodesOpen,
  aspectLabel,
  muted,
  rate,
  onRetry,
  onEnableTranscode,
  onDisableTranscode,
  onSeekTo,
  onSeekBy,
  onTogglePlay,
  onCycleSubtitle,
  onCycleSubSize,
  onAdjustSubtitleDelay,
  onCycleAudioTrack,
  onToggleEpisodes,
  onSelectMedia,
  onCycleAspect,
  onToggleMute,
  onCycleRate,
}: {
  media: TVMedia;
  state: PlaybackState;
  nativeMpvActive: boolean;
  mpvPaused: boolean;
  mpvPosition: number;
  mpvDuration: number;
  useTranscode: boolean;
  subtitles: CinemaSubtitle[];
  subtitleIndex: number;
  subtitleSizeLabel: string;
  subDelay: number;
  audioTrackCount: number;
  audioTrackIndex: number;
  drawerEpisodes: TVMedia[];
  episodesOpen: boolean;
  aspectLabel: string;
  muted: boolean;
  rate: number;
  onRetry: () => void;
  onEnableTranscode: () => void;
  onDisableTranscode?: () => void;
  onSeekTo: (pos: number) => void;
  onSeekBy: (delta: number) => void;
  onTogglePlay: () => void;
  onCycleSubtitle: () => void;
  onCycleSubSize: () => void;
  onAdjustSubtitleDelay: (delta: number) => void;
  onCycleAudioTrack: () => void;
  onToggleEpisodes: () => void;
  onSelectMedia?: (next: TVMedia) => void;
  onCycleAspect: () => void;
  onToggleMute: () => void;
  onCycleRate: () => void;
}) {
  return (
    <div className="tv-player-controls">
      {state.error ? (
        <div role="alert" className="tv-player-error">
          <p>{state.error}</p>
          <div
            className="tv-cinema-actions"
            style={{ justifyContent: "center" }}
          >
            <button data-tv-focus onClick={onRetry}>
              重新连接
            </button>
            {media.fallbackStreamUrl && !useTranscode && (
              <button data-tv-focus onClick={onEnableTranscode}>
                <Sparkles size={16} /> 兼容转码
              </button>
            )}
            {useTranscode && onDisableTranscode && (
              <button data-tv-focus onClick={onDisableTranscode}>
                切回原画
              </button>
            )}
          </div>
        </div>
      ) : (
        <p role="status">
          {nativeMpvActive
            ? mpvPaused
              ? "MPV 原画已暂停"
              : "MPV 原画播放中"
            : state.status === "loading"
              ? useTranscode
                ? "正在启动兼容播放…"
                : "正在打开原画视频…"
              : state.status === "buffering"
                ? "正在缓冲…"
                : state.status === "ended"
                  ? "播放结束"
                  : state.status === "paused"
                    ? "已暂停"
                    : useTranscode
                      ? "兼容播放中（H.264 / 双声道）"
                      : "原画播放中"}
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
          onChange={(e) => onSeekTo(Number(e.target.value))}
        />
      ) : (
        <div className="tv-player-live-bar">
          <span className="tv-cinema-badge tv-live-pill">直播 LIVE</span>
        </div>
      )}
      <div className="tv-playback-row">
        <span>
          {media.isLive
            ? "LIVE"
            : timeLabel(nativeMpvActive ? mpvPosition : state.position)}
        </span>
        <div className="tv-player-transport">
          <button
            data-tv-focus
            aria-label="后退 10 秒"
            onClick={() => onSeekBy(-10)}
          >
            <RotateCcw />
          </button>
          <button
            data-tv-focus
            aria-label={
              (nativeMpvActive ? !mpvPaused : state.status === "playing")
                ? "暂停"
                : "播放"
            }
            onClick={onTogglePlay}
          >
            {(nativeMpvActive ? !mpvPaused : state.status === "playing") ? (
              <Pause />
            ) : (
              <Play />
            )}
          </button>
          <button
            data-tv-focus
            aria-label="前进 10 秒"
            onClick={() => onSeekBy(10)}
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
                onClick={onCycleSubtitle}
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
                onClick={onCycleSubSize}
              >
                字号 {subtitleSizeLabel}
              </button>
              <button
                type="button"
                data-tv-focus
                aria-label="字幕提前 0.5 秒"
                onClick={() => onAdjustSubtitleDelay(-0.5)}
              >
                字幕 -0.5s
              </button>
              <button
                type="button"
                data-tv-focus
                aria-label="字幕延后 0.5 秒"
                onClick={() => onAdjustSubtitleDelay(0.5)}
              >
                字幕 +0.5s
                {subDelay !== 0
                  ? ` (${subDelay > 0 ? `+${subDelay}` : subDelay}s)`
                  : ""}
              </button>
            </>
          )}
          {(audioTrackCount > 1 || nativeMpvActive) && (
            <button
              type="button"
              data-tv-focus
              aria-label="切换音轨"
              onClick={onCycleAudioTrack}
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
              onClick={onToggleEpisodes}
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
            onClick={onCycleAspect}
          >
            <Maximize2 />
            {aspectLabel}
          </button>
          <button
            type="button"
            data-tv-focus
            aria-label={muted ? "取消静音" : "静音"}
            aria-pressed={muted}
            onClick={onToggleMute}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
          <button
            type="button"
            data-tv-focus
            aria-label="播放倍速"
            onClick={onCycleRate}
          >
            {rate}x
          </button>
          <span>
            {media.isLive
              ? "直播中"
              : timeLabel(
                  nativeMpvActive
                    ? mpvDuration || state.duration
                    : state.duration,
                )}
          </span>
        </div>
      </div>
    </div>
  );
}
