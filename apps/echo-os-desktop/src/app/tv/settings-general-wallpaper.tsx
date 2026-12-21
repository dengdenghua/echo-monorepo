import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { Check, ImagePlus } from "lucide-react";
import {
  compressWallpaperFile,
  type CustomOsWallpaper,
} from "@/appliance/custom-wallpaper";
import {
  readDesktopWallpaperLabel,
  readDesktopWallpaperThumbUrl,
  readDesktopWallpaperUrl,
} from "@/appliance/use-desktop-appearance";
import {
  displayArtwork,
  preloadWallpaperImage,
} from "@/appliance/desktop-wallpaper";
import { remoteDirection } from "@/core/tv/navigation";
import {
  TV_WALLPAPERS,
  type TVPreferences,
  type TVProfileId,
  type TVWallpaper,
} from "@/core/tv/preferences";
import {
  type createParentMathChallenge,
  verifyParentPin,
} from "@/core/tv/tv-os";
import { TVConfirm } from "./settings-shared";
import { resolveTVWallpaper } from "./tv-wallpaper";
import "./settings-wallpaper.css";

export function TVParentGateDialog({
  parentGateTarget,
  hasParentPin,
  mathChallenge,
  parentAnswer,
  setParentAnswer,
  parentError,
  setParentError,
  busy,
  onCancel,
  onVerified,
}: {
  parentGateTarget: TVProfileId;
  hasParentPin: boolean;
  mathChallenge: ReturnType<typeof createParentMathChallenge>;
  parentAnswer: string;
  setParentAnswer: (next: string) => void;
  parentError: string;
  setParentError: (next: string) => void;
  busy: boolean;
  onCancel: () => void;
  onVerified: (target: TVProfileId, viaPin: boolean) => void;
}) {
  return (
    <TVConfirm
      title="家长验证"
      busy={busy}
      onCancel={onCancel}
      onConfirm={() => {
        const raw = parentAnswer.trim();
        if (hasParentPin) {
          void verifyParentPin(raw)
            .then((res) => {
              if (!res.verified) {
                setParentError("家长 PIN 码不正确，请重试");
                return;
              }
              onVerified(parentGateTarget, true);
            })
            .catch(() => {
              setParentError("验证服务暂不可用");
            });
          return;
        }
        if (raw !== mathChallenge.expectedAnswer) {
          setParentError("验证答案错误，请重新计算");
          return;
        }
        onVerified(parentGateTarget, false);
      }}
    >
      <p>
        {hasParentPin
          ? "请输入家长 PIN 码以退出儿童守护模式："
          : `请计算结果以退出儿童守护模式：${mathChallenge.question}`}
      </p>
      <input
        type={hasParentPin ? "password" : "text"}
        inputMode="numeric"
        data-tv-focus
        aria-label="家长验证码"
        className="tv-parent-gate-input"
        value={parentAnswer}
        onChange={(e) => {
          setParentAnswer(e.target.value);
          setParentError("");
        }}
      />
      {parentError && (
        <p role="alert" className="tv-error">
          {parentError}
        </p>
      )}
    </TVConfirm>
  );
}

/** D-pad jumps into the current choice and preserves columns even on short screens. */
export function moveWallpaperFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.nativeEvent.isComposing
  )
    return;
  const direction = remoteDirection(event.key);
  if (!direction || !(event.target instanceof HTMLButtonElement)) return;
  const section = event.currentTarget;
  const source = event.target;
  const grid = section.querySelector<HTMLElement>(".tv-wallpaper-picker");
  if (!grid) return;
  const shared = section.querySelector<HTMLElement>(".tv-wallpaper-shared");
  const upload = section.querySelector<HTMLElement>(
    ".tv-wallpaper-upload-btn:not(:disabled)",
  );
  const tab = section.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  let next: HTMLElement | undefined | null;
  if (source === tab && direction === "down") {
    next = grid.querySelector<HTMLElement>('[aria-pressed="true"]') ?? shared;
  } else if (source === shared || source === upload) {
    if (direction === "up") next = tab;
    if (direction === "left" && source === upload) next = shared;
    if (direction === "right" && source === shared) next = upload;
    if (direction === "down") {
      next = grid.querySelector<HTMLElement>("button");
    }
  } else if (grid.contains(source)) {
    const cards = Array.from(grid.querySelectorAll("button"));
    const index = cards.indexOf(source);
    const cols =
      Number(
        getComputedStyle(grid).getPropertyValue("--tv-wallpaper-columns"),
      ) || 4;
    const col = index % cols;
    if (direction === "up") {
      next =
        index >= cols
          ? cards[index - cols]
          : col < cols / 2
            ? shared
            : (upload ?? shared);
    } else if (direction === "down") {
      next =
        index - col + cols < cards.length
          ? cards[Math.min(index + cols, cards.length - 1)]
          : section.querySelector<HTMLElement>(
              "#tv-picture-grading button:not(:disabled)",
            );
    } else if (direction === "left") {
      if (col === 0) return; // Leave the grid for the settings sidebar.
      next = cards[index - 1];
    } else if (direction === "right") {
      next = col === cols - 1 ? source : (cards[index + 1] ?? source);
    }
  }
  if (!next) return;
  event.preventDefault();
  next.focus({ preventScroll: true });
  // On short displays the previous row can be clipped after a resize. Keep
  // selection and focus visible together whenever the whole grid fits.
  const viewport = section.closest<HTMLElement>(".tv-settings-content");
  const reveal =
    viewport &&
    grid.contains(next) &&
    grid.offsetHeight + 32 <= viewport.clientHeight
      ? grid
      : next;
  reveal.scrollIntoView?.({
    block: "nearest",
    inline: "nearest",
    behavior: "instant",
  });
}

export function TVWallpaperGallery({
  preferences,
  setPreferences,
  saveTVPreferences,
}: {
  preferences: TVPreferences;
  setPreferences: (value: TVPreferences) => void;
  saveTVPreferences: (value: TVPreferences) => void;
}) {
  const { id: selected, customUrl, legacy: custom } = resolveTVWallpaper(preferences);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const upload = useRef(0);
  const latest = useRef(preferences);
  useEffect(() => {
    latest.current = preferences;
  }, [preferences]);
  const pending = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(pending.current);
  useEffect(
    () => () => {
      window.clearTimeout(pending.current);
      upload.current++;
    },
    [],
  );

  // The thumbnails already load through <img>. Only decode the artwork a viewer
  // pauses on, using the same physical screen size as the active backdrop.
  function preview(id: TVWallpaper, url?: string | null) {
    cancel();
    if (id === selected || !url || url.startsWith("data:")) return;
    pending.current = window.setTimeout(() => {
      void preloadWallpaperImage(displayArtwork(url));
    }, 220);
  }

  function apply(id: TVWallpaper, image?: CustomOsWallpaper) {
    cancel();
    upload.current++;
    setBusy(false);
    const next = { ...latest.current, wallpaper: id };
    // Preserve the old TV selection when switching away. Never update the
    // desktop image or dispatch a desktop appearance change from TV.
    const snapshot = image ?? custom;
    if (snapshot) {
      next.customWallpaperUrl = snapshot.url;
      next.customWallpaperLabel = snapshot.label;
    }
    try {
      saveTVPreferences(next);
      setPreferences(next);
      setError("");
    } catch {
      setError("壁纸未保存，请检查设备存储空间后重试。");
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const request = ++upload.current;
    setBusy(true);
    setError("");
    try {
      const result = await compressWallpaperFile(file);
      // A later selection or leaving this tab supersedes a slow decode.
      if (request !== upload.current) return;
      if (result.ok) apply("custom", result.wallpaper);
      else setError(result.error);
    } catch {
      if (request === upload.current)
        setError("无法读取图片，请换一张图片重试。");
    } finally {
      if (request === upload.current) setBusy(false);
    }
  }

  return (
    <>
      <div className="tv-wallpaper-header">
        <button
          type="button"
          className="tv-wallpaper-shared"
          data-tv-focus
          aria-pressed={selected === "shared"}
          onMouseEnter={() => preview("shared", readDesktopWallpaperUrl())}
          onMouseLeave={cancel}
          onFocus={() => preview("shared", readDesktopWallpaperUrl())}
          onBlur={cancel}
          onClick={() => apply("shared")}
        >
          <img src={readDesktopWallpaperThumbUrl()} alt="" decoding="async" />
          <span>
            跟随办公模式
            <small className="tv-wallpaper-sub">
              （{readDesktopWallpaperLabel()}）
            </small>
          </span>
          {selected === "shared" && (
            <Check aria-hidden="true" className="tv-wallpaper-check" />
          )}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(event) => void handleFile(event)}
        />
        <button
          type="button"
          data-tv-focus
          disabled={busy}
          className="tv-wallpaper-upload-btn"
          onClick={() => inputRef.current?.click()}
        >
          <ImagePlus size={14} aria-hidden="true" />
          <span>{busy ? "处理中…" : "上传本地壁纸"}</span>
        </button>
        {error && (
          <p className="tv-wallpaper-upload-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="tv-wallpaper-picker" role="group" aria-label="选择壁纸">
        {TV_WALLPAPERS.map((wallpaper) => {
          const { id } = wallpaper;
          if (id === "shared" || (id === "custom" && !customUrl)) return null;
          const full = id === "custom" ? customUrl : wallpaper.image;
          const thumb = id === "custom" ? customUrl : wallpaper.thumb;
          const label =
            id === "custom"
              ? preferences.customWallpaperLabel ||
                custom?.label ||
                wallpaper.label
              : wallpaper.label;
          return (
            <button
              type="button"
              key={id}
              data-tv-focus
              aria-pressed={selected === id}
              onMouseEnter={() => preview(id, full)}
              onMouseLeave={cancel}
              onFocus={() => preview(id, full)}
              onBlur={cancel}
              onClick={() => apply(id)}
            >
              <img src={thumb ?? undefined} alt="" decoding="async" />
              <span>{label}</span>
              {selected === id && (
                <Check aria-hidden="true" className="tv-wallpaper-check" />
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}
