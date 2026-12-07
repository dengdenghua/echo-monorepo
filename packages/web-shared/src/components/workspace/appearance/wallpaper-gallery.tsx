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

  const options = listWallpaperOptions(customWallpaper);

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
              ) : item.url ? (
                <img src={item.url} alt="" />
              ) : (
                <span className="browser-start-wallpaper-preview-cosmos" />
              )}
              <span>{copy.wallpapers[item.id]}</span>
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
