import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronUp,
  Moon,
  Play,
  Sun,
} from "lucide-react";
import { useCrossScreenHandoffs, type CrossScreenHandoff } from "@/core/ambient";
import { isRemoteBack } from "@/core/tv/navigation";
import type { TVPicturePreset } from "@/core/tv/preferences";
import { HomeEditor } from "./home-editor";
import { entryId, readHomeLayout, type HomeEntry } from "./home-layout";
import {
  displayName,
  HOME_APPS,
  HOME_SHORTCUTS,
  livingRoomMoment,
  MotionPreview,
  SHELF_SCENES,
  ShelfArtwork,
  ShelfScenes,
  TVContinueRow,
  TVFolderDialog,
  TVHomeHandoffStrip,
  TVHomeMomentButtons,
  type TVHomeAction,
  type TVShelfItem,
  type TVShortcutAction,
} from "./home-shelf";
import { pointTile, resetTilt } from "./home-tilt";
import { timeLabel } from "./player";
import { TVReceiveButton } from "./report-inbox";
import { TVTileArt } from "./tile-art";
import { useShelfContrast } from "./use-tv-adaptive-glass";
import type { TVCompanionScene } from "./use-tv-companion";
import { displayArtwork } from "@/appliance/desktop-wallpaper";
import { useTVVideoStills } from "./video-still";

export type { TVHomeAction, TVShelfItem, TVShortcutAction };

export function TVHome({
  wallpaperUrl,
  onCompanionScene,
  returnTile,
  actor,
  reduceMotion,
  movies,
  onOpen,
  onShortcut,
  onAcceptHandoff,
  onReceiveReport,
  onAskEcho,
  activePicturePreset,
  onQuickPicturePreset,
  clock,
  currentHour,
  unavailable,
  recent,
  movie,
  covered,
}: {
  wallpaperUrl?: string | null;
  onCompanionScene?: (scene: TVCompanionScene) => void;
  returnTile: string;
  actor: string;
  reduceMotion: boolean;
  movies: TVShelfItem[];
  onOpen: (app: TVHomeAction) => void;
  onShortcut: (app: TVShortcutAction) => void;
  onAcceptHandoff?: (handoff: CrossScreenHandoff) => void;
  onReceiveReport?: () => void;
  onAskEcho?: () => void;
  activePicturePreset?: TVPicturePreset;
  onQuickPicturePreset?: (preset: "standard" | "cinema") => void;
  clock?: Date;
  currentHour?: number;
  unavailable: boolean;
  recent: TVShelfItem[];
  movie?: TVShelfItem;
  covered: boolean;
}) {
  const storageKey = "echo.tv.grid." + actor;
  const desktopToTvHandoffs = useCrossScreenHandoffs("desktop-to-tv", actor);
  const topDesktopHandoff = desktopToTvHandoffs[0] ?? null;
  const hour = currentHour ?? (clock ?? new Date()).getHours();
  const TimeIcon = hour >= 6 && hour < 18 ? Sun : Moon;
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

  const [layout, setLayout] = useState(() =>
    readHomeLayout(
      storageKey,
      [...HOME_APPS, ...HOME_SHORTCUTS].map((x) => x.id),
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
    [...HOME_APPS, ...HOME_SHORTCUTS].find((x) => x.id === id)?.label ??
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
  const focusStatus = useRef(false);

  const app = HOME_APPS.find((item) => item.id === selected)!;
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
  const canBrowse = Boolean(feature) && shelfItems.length > 1;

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
  const companionScene: TVCompanionScene =
    isAmbient || ambientBlocked || feature || shelfTile === "photos" ||
    shelfTile === "library" || shelfTile === "screensaver"
      ? "quiet"
      : shelfTile === "echo" ? "echo" : "voice-only";

  useLayoutEffect(() => {
    onCompanionScene?.(companionScene);
    return () => onCompanionScene?.("quiet");
  }, [companionScene, onCompanionScene]);
  useEffect(() => {
    // Keep the previous selection. Scrolling a secondary row back into
    // view is deferred until wake, so the idle picture fills the screen.
    if (!isAmbient) return;
    const shell = home.current?.closest<HTMLElement>(".echo-tv");
    if (shell && shell.scrollTop > 0)
      shell.scrollTo({ top: 0, behavior: "instant" });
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
      if (
        ambient &&
        (e.key === "Enter" || e.key === " ") &&
        e.target instanceof HTMLElement &&
        home.current?.contains(e.target)
      ) {
        // Consume OK before bindRemoteInput can arm long-press editing
        // or convert key-up to a click on an invisible tile.
        e.preventDefault();
        e.stopImmediatePropagation();
        e.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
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
    if (covered || isAmbient) return [];
    const urls = new Map<string, number>();
    for (const item of [movie, ...recent]) {
      if (item?.videoURL) urls.set(item.videoURL, item.position ?? 0);
    }
    return Array.from(urls, ([url, position]) => ({ url, position }));
  }, [movie, recent, covered, isAmbient]);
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
  const closePreview = () => {
    restoreOrigin.current = true;
    setBrowse("");
    setExpanded(false);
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
  const title = label(shelfTile);
  const shelfShortcut = HOME_SHORTCUTS.find((x) => x.id === shelfTile);
  // Idle uses only the viewer's chosen wallpaper. Preserve the selection for
  // wake, but unmount personal photos, video previews and their samplers.
  const scene = isAmbient ? "echo" : feature ? "media" : shelfTile;
  // Keep the chosen wallpaper visible on the home tile, including custom
  // photos. A media preview and its contrast always follow the same source.
  const sceneUrl = scene === "echo" && wallpaperUrl ? wallpaperUrl : SHELF_SCENES[scene] && displayArtwork(SHELF_SCENES[scene]);
  useShelfContrast(
    home,
    covered || sceneUrl === wallpaperUrl ? undefined : sceneUrl,
    covered || isAmbient ? undefined : art,
  );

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
      if (focusStatus.current) {
        focusStatus.current = false;
        const first = home.current
          ?.closest(".echo-tv")
          ?.querySelector<HTMLButtonElement>("[data-tv-status] button:enabled");
        if (first) {
          first.focus();
          return;
        }
      }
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
      appEntry = HOME_APPS.find((x) => x.id === id),
      shortcut = HOME_SHORTCUTS.find((x) => x.id === id);
    const select = (button: HTMLButtonElement) => {
      if (appEntry) chooseApp(appEntry.id, button);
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
        className={appEntry ? "tv-launcher-app tv-tone-" + id : "tv-shortcut"}
        onFocus={(e) => {
          if (
            !suppressInitialFocus.current &&
            !(initial && e.relatedTarget === null)
          ) {
            setAmbient(false);
          }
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
          if (appEntry) onOpen(appEntry.id);
          else if (shortcut) onShortcut(shortcut.id);
          else {
            setFolder(id);
            focusId.current = "";
          }
        }}
      >
        {appEntry ? (
          <span className="tv-app-tile" aria-hidden>
            <TVTileArt app={appEntry.id} />
          </span>
        ) : (
          <span className="tv-shortcut-art" aria-hidden>
            <TVTileArt app={shortcut?.id ?? "folder"} />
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
          setAmbient((current) => !current);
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
      <ShelfScenes scene={scene} url={sceneUrl} reduceMotion={reduceMotion} />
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
              canBrowse &&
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
                  row.querySelectorAll<HTMLButtonElement>(
                    "button[data-tv-focus]",
                  ),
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
              if ((event.target as HTMLElement).matches(".tv-preview-back")) {
                event.preventDefault();
                focusStatus.current = true;
                closePreview();
                return;
              }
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
            if (!covered && expanded && event.key === "ArrowDown") {
              const target = event.target as HTMLElement;
              const primary = action.current;
              if (target !== primary && primary) {
                event.preventDefault();
                const quick = event.currentTarget.querySelector<HTMLButtonElement>(
                  ".tv-moment-bar-expanded button:not(:disabled)",
                );
                (target.matches(".tv-preview-back") && quick
                  ? quick
                  : primary
                ).focus();
                return;
              }
            }
            if (
              !covered && expanded &&
              (event.key === "ArrowDown" || isRemoteBack(event.key))
            ) {
              event.preventDefault();
              closePreview();
            }
          }}
        >
          {!covered && !isAmbient && art && (
            <ShelfArtwork key={art} src={art} original={originalArt} />
          )}
          {!covered &&
            !isAmbient &&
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
                  <TimeIcon aria-hidden />
                  {livingRoomMoment(hour)}
                  {clock && (
                    <span>
                      {clock.toLocaleDateString("zh-CN", {
                        month: "long", day: "numeric", weekday: "short",
                      })}
                    </span>
                  )}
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
              feature.kind === "video" && !!feature.duration && (
                <p className="tv-shelf-description tv-film-position">
                  {!!feature.position && (
                    <>
                      <progress
                        aria-label="观看进度"
                        value={feature.position}
                        max={feature.duration}
                      />
                      已看 {timeLabel(feature.position)} ·{" "}
                    </>
                  )}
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
                <TVHomeMomentButtons
                  remoteFocusable={false}
                  momentAction={momentAction}
                  activePicturePreset={activePicturePreset}
                  onAskEcho={onAskEcho}
                  onOpenEcho={() => onOpen("echo")}
                  onQuickPicturePreset={onQuickPicturePreset}
                />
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
                  <TVHomeMomentButtons
                    remoteFocusable={true}
                    momentAction={momentAction}
                    activePicturePreset={activePicturePreset}
                    onAskEcho={onAskEcho}
                    onOpenEcho={() => onOpen("echo")}
                    onQuickPicturePreset={onQuickPicturePreset}
                  />
                  {onReceiveReport && (
                    <TVReceiveButton preview onClick={onReceiveReport} />
                  )}
                </div>
              )}
            </div>
            {expanded && (
              <p className="tv-preview-hint" data-testid="tv-preview-hint">
                {canBrowse && (
                  <span>
                    {shelfItems.findIndex((item) => item.key === feature?.key) + 1}
                    {" / "}{shelfItems.length} · ← → 切换内容
                  </span>
                )}
                <span className="tv-hint-primary">↑ 快捷操作</span>
                <span className="tv-hint-quick">↓ 返回主操作</span>
                <span className="tv-hint-back">↑ 状态栏 · ↓ 快捷操作</span>
              </p>
            )}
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
              ? `桌面投送了「${topDesktopHandoff.title}」· 按确认键唤醒`
              : "按确认键或方向键唤醒"}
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
        <TVHomeHandoffStrip
          handoff={topDesktopHandoff}
          actor={actor}
          covered={covered}
          onAccept={() => {
            setAmbient(false);
            if (onAcceptHandoff) onAcceptHandoff(topDesktopHandoff);
            else onOpen("echo");
          }}
        />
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
        <TVContinueRow
          recent={recent}
          frames={frames}
          expanded={expanded}
          suppressInitialFocus={suppressInitialFocus}
          onWake={() => setAmbient(false)}
          onChooseRecent={chooseRecent}
        />
      )}
    </section>
  );
}
