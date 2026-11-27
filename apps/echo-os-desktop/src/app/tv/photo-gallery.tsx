import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Images, Play, Sparkles } from "lucide-react";
import {
  fetchPhotoLibrary,
  photoThumbnailUrl,
  type PhotoItem,
} from "@/appliance/photos";
import type { RecentPhoto } from "./recent-photos";
import { useTVDialogFocus } from "./use-tv-focus";

function photoDisplayTitle(path: string, name?: string): string {
  const clean = (name || path.split("/").pop() || path).trim();
  return clean || "未命名照片";
}

function toRecentPhoto(item: PhotoItem): RecentPhoto {
  return {
    kind: "photo",
    path: item.path,
    title: photoDisplayTitle(item.path, item.name),
    updatedAt: Number.isFinite(item.mtime) ? item.mtime : 0,
  };
}

/** TV 客厅全屏「家庭相册」照片墙，支持大屏网格浏览、幻灯片轮播与来源引导。 */
export function TVPhotoGallery({
  recentPhotos,
  onOpenPhoto,
  onManageSources,
  onAskEcho,
  onClose,
  covered = false,
}: {
  recentPhotos: RecentPhoto[];
  onOpenPhoto: (
    photo: RecentPhoto,
    all: RecentPhoto[],
    slideshow?: boolean,
  ) => void;
  onManageSources: () => void;
  onAskEcho: (prompt: string) => void;
  onClose: () => void;
  covered?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);
  const [libraryItems, setLibraryItems] = useState<PhotoItem[] | null>(null);
  const [syncing, setSyncing] = useState(true);

  useEffect(() => {
    let alive = true;
    void fetchPhotoLibrary("", 0, 60)
      .then((res) => {
        if (!alive) return;
        setLibraryItems(Array.isArray(res.items) ? res.items : []);
      })
      .catch(() => {
        if (!alive) return;
        setLibraryItems(null);
      })
      .finally(() => {
        if (alive) setSyncing(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const photos = useMemo<RecentPhoto[]>(() => {
    const byPath = new Map<string, RecentPhoto>();
    for (const item of recentPhotos) {
      if (item.path && !byPath.has(item.path)) {
        byPath.set(item.path, item);
      }
    }
    if (libraryItems) {
      for (const item of libraryItems) {
        if (item.path && !byPath.has(item.path)) {
          byPath.set(item.path, toRecentPhoto(item));
        }
      }
    }
    return Array.from(byPath.values());
  }, [recentPhotos, libraryItems]);

  return (
    <div
      ref={root}
      className="tv-photo-gallery"
      role="dialog"
      aria-modal="true"
      aria-label="家庭相册"
      data-tv-dialog
      inert={covered || undefined}
    >
      <header className="tv-photo-gallery-header">
        <button
          type="button"
          data-tv-focus
          data-tv-back
          onClick={onClose}
        >
          <ArrowLeft aria-hidden="true" /> 返回
        </button>
        <div className="tv-photo-gallery-title">
          <h2>家庭相册</h2>
          <span className="tv-photo-gallery-count">
            {photos.length > 0
              ? `${photos.length} 张照片`
              : syncing
                ? "正在同步照片…"
                : "暂无照片"}
          </span>
        </div>
        <div className="tv-photo-gallery-actions">
          {photos.length > 0 && (
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              onClick={() => onOpenPhoto(photos[0]!, photos, true)}
            >
              <Play aria-hidden="true" /> 幻灯片播放
            </button>
          )}
          <button type="button" data-tv-focus onClick={onManageSources}>
            <BookOpen aria-hidden="true" /> 管理来源
          </button>
        </div>
      </header>

      <div className="tv-photo-gallery-body">
        {photos.length > 0 ? (
          <div className="tv-photo-gallery-grid" aria-label="照片列表">
            {photos.map((item) => (
              <button
                key={item.path}
                type="button"
                data-tv-focus
                className="tv-photo-gallery-card"
                aria-label={`查看照片 ${item.title}`}
                onClick={() => onOpenPhoto(item, photos, false)}
              >
                <span className="tv-photo-gallery-thumb" aria-hidden="true">
                  <Images />
                  <img
                    src={photoThumbnailUrl(item.path, 512)}
                    alt=""
                    loading="lazy"
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                </span>
                <span className="tv-photo-gallery-caption">{item.title}</span>
              </button>
            ))}
          </div>
        ) : (
          <section className="tv-photo-gallery-empty" role="status">
            <Images aria-hidden="true" />
            <h3>还没有发现家庭照片</h3>
            <p>
              授权照片库目录或让 Echo 自动扫描最近影像后，即可在客厅大屏全屏浏览与幻灯片播放。
            </p>
            <div className="tv-actions">
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={onManageSources}
              >
                <BookOpen aria-hidden="true" /> 管理媒体来源
              </button>
              <button
                type="button"
                data-tv-focus
                onClick={() => onAskEcho("请帮我查找并总结最近新增的家庭照片")}
              >
                <Sparkles aria-hidden="true" /> 让 Echo 整理照片
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
