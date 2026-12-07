import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronUp,
  FolderOpen,
  Image as ImageIcon,
  Play,
} from "lucide-react";
import { isRemoteBack } from "@/core/tv/navigation";
import {
  dismissCrossScreenHandoff,
  useCrossScreenHandoffs,
  type CrossScreenHandoff,
} from "@/core/ambient";
import { TVTileArt } from "./tile-art";
import { timeLabel } from "./player";
import {
  Film as TvFilmIcon,
  Mic as TvMicIcon,
  Sparkles as TvSparklesIcon,
} from "lucide-react";
import type { TVPicturePreset } from "@/core/tv/preferences";
import { useTVVideoStills } from "./video-still";
import { useTVDialogFocus } from "./use-tv-focus";

import { HomeEditor } from "./home-editor";
import { readHomeLayout, entryId, type HomeEntry } from "./home-layout";

const apps = [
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
export type TVHomeAction = (typeof apps)[number]["id"];

const shortcuts = [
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
export type TVShortcutAction = (typeof shortcuts)[number]["id"];

/** Top-shelf scene shown while each home tile has focus. */
const shelfScenes: Record<string, string> = {
  echo: "/tv/echo-cove.webp",
  library: "/tv/shelf-library.webp",
  photos: "/tv/shelf-wallpaper.webp",
  apps: "/tv/shelf-apps.webp",
  computer: "/tv/shelf-computer.webp",
  settings: "/tv/shelf-settings.webp",
  search: "/tv/shelf-search.webp",
  file: "/tv/shelf-file.webp",
  remote: "/tv/shelf-device.webp",
  scenes: "/tv/shelf-plugins.webp",
  screensaver: "/tv/shelf-wallpaper.webp",
  sources: "/tv/shelf-sources.webp",
};

/**
 * Double-buffered top-shelf scenes: at most two DOM blur layers exist during a
 * crossfade (`previous` + `current`), and the retired layer unmounts once the
 * transition completes so idle GPU memory stays minimal.
 */
function ShelfScenes({ scene }: { scene: string }) {
  const [layers, setLayers] = useState<{
    current: string;
    previous: string | null;
    z: number;
  }>({ current: scene, previous: null, z: 2 });

  useEffect(() => {
    if (scene === layers.current) return;
    setLayers((prev) => ({
      current: scene,
      previous: prev.current,
      z: prev.z + 1,
    }));
  }, [scene, layers.current]);

  useEffect(() => {
    if (!layers.previous) return;
    const timer = window.setTimeout(() => {
      setLayers((prev) => (prev.previous ? { ...prev, previous: null } : prev));
    }, 700);
    return () => window.clearTimeout(timer);
  }, [layers.previous, layers.current]);

  const activeLayers = layers.previous
    ? [
        { id: layers.previous, z: layers.z - 1, active: false },
        { id: layers.current, z: layers.z, active: true },
      ]
    : [{ id: layers.current, z: layers.z, active: true }];

  return (
    <div className="tv-shelf-scenes" aria-hidden="true">
      {activeLayers.map((layer) => (
        <span
          key={layer.id}
          className="tv-shelf-scene"
          data-scene={layer.id}
          data-active={layer.active || undefined}
          style={
            {
              zIndex: layer.z,
              "--scene-art": shelfScenes[layer.id]
                ? `url("${shelfScenes[layer.id]}")`
                : undefined,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/* tvOS-style focus: the focused tile tilts toward the pointer, a specular
   sheen follows it and the artwork counter-shifts for parallax. Values are
   written as CSS variables at most once per animation frame. */
const pointerAt = new WeakMap<HTMLElement, { x: number; y: number }>();
const tiltFrame = new WeakMap<HTMLElement, number>();
const TILT_DEG = 8;
const SHIFT_PX = 5;

function motionReduced(element: HTMLElement) {
  return (
    element.closest<HTMLElement>(".echo-tv")?.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function trackTilt(button: HTMLElement, x: number, y: number) {
  pointerAt.set(button, { x, y });
  if (tiltFrame.has(button)) return;
  tiltFrame.set(
    button,
    requestAnimationFrame(() => {
      tiltFrame.delete(button);
      const point = pointerAt.get(button);
      if (!point || !button.isConnected || !button.hasAttribute("data-pointer"))
        return;
      const surface = button.firstElementChild;
      const box = button.getBoundingClientRect();
      const width =
        (surface instanceof HTMLElement && surface.offsetWidth) || box.width;
      const height =
        (surface instanceof HTMLElement && surface.offsetHeight) || box.height;
      if (!width || !height) return;
      const clamp = (value: number) => Math.min(1, Math.max(0, value));
      const px = clamp((point.x - box.left) / width);
      const py = clamp((point.y - box.top) / height);
      const nx = px * 2 - 1,
        ny = py * 2 - 1;
      const style = button.style;
      style.setProperty("--tv-tilt-x", (-ny * TILT_DEG).toFixed(2));
      style.setProperty("--tv-tilt-y", (nx * TILT_DEG).toFixed(2));
      style.setProperty("--tv-sheen-x", `${(px * 100).toFixed(1)}%`);
      style.setProperty("--tv-sheen-y", `${(py * 100).toFixed(1)}%`);
      style.setProperty("--tv-shift-x", (-nx * SHIFT_PX).toFixed(2));
      style.setProperty("--tv-shift-y", (-ny * SHIFT_PX).toFixed(2));
    }),
  );
}

function resetTilt(button: HTMLElement) {
  const frame = tiltFrame.get(button);
  if (frame !== undefined) cancelAnimationFrame(frame);
  tiltFrame.delete(button);
  pointerAt.delete(button);
  button.removeAttribute("data-pointer");
  for (const name of [
    "--tv-tilt-x",
    "--tv-tilt-y",
    "--tv-sheen-x",
    "--tv-sheen-y",
    "--tv-shift-x",
    "--tv-shift-y",
  ])
    button.style.removeProperty(name);
}

function pointTile(event: ReactPointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  const button = event.currentTarget;
  // Like the tvOS focus engine, the pointer moves focus. Synthetic moves
  // (sent after scrolling) carry no movement and must not steal focus.
  if (document.activeElement !== button && (event.movementX || event.movementY))
    button.focus({ preventScroll: true });
  button.setAttribute("data-pointer", "");
  if (!motionReduced(button)) trackTilt(button, event.clientX, event.clientY);
}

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

function displayName(filename: string) {
  return filename.replace(/\.[^./\\\s]{1,8}$/, "") || filename;
}

function ShelfArtwork({ src, original }: { src: string; original?: string }) {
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

function setFocusLight(
  button: HTMLButtonElement,
  previous: EventTarget | null,
) {
  if (!(previous instanceof HTMLElement)) {
    button.style.removeProperty("--tv-light-origin");
    return;
  }
  const from = previous.getBoundingClientRect();
  const to = button.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const distance = Math.max(Math.abs(dx), Math.abs(dy), 1);
  button.style.setProperty(
    "--tv-light-origin",
    `${50 + (48 * dx) / distance}% ${50 + (48 * dy) / distance}%`,
  );
}

function MotionPreview({ item }: { item: TVShelfItem }) {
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

function livingRoomMoment(hour: number): {
  greeting: string;
  subtitle: string;
} {
  if (hour >= 5 && hour < 11) {
    return {
      greeting: "早安 · 客厅准备就绪",
      subtitle: "一句语音，即可唤醒今天的事与影",
    };
  }
  if (hour >= 11 && hour < 14) {
    return {
      greeting: "午间轻松一刻",
      subtitle: "大屏与工作台实时联通",
    };
  }
  if (hour >= 14 && hour < 18) {
    return {
      greeting: "下午客厅空间",
      subtitle: "随时续播或向 Echo 口述想法",
    };
  }
  if (hour >= 18 && hour < 22) {
    return {
      greeting: "晚间影院时刻",
      subtitle: "一键切换护眼影院画质，沉浸开映",
    };
  }
  return {
    greeting: "深夜静谧模式",
    subtitle: "柔和光源 · 低声语音即刻响应",
  };
}

export function TVHome({
  returnTile,
  actor,
  reduceMotion,
  movies,
  onOpen,
  onShortcut,
  onAcceptHandoff,
  onAskEcho,
  activePicturePreset,
  onQuickPicturePreset,
  currentHour,
  unavailable,
  recent,
  movie,
  covered,
}: {
  returnTile: string;
  actor: string;
  reduceMotion: boolean;
  movies: TVShelfItem[];
  onOpen: (app: TVHomeAction) => void;
  onShortcut: (app: TVShortcutAction) => void;
  onAcceptHandoff?: (handoff: CrossScreenHandoff) => void;
  onAskEcho?: () => void;
  activePicturePreset?: TVPicturePreset;
  onQuickPicturePreset?: (preset: "standard" | "cinema") => void;
  currentHour?: number;
  unavailable: boolean;
  recent: TVShelfItem[];
  movie?: TVShelfItem;
  covered: boolean;
}) {
  const storageKey = "echo.tv.grid." + actor;
  const desktopToTvHandoffs = useCrossScreenHandoffs("desktop-to-tv", actor);
  const topDesktopHandoff = desktopToTvHandoffs[0] ?? null;
  const moment = livingRoomMoment(currentHour ?? new Date().getHours());
  const featuredMovie = movie ?? movies[0];
  const momentRecentPhoto = recent[0];
  const momentAction = topDesktopHandoff
    ? {
        label: `接力：${topDesktopHandoff.title}`,
        onClick: () => {
          if (onAcceptHandoff) onAcceptHandoff(topDesktopHandoff);
          else onOpen("echo");
        },
      }
    : featuredMovie
      ? {
          label: `${movie ? "续播" : "播放"}：${displayName(featuredMovie.name)}`,
          onClick: () => onOpen("library"),
        }
      : momentRecentPhoto
        ? {
            label: `最近照片：${displayName(momentRecentPhoto.name)}`,
            onClick: () => onOpen("photos"),
          }
        : null;
  const renderMomentButtons = (remoteFocusable: boolean) => (
    <>
      <button
        type="button"
        data-tv-focus={remoteFocusable || undefined}
        className="tv-moment-pill tv-moment-pill-voice"
        onClick={() => (onAskEcho ? onAskEcho() : onOpen("echo"))}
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
  const [layout, setLayout] = useState(() =>
    readHomeLayout(
      storageKey,
      [...apps, ...shortcuts].map((x) => x.id),
    ),
  );
  const [folderId, setFolder] = useState(() => {
    const parent = layout.find(
      (e) => typeof e !== "string" && e.items.includes(returnTile),
    );
    return parent && typeof parent !== "string" ? parent.id : "";
  });
  const [editId, setEdit] = useState("");
  const [browseKey, setBrowse] = useState("");
  const [shelfTile, setShelfTile] = useState("echo");
  const folder = layout.find((x) => typeof x !== "string" && x.id === folderId);
  const label = (id: string) =>
    [...apps, ...shortcuts].find((x) => x.id === id)?.label ??
    layout
      .map((x) => (typeof x === "string" ? null : x))
      .find((x) => x?.id === id)?.name ??
    id;
  const focusId = useRef(returnTile);
  const [selected, setSelected] = useState<TVHomeAction>("echo");
  const [recentKey, setRecentKey] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [ambient, setAmbient] = useState(() => !returnTile);
  const suppressInitialFocus = useRef(true);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const home = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLDivElement>(null);
  const shortcutGrid = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const restoreOrigin = useRef(false);
  const app = apps.find((item) => item.id === selected)!;
  const currentFeature =
    recent.find((item) => item.key === recentKey) ??
    (shelfTile === "library" ? movie : undefined);
  const shelfItems = [
    currentFeature,
    ...(shelfTile === "library"
      ? [...recent.filter((x) => x.kind === "video" && x.videoURL), ...movies]
      : recent),
  ].filter(
    (item, index, all): item is TVShelfItem =>
      !!item && all.findIndex((x) => x?.key === item.key) === index,
  );
  const feature =
    (expanded && shelfItems.find((x) => x.key === browseKey)) || currentFeature;
  useEffect(() => {
    const element = home.current;
    const edit = (e: Event) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-home-id]",
      )?.dataset.homeId;
      if (id) {
        focusId.current = id;
        setEdit(id);
      }
    };
    element?.addEventListener("tv-edit-tile", edit);
    return () => element?.removeEventListener("tv-edit-tile", edit);
  }, []);
  useLayoutEffect(() => {
    if (editId || covered) {
      suppressInitialFocus.current = false;
      return;
    }
    const target =
      focusId.current &&
      Array.from(
        home.current?.querySelectorAll<HTMLButtonElement>("[data-home-id]") ??
          [],
      ).find(
        (b) =>
          b.dataset.homeId === focusId.current &&
          !b.closest("[hidden],[inert]"),
      );
    if (target) {
      target.focus();
      focusId.current = "";
    } else if (folderId) {
      home.current
        ?.querySelector<HTMLElement>(".tv-folder-panel button")
        ?.focus();
    } else if (
      suppressInitialFocus.current &&
      !home.current?.contains(document.activeElement)
    ) {
      home.current
        ?.querySelector<HTMLButtonElement>("[data-tv-initial]")
        ?.focus({ preventScroll: true });
    }
    suppressInitialFocus.current = false;
  }, [layout, editId, folderId, covered]);

  const ambientBlocked =
    expanded || Boolean(editId) || Boolean(folderId) || covered;
  const isAmbient = ambient && !ambientBlocked;
  const prevAmbient = useRef(isAmbient);
  useEffect(() => {
    if (isAmbient && !prevAmbient.current) {
      home.current
        ?.querySelector<HTMLButtonElement>('[data-home-id="echo"]')
        ?.focus({ preventScroll: true });
    }
    prevAmbient.current = isAmbient;
  }, [isAmbient]);

  useEffect(() => {
    if (ambientBlocked) return;
    const IDLE_MS = 15_000;
    let idleTimer = ambient
      ? 0
      : window.setTimeout(() => setAmbient(true), IDLE_MS);
    const wake = () => {
      setAmbient(false);
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => setAmbient(true), IDLE_MS);
    };
    const onPointerMove = (e: PointerEvent) => {
      const moved =
        Boolean(e.movementX || e.movementY) ||
        (lastPointer.current !== null
          ? e.clientX !== lastPointer.current.x ||
            e.clientY !== lastPointer.current.y
          : e.clientX !== 0 || e.clientY !== 0);
      lastPointer.current = { x: e.clientX, y: e.clientY };
      if (moved) wake();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isRemoteBack(e.key)) return;
      wake();
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("wheel", wake, { passive: true });
    window.addEventListener("touchstart", wake, { passive: true });
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("wheel", wake);
      window.removeEventListener("touchstart", wake);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [ambient, ambientBlocked]);
  const sources = useMemo(() => {
    if (covered) return [];
    const urls = new Map<string, number>();
    for (const item of [movie, ...recent]) {
      if (item?.videoURL) urls.set(item.videoURL, item.position ?? 0);
    }
    return Array.from(urls, ([url, position]) => ({ url, position }));
  }, [movie, recent, covered]);
  const frames = useTVVideoStills(sources);
  const latestPhoto = recent.find((item) => item.kind === "photo");
  const art =
    feature?.photoURL ??
    (feature?.videoURL && frames.get(feature.videoURL)) ??
    (!feature && shelfTile === "photos" ? latestPhoto?.photoURL : undefined);
  const originalArt =
    feature?.originalPhotoURL ??
    (!feature && shelfTile === "photos"
      ? latestPhoto?.originalPhotoURL
      : undefined);
  const chooseApp = (id: TVHomeAction, button: HTMLButtonElement) => {
    setSelected(id);
    setShelfTile(id);
    setRecentKey("");
    origin.current = button;
  };
  const chooseRecent = (item: TVShelfItem, button: HTMLButtonElement) => {
    setRecentKey(item.key);
    origin.current = button;
  };
  const activate = () => {
    if (feature) feature.open();
    else {
      const button =
        origin.current ??
        launcher.current?.querySelector<HTMLButtonElement>("[data-tv-home]");
      closePreview();
      button?.click();
    }
  };
  const closePreview = () => {
    restoreOrigin.current = true;
    setBrowse("");
    setExpanded(false);
  };
  const title = label(shelfTile);
  const shelfShortcut = shortcuts.find((x) => x.id === shelfTile);
  const scene = feature ? "media" : shelfTile;
  useEffect(() => {
    // Warm only primary row-1 scene backgrounds so focus crossfades without bloating memory.
    const timer = window.setTimeout(() => {
      for (const item of apps) {
        const src = shelfScenes[item.id];
        if (!src) continue;
        const image = new Image();
        image.decoding = "async";
        image.src = src;
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, []);
  const actionLabel = feature
    ? feature.kind === "photo"
      ? "打开照片"
      : feature.position
        ? `从 ${timeLabel(feature.position)} 继续`
        : "播放影片"
    : shelfTile === selected
      ? app.action
      : "打开" + title;

  useLayoutEffect(() => {
    if (expanded) action.current?.focus();
    else if (restoreOrigin.current) {
      restoreOrigin.current = false;
      const entry = origin.current?.isConnected
        ? origin.current
        : launcher.current?.querySelector<HTMLButtonElement>("[data-tv-home]");
      entry?.focus();
    }
  }, [expanded]);

  useLayoutEffect(() => {
    const card = document.activeElement;
    if (
      !(card instanceof HTMLElement) ||
      card !== origin.current ||
      !home.current?.contains(card) ||
      !card.matches(".tv-launcher-app, .tv-resume-card")
    )
      return;
    const bounds = card.getBoundingClientRect();
    const rail = card.closest(".tv-resume-list")?.getBoundingClientRect();
    if (
      bounds.bottom > window.innerHeight ||
      bounds.top < 0 ||
      (rail && (bounds.left < rail.left || bounds.right > rail.right))
    )
      card.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
  }, [selected, recentKey]);

  const tile = (entry: HomeEntry, top: boolean, initial: boolean) => {
    const id = entryId(entry),
      app = apps.find((x) => x.id === id),
      shortcut = shortcuts.find((x) => x.id === id);
    const select = (button: HTMLButtonElement) => {
      if (app) chooseApp(app.id, button);
      else {
        setShelfTile(id);
        setRecentKey("");
        origin.current = button;
      }
    };
    return (
      <button
        key={id}
        data-home-id={id}
        data-tv-focus
        data-tv-initial={initial || undefined}
        data-tv-home={initial || undefined}
        data-action={shortcut?.id}
        data-label={label(id)}
        aria-label={id === "echo" ? "呼出 Echo" : label(id)}
        className={app ? "tv-launcher-app tv-tone-" + id : "tv-shortcut"}
        onFocus={(e) => {
          if (
            !suppressInitialFocus.current &&
            !(initial && e.relatedTarget === null)
          ) {
            setAmbient(false);
          }
          setFocusLight(e.currentTarget, e.relatedTarget);
          select(e.currentTarget);
        }}
        onPointerMove={pointTile}
        onPointerLeave={(e) => resetTilt(e.currentTarget)}
        onBlur={(e) => resetTilt(e.currentTarget)}
        onContextMenu={(e) => {
          e.preventDefault();
          focusId.current = id;
          setEdit(id);
        }}
        onKeyDown={(e) => {
          if (
            top &&
            !folderId &&
            e.key === "ArrowUp" &&
            e.currentTarget.offsetTop ===
              (launcher.current?.firstElementChild as HTMLElement)?.offsetTop
          ) {
            e.preventDefault();
            select(e.currentTarget);
            setExpanded(true);
          }
        }}
        onClick={() => {
          if (app) onOpen(app.id);
          else if (shortcut) onShortcut(shortcut.id);
          else {
            setFolder(id);
            focusId.current = "";
          }
        }}
      >
        {app ? (
          <span className="tv-app-tile" aria-hidden>
            <TVTileArt app={app.id} />
          </span>
        ) : (
          <span className="tv-shortcut-art" aria-hidden>
            {shortcut ? <TVTileArt app={shortcut.id} /> : <FolderOpen />}
          </span>
        )}
      </button>
    );
  };
  return (
    <section
      ref={home}
      className="tv-home"
      aria-label="娱乐模式首页"
      data-ambient={isAmbient ? "true" : "false"}
      data-covered={covered ? "true" : undefined}
      data-selected-app={shelfTile}
      data-shelf-kind={feature?.kind ?? "app"}
      data-preview-expanded={expanded}
      data-unavailable={
        (unavailable && !feature && selected === "echo") || undefined
      }
      onKeyDown={(event) => {
        if (
          !covered &&
          !editId &&
          !folderId &&
          !expanded &&
          !event.defaultPrevented &&
          isRemoteBack(event.key)
        ) {
          event.preventDefault();
          setAmbient((current) => {
            const next = !current;
            const shell = home.current?.closest<HTMLElement>(".echo-tv");
            if (next && shell && shell.scrollTop > 0) {
              shell.scrollTo({
                top: 0,
                behavior: reduceMotion ? "instant" : "smooth",
              });
            }
            return next;
          });
          return;
        }
        const card = event.target;
        if (
          covered ||
          editId ||
          folderId ||
          expanded ||
          event.defaultPrevented ||
          !(card instanceof HTMLButtonElement)
        )
          return;
        const primary = launcher.current,
          secondary = shortcutGrid.current;
        if (!primary || !secondary) return;
        const group = card.parentElement;
        if (group !== primary && group !== secondary) return;
        const items = Array.from(group.children);
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          const direction = event.key === "ArrowRight" ? 1 : -1;
          if (
            !items.some(
              (other) =>
                other instanceof HTMLButtonElement &&
                other.offsetTop === card.offsetTop &&
                (other.offsetLeft - card.offsetLeft) * direction > 0,
            )
          )
            event.preventDefault();
          return;
        }
        const goDown = group === primary && event.key === "ArrowDown";
        const goUp = group === secondary && event.key === "ArrowUp";
        if (!goDown && !goUp) return;
        // Wrapped grids keep the existing geometric navigation between visual rows.
        if (
          ![primary, secondary].every((grid) => {
            const first = grid.firstElementChild,
              last = grid.lastElementChild;
            return (
              first instanceof HTMLElement &&
              last instanceof HTMLElement &&
              first.offsetTop === last.offsetTop
            );
          })
        )
          return;
        const targetRow = (goDown ? secondary : primary).children;
        const next =
          targetRow[Math.min(items.indexOf(card), targetRow.length - 1)];
        if (!(next instanceof HTMLButtonElement)) return;
        event.preventDefault();
        next.focus({ preventScroll: true });
        const behavior =
          reduceMotion ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth";
        if (goUp)
          card.closest<HTMLElement>(".echo-tv")?.scrollTo({ top: 0, behavior });
        else
          next.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            behavior,
          });
      }}
    >
      <ShelfScenes scene={scene} />
      <div className="tv-home-lead">
        <div
          className="tv-top-shelf"
          role={expanded ? "dialog" : undefined}
          aria-modal={expanded || undefined}
          data-tv-dialog={(expanded && !covered) || undefined}
          inert={(expanded && covered) || undefined}
          aria-label={`${feature ? displayName(feature.name) : title}预览`}
          onKeyDown={(event) => {
            if (
              !covered &&
              expanded &&
              event.target === action.current &&
              feature &&
              shelfItems.length > 1 &&
              (event.key === "ArrowRight" || event.key === "ArrowLeft")
            ) {
              event.preventDefault();
              const index = shelfItems.findIndex((x) => x.key === feature.key);
              setBrowse(
                shelfItems[
                  (index +
                    (event.key === "ArrowRight" ? 1 : -1) +
                    shelfItems.length) %
                    shelfItems.length
                ]!.key,
              );
              return;
            }
            if (
              !covered &&
              expanded &&
              (event.key === "ArrowRight" || event.key === "ArrowLeft")
            ) {
              const row = (event.target as HTMLElement | null)?.closest(
                ".tv-shelf-actions-row",
              );
              if (row) {
                const buttons = Array.from(
                  row.querySelectorAll<HTMLButtonElement>("button[data-tv-focus]"),
                ).filter((btn) => !btn.hidden);
                const idx = buttons.indexOf(event.target as HTMLButtonElement);
                if (idx >= 0 && buttons.length > 1) {
                  event.preventDefault();
                  const next =
                    buttons[
                      (idx +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        buttons.length) %
                        buttons.length
                    ];
                  next?.focus();
                  return;
                }
              }
            }
            if (!covered && expanded && event.key === "ArrowUp") {
              const expandedBar =
                event.currentTarget.querySelector<HTMLElement>(
                  '[data-testid="tv-moment-bar-expanded"]',
                );
              if (event.target === action.current) {
                const firstMomentButton =
                  expandedBar?.querySelector<HTMLButtonElement>(
                    "button:not([hidden]):not([disabled])",
                  );
                if (firstMomentButton) {
                  event.preventDefault();
                  firstMomentButton.focus();
                  return;
                }
                const backButton =
                  event.currentTarget.querySelector<HTMLButtonElement>(
                    ".tv-preview-back",
                  );
                if (backButton) {
                  event.preventDefault();
                  backButton.focus();
                  return;
                }
              }
              if (
                expandedBar &&
                (event.target as HTMLElement | null)?.closest(
                  '[data-testid="tv-moment-bar-expanded"]',
                )
              ) {
                const backButton =
                  event.currentTarget.querySelector<HTMLButtonElement>(
                    ".tv-preview-back",
                  );
                if (backButton) {
                  event.preventDefault();
                  backButton.focus();
                  return;
                }
              }
            }
            if (
              !covered &&
              expanded &&
              (event.key === "ArrowDown" || isRemoteBack(event.key))
            ) {
              event.preventDefault();
              closePreview();
            }
          }}
        >
          {!covered && art && (
            <ShelfArtwork
              key={art}
              src={art}
              original={originalArt}
            />
          )}
          {!covered &&
            !reduceMotion &&
            !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
            !editId &&
            !folderId &&
            feature?.videoURL && (
              <MotionPreview key={feature.videoURL} item={feature} />
            )}
          <div className="tv-shelf-copy">
            {feature ? (
              <span className="tv-shelf-kicker">
                {feature.kind === "photo" ? "最近照片" : "影视库"}
              </span>
            ) : (
              !expanded && (
                <p
                  className="tv-moment-eyebrow"
                  data-testid="tv-moment-eyebrow"
                >
                  {moment.greeting} · {moment.subtitle}
                </p>
              )
            )}
            <h1
              key={"title:" + (feature ? feature.key : shelfTile)}
              className="tv-shelf-title"
            >
              {feature ? displayName(feature.name) : title}
            </h1>
            {feature ? (
              feature.kind === "video" &&
              !!feature.duration && (
                <p className="tv-shelf-description">
                  全片 {timeLabel(feature.duration)}
                </p>
              )
            ) : (
              <p
                key={"description:" + shelfTile}
                className="tv-shelf-description"
              >
                {shelfTile !== selected
                  ? (shelfShortcut?.description ?? "")
                  : app.id === "echo" && unavailable
                    ? "暂时无法连接设备服务"
                    : app.description}
              </p>
            )}
            {!expanded && (
              <div className="tv-moment-bar" data-testid="tv-moment-bar">
                {renderMomentButtons(false)}
              </div>
            )}
            <div className="tv-shelf-actions-row">
              <button
                ref={action}
                className="tv-shelf-action"
                data-tv-focus
                data-tv-initial={expanded || undefined}
                hidden={!expanded}
                onClick={activate}
              >
                {feature?.kind === "video" ? (
                  <Play aria-hidden />
                ) : (
                  <ArrowRight aria-hidden />
                )}
                {actionLabel}
              </button>
              {expanded && (
                <div
                  className="tv-moment-bar tv-moment-bar-expanded"
                  data-testid="tv-moment-bar-expanded"
                >
                  {renderMomentButtons(true)}
                </div>
              )}
            </div>
          </div>
          {expanded ? (
            <button
              className="tv-preview-back"
              data-tv-focus
              data-tv-back
              onClick={closePreview}
              aria-label="退出全屏预览"
            >
              <ArrowLeft aria-hidden /> 返回
            </button>
          ) : (
            <button
              className="tv-shelf-expand"
              data-tv-focus
              aria-label="全屏预览"
              aria-haspopup="dialog"
              onClick={() => setExpanded(true)}
              onKeyDown={(event) => {
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setExpanded(true);
                }
              }}
            >
              <ChevronUp aria-hidden /> 向上全屏
            </button>
          )}
        </div>
        <div
          className="tv-ambient-whisper"
          data-handoff={topDesktopHandoff ? "true" : undefined}
          aria-hidden="true"
        >
          <span className="tv-ambient-dot" />
          <span>
            {topDesktopHandoff
              ? `桌面投送了「${topDesktopHandoff.title}」· 按确认键呼出 Echo 接力`
              : "移动指针或按方向键唤出导览 · 按确认键呼出 Echo"}
          </span>
        </div>
        <div
          ref={launcher}
          className="tv-launcher"
          aria-label="常用应用"
          hidden={expanded}
          inert={expanded || undefined}
        >
          {layout.slice(0, 6).map((entry, i) => tile(entry, true, i === 0))}
        </div>
      </div>
      {topDesktopHandoff && !expanded && (
        <div
          className="tv-handoff-strip"
          data-testid="tv-home-handoff-strip"
          role="region"
          aria-label="桌面跨屏接力"
          inert={covered || undefined}
        >
          <span className="tv-ambient-dot" aria-hidden="true" />
          <div className="tv-handoff-strip-copy">
            <strong>{`来自桌面接力：${topDesktopHandoff.title}`}</strong>
            {topDesktopHandoff.summary && (
              <span>{topDesktopHandoff.summary}</span>
            )}
          </div>
          <div className="tv-handoff-strip-actions">
            <button
              type="button"
              className="tv-handoff-strip-btn tv-handoff-strip-primary"
              data-tv-focus
              onClick={() => {
                setAmbient(false);
                if (onAcceptHandoff) onAcceptHandoff(topDesktopHandoff);
                else onOpen("echo");
              }}
            >
              打开 Echo 接力
            </button>
            <button
              type="button"
              className="tv-handoff-strip-btn"
              data-tv-focus
              aria-label="忽略桌面接力"
              onClick={() =>
                dismissCrossScreenHandoff(topDesktopHandoff.id, actor)
              }
            >
              忽略
            </button>
          </div>
        </div>
      )}
      <h2 className="tv-section-heading" hidden={expanded} aria-hidden="true">
        系统与媒体
      </h2>
      <div
        ref={shortcutGrid}
        className="tv-shortcuts"
        aria-label="常用功能"
        hidden={expanded}
        inert={expanded || covered || undefined}
      >
        {layout.slice(6).map((entry) => tile(entry, false, false))}
      </div>
      {folder && typeof folder !== "string" && (
        <TVFolderDialog
          name={folder.name}
          inert={!!editId}
          onClose={() => {
            focusId.current = folder.id;
            setFolder("");
          }}
        >
          {folder.items.map((id) => tile(id, false, false))}
        </TVFolderDialog>
      )}
      {editId && (
        <HomeEditor
          key={editId}
          id={editId}
          layout={layout}
          label={label}
          close={() => setEdit("")}
          save={(next, focus) => {
            localStorage.setItem(storageKey, JSON.stringify(next));
            focusId.current = focus;
            setLayout(next);
            setFolder("");
            setEdit("");
          }}
        />
      )}
      {recent.length > 0 && (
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
                    if (!suppressInitialFocus.current) setAmbient(false);
                    chooseRecent(item, event.currentTarget);
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType === "mouse")
                      chooseRecent(item, event.currentTarget);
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
      )}
    </section>
  );
}

function TVFolderDialog({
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
