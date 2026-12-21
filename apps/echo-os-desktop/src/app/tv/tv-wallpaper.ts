import { readCustomOsWallpaper } from "@/appliance/custom-wallpaper";
import { displayArtwork } from "@/appliance/desktop-wallpaper";
import { readDesktopWallpaperUrl } from "@/appliance/use-desktop-appearance";
import {
  DEFAULT_TV_WALLPAPER,
  DEFAULT_TV_WALLPAPER_URL,
  TV_WALLPAPERS,
  type TVPreferences,
} from "@/core/tv/preferences";

/** Resolve the same effective selection for the backdrop and the remote picker. */
export function resolveTVWallpaper(preferences: TVPreferences) {
  const requested = preferences.wallpaper ?? DEFAULT_TV_WALLPAPER;
  // Only older TV selections without their own image may read the desktop copy.
  const legacy =
    requested === "custom" && !preferences.customWallpaperUrl
      ? readCustomOsWallpaper()
      : null;
  const customUrl = preferences.customWallpaperUrl ?? legacy?.url;
  const source =
    requested === "shared"
      ? readDesktopWallpaperUrl()
      : requested === "custom"
        ? customUrl
        : TV_WALLPAPERS.find(({ id }) => id === requested)?.image;
  return {
    id: source ? requested : DEFAULT_TV_WALLPAPER,
    url: displayArtwork(source || DEFAULT_TV_WALLPAPER_URL),
    customUrl,
    legacy,
  };
}
