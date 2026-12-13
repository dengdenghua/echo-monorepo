import { Trash2Icon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  listWallpaperOptions,
  validateAndReadWallpaperFile,
  type WallpaperId,
} from "@/core/appearance/wallpapers";
import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import "./wallpaper-gallery.css";

export function WallpaperGallery({
  wallpaperId,
  customWallpaper,
  onSelectWallpaper,
  onSaveCustomWallpaper,
  onClearCustomWallpaper,
  compact = false,
}: {
  wallpaperId: WallpaperId;
  customWallpaper: string;
  onSelectWallpaper: (id: WallpaperId) => void;
  onSaveCustomWallpaper: (dataUrl: string) => boolean;
  onClearCustomWallpaper?: () => void;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const copy = getAppearanceThemeCopy(locale);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [loadedUrls, setLoadedUrls] = useState<Record<string, boolean>>({});
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const options = listWallpaperOptions(customWallpaper);

  const previewClassFor = (id: WallpaperId): string => {
    switch (id) {
      case "echo-cosmos":
        return "browser-start-wallpaper-preview-cosmos";
      case "theme-minimal":
        return "browser-start-wallpaper-preview-theme";
      case "ocean":
        return "browser-start-wallpaper-preview-ocean";
      case "forest":
        return "browser-start-wallpaper-preview-forest";
      case "sky":
        return "browser-start-wallpaper-preview-sky";
      case "aurora":
        return "browser-start-wallpaper-preview-aurora";
      case "nocturne":
        return "browser-start-wallpaper-preview-nocturne";
      case "ember":
        return "browser-start-wallpaper-preview-ember";
      case "mist":
        return "browser-start-wallpaper-preview-mist";
      case "clear":
        return "browser-start-wallpaper-preview-clear";
      default:
        return "browser-start-wallpaper-preview-cosmos";
    }
  };

  const handleFileChange = async (file?: File) => {
    if (!file) return;
    setUploadError("");
    setUploading(true);
    const result = await validateAndReadWallpaperFile(file);
    setUploading(false);
    if (!result.ok) {
      setUploadError(copy.uploadErrors[result.code]);
      return;
    }
    const stored = onSaveCustomWallpaper(result.dataUrl);
    if (!stored) {
      setUploadError(copy.uploadErrors.quota_exceeded);
    }
  };

  return (
    <div className="space-y-2.5">
      <div
        className={cn(
          "browser-start-wallpapers",
          compact ? "grid-cols-3" : "sm:grid-cols-4 lg:grid-cols-5",
        )}
      >
        {options.map((item) => {
          const active = wallpaperId === item.id;
          const imgUrl = item.kind === "image" ? item.url : undefined;
          const isLoaded = Boolean(imgUrl && loadedUrls[imgUrl]);
          const isFailed = Boolean(imgUrl && failedUrls[imgUrl]);
          return (
            <button
              type="button"
              key={item.id}
              data-testid={`wallpaper-option-${item.id}`}
              aria-pressed={active}
              onClick={() => onSelectWallpaper(item.id)}
            >
              {item.kind === "cosmos" ? (
                <span className="browser-start-wallpaper-preview-cosmos" />
              ) : item.kind === "theme" ? (
                <span className="browser-start-wallpaper-preview-theme" />
              ) : (
                <span
                  className={cn(
                    "browser-start-wallpaper-frame",
                    previewClassFor(item.id),
                  )}
                >
                  {imgUrl && !isFailed ? (
                    <img
                      src={imgUrl}
                      alt=""
                      decoding="async"
                      onLoad={() =>
                        setLoadedUrls((prev) =>
                          prev[imgUrl] ? prev : { ...prev, [imgUrl]: true },
                        )
                      }
                      onError={() =>
                        setFailedUrls((prev) =>
                          prev[imgUrl] ? prev : { ...prev, [imgUrl]: true },
                        )
                      }
                      className={cn(
                        "transition-opacity duration-200",
                        isLoaded ? "opacity-100" : "opacity-0",
                      )}
                    />
                  ) : null}
                </span>
              )}
              <span className="text-foreground">{copy.wallpapers[item.id]}</span>
            </button>
          );
        })}
      </div>

      <input
        ref={uploadRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label={copy.uploadWallpaperLabel}
        className="sr-only"
        disabled={uploading}
        onChange={(event) => {
          void handleFileChange(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          disabled={uploading}
          onClick={() => uploadRef.current?.click()}
        >
          <UploadIcon className="size-3.5" />
          {uploading
            ? copy.savingWallpaper
            : customWallpaper
              ? copy.replaceWallpaperLabel
              : copy.uploadWallpaperLabel}
        </button>

        {customWallpaper && onClearCustomWallpaper ? (
          <button
            type="button"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
            onClick={onClearCustomWallpaper}
          >
            <Trash2Icon className="size-3.5" />
            {copy.clearCustomWallpaperLabel}
          </button>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground">{copy.uploadHint}</p>

      {uploadError ? (
        <p role="alert" className="text-xs text-destructive">
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
