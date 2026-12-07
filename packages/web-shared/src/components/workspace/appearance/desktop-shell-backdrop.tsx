import { StaticEchoCosmos } from "@/components/browser/StaticEchoCosmos";
import { resolveWallpaperOption } from "@/core/appearance/wallpapers";
import { useAppearance } from "@/hooks/use-appearance";

export function DesktopShellBackdrop() {
  const { surfaceBackground, wallpaperId, customWallpaper } = useAppearance();

  if (surfaceBackground === "clean") return null;

  if (surfaceBackground === "aurora") {
    return (
      <div
        className="desktop-shell-backdrop"
        data-testid="desktop-shell-backdrop"
        data-mode="aurora"
        aria-hidden="true"
      >
        <div className="desktop-shell-backdrop-aurora" />
      </div>
    );
  }

  const active = resolveWallpaperOption(wallpaperId, customWallpaper);

  return (
    <div
      className="desktop-shell-backdrop"
      data-testid="desktop-shell-backdrop"
      data-mode="wallpaper"
      data-wallpaper-id={active.id}
      aria-hidden="true"
    >
      {active.kind === "cosmos" ? (
        <StaticEchoCosmos />
      ) : active.kind === "theme" ? (
        <div className="desktop-shell-backdrop-theme browser-backdrop-palette" />
      ) : active.url ? (
        <img
          src={active.url}
          alt=""
          className="desktop-shell-backdrop-media"
          decoding="async"
          draggable={false}
        />
      ) : (
        <div className="desktop-shell-backdrop-theme browser-backdrop-palette" />
      )}
      <div className="desktop-shell-backdrop-scrim" />
    </div>
  );
}
