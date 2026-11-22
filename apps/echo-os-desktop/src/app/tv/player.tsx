import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  createBrowserPlayback,
  loadTrackedVideo,
  type PlaybackAdapter,
  type PlaybackState,
} from "@/core/tv/playback";
import { useTVDialogFocus } from "./use-tv-focus";

export type TVMedia = { id: string; title: string; url: string };
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
const HUD_HIDE_MS = 3500;
const TOAST_MS = 1100;

export function timeLabel(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

export function TVPlayer({
  media,
  actor,
  onClose,
  onAgent,
  covered,
}: {
  media: TVMedia;
  actor: string;
  onClose: () => void;
  onAgent: () => void;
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
  const hudOpen = hudVisible || state.status !== "playing" || Boolean(state.error);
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
    if (!video.current) return;
    const player = createBrowserPlayback(video.current);
    adapter.current = player;
    const unsubscribe = player.subscribe(setState);
    const stopTracking = loadTrackedVideo(player, actor, {
      id: media.id,
      title: media.title,
      url: media.url,
    });
    void player.play();
    return () => {
      stopTracking();
      unsubscribe();
      player.dispose();
      adapter.current = null;
    };
  }, [actor, media.id, media.title, media.url]);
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
  }, [covered, hudVisible, state.position, revealHud, flash]);
  const retry = () => {
    revealHud();
    adapter.current?.load(media.url, state.position);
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
        onClick={togglePlay}
      />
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
        <button data-tv-focus onClick={onClose}>
          <ArrowLeft />
          返回
        </button>
        <h2>{media.title}</h2>
        <button data-tv-focus onClick={onAgent}>
          <Bot />
          Echo Agent
        </button>
      </div>
      <div className="tv-player-controls">
        {state.error ? (
          <div role="alert" className="tv-player-error">
            <p>{state.error}</p>
            <button data-tv-focus onClick={retry}>
              重新连接
            </button>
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
        <div className="tv-playback-row">
          <span>{timeLabel(state.position)}</span>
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
            <span>{timeLabel(state.duration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
