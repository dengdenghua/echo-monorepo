import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { checkPhotoAvailable, photoOriginalUrl } from "@/appliance/photos";
import {
  forgetContinueItem,
  rememberPhoto,
  type ContinueItem,
} from "@/core/tv/continuity";
import { useTVDialogFocus } from "./use-tv-focus";

export type RecentPhoto = Extract<ContinueItem, { kind: "photo" }>;
const PHOTO_HUD_HIDE_MS = 4000;
const SLIDESHOW_INTERVAL_MS = 5000;

export function TVRecentPhotos({
  photo,
  photos,
  actor,
  covered,
  initialSlideshow = false,
  onSelect,
  onClose,
}: {
  photo: RecentPhoto;
  photos?: RecentPhoto[];
  actor: string;
  covered: boolean;
  initialSlideshow?: boolean;
  onSelect?: (next: RecentPhoto) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const hudTimer = useRef(0);
  useTVDialogFocus(dialog);
  const list = photos && photos.length > 0 ? photos : [photo];
  const matchedIndex = list.findIndex((item) => item.path === photo.path);
  const currentIndex = matchedIndex >= 0 ? matchedIndex : 0;
  const canBrowse = list.length > 1 && Boolean(onSelect);
  const [imgState, setImgState] = useState<{
    path: string;
    status: "loading" | "ready" | "failed" | "missing";
    attempt: number;
  }>({ path: photo.path, status: "loading", attempt: 0 });
  const status = imgState.path === photo.path ? imgState.status : "loading";
  const attempt = imgState.path === photo.path ? imgState.attempt : 0;
  const [slideshow, setSlideshow] = useState(Boolean(initialSlideshow));
  useEffect(() => {
    setSlideshow(Boolean(initialSlideshow));
  }, [initialSlideshow]);
  const [hudVisible, setHudVisible] = useState(true);
  const hudOpen = hudVisible || status !== "ready";

  const scheduleHudHide = useCallback(() => {
    window.clearTimeout(hudTimer.current);
    if (covered || status !== "ready") return;
    hudTimer.current = window.setTimeout(
      () => setHudVisible(false),
      PHOTO_HUD_HIDE_MS,
    );
  }, [covered, status]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudHide();
  }, [scheduleHudHide]);

  const stepPhoto = useCallback(
    (delta: number) => {
      if (!canBrowse || !onSelect) return;
      const next = list[(currentIndex + delta + list.length) % list.length];
      if (next) onSelect(next);
    },
    [canBrowse, currentIndex, list, onSelect],
  );

  useEffect(() => {
    scheduleHudHide();
    return () => window.clearTimeout(hudTimer.current);
  }, [scheduleHudHide]);

  useEffect(() => {
    if (!slideshow || !canBrowse || covered || status !== "ready") return;
    const timer = window.setInterval(
      () => stepPhoto(1),
      SLIDESHOW_INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [slideshow, canBrowse, covered, status, stepPhoto]);

  useEffect(() => {
    if (status !== "failed") return;
    const controller = new AbortController();
    void checkPhotoAvailable(photo.path, controller.signal)
      .then((available) => {
        if (controller.signal.aborted || available) return;
        setImgState({ path: photo.path, status: "missing", attempt });
        forgetContinueItem(actor, photo);
      })
      .catch(() => {
        /* Keep retry available for temporary errors. */
      });
    return () => controller.abort();
  }, [actor, photo, status, attempt]);

  return (
    <div
      ref={dialog}
      className="tv-photo-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="最近查看的照片"
      data-tv-dialog
      data-hud={hudOpen ? "visible" : "hidden"}
      inert={covered || undefined}
      onPointerMove={revealHud}
      onPointerDown={revealHud}
      onFocusCapture={revealHud}
      onKeyDownCapture={(event) => {
        if (
          !covered &&
          canBrowse &&
          (!hudVisible || slideshow) &&
          (event.key === "ArrowLeft" || event.key === "ArrowRight")
        ) {
          event.preventDefault();
          event.stopPropagation();
          revealHud();
          stepPhoto(event.key === "ArrowRight" ? 1 : -1);
          return;
        }
        revealHud();
      }}
    >
      <header>
        <button data-tv-focus data-tv-back onClick={onClose}>
          <ArrowLeft /> 返回
        </button>
        <h2>{photo.title}</h2>
        {canBrowse && (
          <div className="tv-photo-actions">
            <span className="tv-photo-counter" aria-label="照片序号">
              {currentIndex + 1} / {list.length}
            </span>
            <button
              type="button"
              data-tv-focus
              aria-label="上一张"
              onClick={() => {
                revealHud();
                stepPhoto(-1);
              }}
            >
              <ChevronLeft /> 上一张
            </button>
            <button
              type="button"
              data-tv-focus
              aria-label="下一张"
              onClick={() => {
                revealHud();
                stepPhoto(1);
              }}
            >
              下一张 <ChevronRight />
            </button>
            <button
              type="button"
              data-tv-focus
              aria-pressed={slideshow}
              onClick={() => {
                revealHud();
                setSlideshow((prev) => !prev);
              }}
            >
              {slideshow ? <Pause /> : <Play />}
              {slideshow ? "暂停轮播" : "幻灯片轮播"}
            </button>
          </div>
        )}
      </header>
      <div
        className="tv-photo-stage"
        onClick={() => {
          if (hudOpen) setHudVisible(false);
          else revealHud();
        }}
      >
        {status === "missing" ? (
          <p role="status">这张照片已移除或不再可访问。</p>
        ) : status === "failed" ? (
          <div role="alert">
            <p>暂时无法打开这张照片。</p>
            <button
              data-tv-focus
              onClick={() =>
                setImgState({
                  path: photo.path,
                  status: "loading",
                  attempt: attempt + 1,
                })
              }
            >
              重试
            </button>
          </div>
        ) : (
          <>
            {status === "loading" && <p role="status">正在打开照片…</p>}
            <img
              key={`${photo.path}:${attempt}`}
              src={photoOriginalUrl(photo.path)}
              alt={photo.title}
              onError={() =>
                setImgState({ path: photo.path, status: "failed", attempt })
              }
              onLoad={() => {
                setImgState({ path: photo.path, status: "ready", attempt });
                rememberPhoto(actor, photo);
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}
