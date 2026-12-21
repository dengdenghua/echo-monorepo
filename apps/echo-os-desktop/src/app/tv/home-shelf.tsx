import {
  isWallpaperDecoded,
  preloadWallpaperImage,
} from "@/appliance/desktop-wallpaper";
import { DEFAULT_TV_WALLPAPER_URL } from "@/core/tv/preferences";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Film as TvFilmIcon,
  Image as ImageIcon,
  Mic as TvMicIcon,
  Play,
  Sparkles as TvSparklesIcon,
} from "lucide-react";
import {
  dismissCrossScreenHandoff,
  type CrossScreenHandoff,
} from "@/core/ambient";
import type { TVPicturePreset } from "@/core/tv/preferences";
import { timeLabel } from "./player";
import { useTVDialogFocus } from "./use-tv-focus";

export const HOME_APPS = [
  {
    id: "echo",
    label: "Echo",
    description: "和回芽聊聊，或交给它一件事。",
    action: "和 Echo 聊聊",
  },
  {
    id: "library",
    label: "影视库",
    description: "在大屏幕上播放你的影片。",
    action: "打开影视库",
  },
  {
    id: "photos",
    label: "家庭相册",
    description: "在大屏欣赏家人与旅行照片。",
    action: "打开家庭相册",
  },
  {
    id: "apps",
    label: "应用",
    description: "打开常用工具，管理设备与插件。",
    action: "浏览应用",
  },
  {
    id: "computer",
    label: "Echo 的电脑",
    description: "预览 Echo 的工作模式桌面，打开即进入工作模式。",
    action: "预览工作模式",
  },
  {
    id: "settings",
    label: "设置",
    description: "调整壁纸、显示与大屏操作。",
    action: "打开设置",
  },
] as const;

export type TVHomeAction = (typeof HOME_APPS)[number]["id"];

export const HOME_SHORTCUTS = [
  {
    id: "search",
    label: "影片搜索",
    description: "按片名、演员或年份找到想看的影片。",
  },
  { id: "file", label: "本地播放", description: "直接播放设备上的视频文件。" },
  {
    id: "remote",
    label: "手机遥控",
    description: "扫码用手机作为触控板、键盘与语音遥控器。",
  },
  {
    id: "scenes",
    label: "智能场景",
    description: "一键切换观影、明亮与深夜护眼客厅联动。",
  },
  {
    id: "screensaver",
    label: "艺术屏保",
    description: "进入全屏家庭画框、极简时钟与环境屏保。",
  },
  {
    id: "sources",
    label: "媒体来源",
    description: "管理影片与照片所在的文件夹及网络共享。",
  },
] as const;

export type TVShortcutAction = (typeof HOME_SHORTCUTS)[number]["id"];

/** Top-shelf scene shown while each home tile has focus. */
export const SHELF_SCENES: Record<string, string> = {
  echo: DEFAULT_TV_WALLPAPER_URL,
  library: "/tv/wallpapers/orbit.webp",
  photos: "/echo/wallpaper-nature-2560.webp",
  apps: "/echo/wallpaper-glass-2560.webp",
  computer: "/echo/wallpaper-living-2560.webp",
  settings: "/echo/wallpaper-serenity-2560.webp",
  search: "/tv/shelf-search.webp",
  file: "/tv/shelf-file.webp",
  remote: "/tv/shelf-device.webp",
  scenes: "/tv/shelf-plugins.webp",
  screensaver: "/tv/shelf-wallpaper.webp",
  sources: "/tv/shelf-sources.webp",
};

export type TVShelfItem = {
  key: string;
  kind: "photo" | "video";
  name: string;
  photoURL?: string;
  originalPhotoURL?: string;
  videoURL?: string;
  position?: number;
  duration?: number;
  open: () => void;
};

export function displayName(filename: string) {
  return filename.replace(/\.[^./\\\s]{1,8}$/, "") || filename;
}

export function livingRoomMoment(hour: number): string {
  if (hour >= 5 && hour < 11) return "早安";
  if (hour >= 11 && hour < 14) return "中午好";
  if (hour >= 14 && hour < 18) return "下午好";
  return "晚上好";
}
/**
 * Double-buffered top-shelf scenes: at most two DOM blur layers exist during a
 * crossfade (`previous` + `current`), and the retired layer unmounts once the
 * transition completes so idle GPU memory stays minimal.
 */
export function ShelfScenes({
  scene,
  url,
  reduceMotion,
}: {
  scene: string;
  url?: string;
  reduceMotion: boolean;
}) {
  type Layer = { scene: string; url?: string };
  const [current, setCurrent] = useState<Layer>({ scene, url });
  const [previous, setPrevious] = useState<Layer | null>(null);
  useEffect(() => {
    if (current.scene === scene && current.url === url) return;
    let disposed = false;
    const reveal = () => {
      if (disposed) return;
      const instant =
        reduceMotion ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      setPrevious(instant || current.url === url ? null : current);
      setCurrent({ scene, url });
    };
    if (!url || isWallpaperDecoded(url) || import.meta.env.MODE === "test") {
      reveal();
    } else {
      // Let quick D-pad traversal skip intervening artwork. Never queue all
      // six full-resolution images while the viewer is at rest.
      const timer = window.setTimeout(() => {
        void preloadWallpaperImage(url).then(reveal);
      }, 65);
      return () => {
        disposed = true;
        clearTimeout(timer);
      };
    }
    return () => {
      disposed = true;
    };
  }, [current, scene, url, reduceMotion]);

  useEffect(() => {
    if (!previous) return;
    const timer = window.setTimeout(
      () => setPrevious(null),
      reduceMotion ? 0 : 550,
    );
    return () => window.clearTimeout(timer);
  }, [previous, reduceMotion]);

  return (
    <div className="tv-shelf-scenes" aria-hidden="true">
      {[previous, current].map(
        (layer, index) =>
          layer && (
            <span
              key={layer.scene + (layer.url ?? "")}
              className="tv-shelf-scene"
              data-scene={layer.scene}
              data-active={index === 1 || undefined}
              style={
                {
                  zIndex: index,
                  "--scene-art": layer.url ? `url("${layer.url}")` : undefined,
                } as CSSProperties
              }
            />
          ),
      )}
    </div>
  );
}

export function ShelfArtwork({
  src,
  original,
}: {
  src: string;
  original?: string;
}) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [requestOriginal, setRequestOriginal] = useState(false);
  const [originalReady, setOriginalReady] = useState(false);
  useEffect(() => {
    if (!original) return;
    const timer = window.setTimeout(() => setRequestOriginal(true), 450);
    return () => window.clearTimeout(timer);
  }, [original]);
  return (
    <>
      {!originalReady && !thumbnailFailed && (
        <img
          className="tv-shelf-media"
          alt=""
          src={src}
          onError={() => setThumbnailFailed(true)}
        />
      )}
      {requestOriginal && (
        <img
          className="tv-shelf-media"
          alt=""
          src={original}
          style={{ opacity: originalReady ? 1 : 0 }}
          onLoad={() => setOriginalReady(true)}
          onError={() => setRequestOriginal(false)}
        />
      )}
    </>
  );
}

export function MotionPreview({ item }: { item: TVShelfItem }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 850);
    return () => clearTimeout(timer);
  }, []);
  return ready ? (
    <video
      className="tv-shelf-media"
      src={item.videoURL}
      muted
      playsInline
      autoPlay
      aria-hidden
      style={{ opacity: 0 }}
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (Number.isFinite(v.duration) && v.duration > 0)
          v.currentTime = Math.min(
            item.position ?? 0,
            Math.max(0, v.duration - 1),
          );
      }}
      onPlaying={(e) => {
        e.currentTarget.style.opacity = "1";
      }}
      onEnded={(e) => {
        e.currentTarget.style.opacity = "0";
      }}
      onError={(e) => {
        e.currentTarget.style.opacity = "0";
      }}
    />
  ) : null;
}

export function TVHomeMomentButtons({
  remoteFocusable,
  momentAction,
  activePicturePreset,
  onAskEcho,
  onOpenEcho,
  onQuickPicturePreset,
}: {
  remoteFocusable: boolean;
  momentAction: { label: string; onClick: () => void } | null;
  activePicturePreset?: TVPicturePreset;
  onAskEcho?: () => void;
  onOpenEcho: () => void;
  onQuickPicturePreset?: (preset: "standard" | "cinema") => void;
}) {
  return (
    <>
      <button
        type="button"
        data-tv-focus={remoteFocusable || undefined}
        className="tv-moment-pill tv-moment-pill-voice"
        onClick={() => (onAskEcho ? onAskEcho() : onOpenEcho())}
      >
        <TvMicIcon aria-hidden />
        <span>语音召唤 Echo</span>
        <kbd>V</kbd>
      </button>
      {momentAction && (
        <button
          type="button"
          data-tv-focus={remoteFocusable || undefined}
          className="tv-moment-pill"
          onClick={momentAction.onClick}
        >
          <TvSparklesIcon aria-hidden />
          <span>{momentAction.label}</span>
        </button>
      )}
      {onQuickPicturePreset && (
        <button
          type="button"
          data-tv-focus={remoteFocusable || undefined}
          className="tv-moment-pill"
          aria-pressed={activePicturePreset === "cinema"}
          onClick={() =>
            onQuickPicturePreset(
              activePicturePreset === "cinema" ? "standard" : "cinema",
            )
          }
        >
          <TvFilmIcon aria-hidden />
          <span>
            {activePicturePreset === "cinema"
              ? "影院画质 · 已开启"
              : "一键影院画质"}
          </span>
        </button>
      )}
    </>
  );
}

export function TVHomeHandoffStrip({
  handoff,
  actor,
  covered,
  onAccept,
}: {
  handoff: CrossScreenHandoff;
  actor: string;
  covered: boolean;
  onAccept: () => void;
}) {
  return (
    <div
      className="tv-handoff-strip"
      data-testid="tv-home-handoff-strip"
      role="region"
      aria-label="桌面跨屏接力"
      inert={covered || undefined}
    >
      <span className="tv-ambient-dot" aria-hidden="true" />
      <div className="tv-handoff-strip-copy">
        <strong>{`来自桌面接力：${handoff.title}`}</strong>
        {handoff.summary && <span>{handoff.summary}</span>}
      </div>
      <div className="tv-handoff-strip-actions">
        <button
          type="button"
          className="tv-handoff-strip-btn tv-handoff-strip-primary"
          data-tv-focus
          onClick={onAccept}
        >
          打开 Echo 接力
        </button>
        <button
          type="button"
          className="tv-handoff-strip-btn"
          data-tv-focus
          aria-label="忽略桌面接力"
          onClick={() => dismissCrossScreenHandoff(handoff.id, actor)}
        >
          忽略
        </button>
      </div>
    </div>
  );
}

export function TVContinueRow({
  recent,
  frames,
  expanded,
  suppressInitialFocus,
  onWake,
  onChooseRecent,
}: {
  recent: TVShelfItem[];
  frames: ReadonlyMap<string, string>;
  expanded: boolean;
  suppressInitialFocus: { current: boolean };
  onWake: () => void;
  onChooseRecent: (item: TVShelfItem, button: HTMLButtonElement) => void;
}) {
  return (
    <section
      className="tv-continue"
      aria-label="继续上次"
      hidden={expanded}
      inert={expanded || undefined}
    >
      <h2>继续上次</h2>
      <div className="tv-resume-list">
        {recent.map((item) => {
          const photo = item.kind === "photo";
          const thumb =
            item.photoURL ?? (item.videoURL && frames.get(item.videoURL));
          return (
            <button
              key={item.key}
              data-tv-focus
              className="tv-resume-card"
              aria-label={`${photo ? "查看照片" : "继续播放"} ${item.name}`}
              onFocus={(event) => {
                if (!suppressInitialFocus.current) onWake();
                onChooseRecent(item, event.currentTarget);
              }}
              onPointerMove={(event) => {
                if (event.pointerType === "mouse")
                  onChooseRecent(item, event.currentTarget);
              }}
              onClick={item.open}
            >
              <span className="tv-resume-art" aria-hidden="true">
                {photo ? <ImageIcon /> : <Play />}
                {thumb && (
                  <img
                    loading="lazy"
                    src={thumb}
                    alt=""
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                )}
              </span>
              <span>
                <strong>{displayName(item.name)}</strong>
                <small>
                  {photo
                    ? "照片"
                    : `继续播放 · ${timeLabel(item.position ?? 0)}`}
                </small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function TVFolderDialog({
  name,
  inert,
  onClose,
  children,
}: {
  name: string;
  inert: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);
  return (
    <div
      ref={root}
      className="tv-organize"
      role="dialog"
      aria-modal="true"
      data-tv-dialog
      aria-label={name}
      inert={inert || undefined}
    >
      <div className="tv-organize-panel tv-folder-panel">
        <h2>{name}</h2>
        {children}
        <button data-tv-focus data-tv-back onClick={onClose}>
          返回
        </button>
      </div>
    </div>
  );
}
