import { useEffect, useRef, useState } from "react";
import {
  isWallpaperDecoded,
  preloadWallpaperImage,
} from "@/appliance/desktop-wallpaper";

/**
 * Double-buffered full-bleed backdrop for Echo TV: pre-decodes the next
 * wallpaper before starting the 600ms crossfade so switches never flash black.
 */
export function TVWallpaperBackdrop({
  url,
  reduceMotion = false,
}: {
  url: string | null;
  reduceMotion?: boolean;
}) {
  const [displayedUrl, setDisplayedUrl] = useState<string | null>(url);
  const displayedRef = useRef<string | null>(url);
  const [prevUrl, setPrevUrl] = useState<string | null>(null);

  useEffect(() => {
    if (url === displayedRef.current) return;

    let cancelled = false;
    const commitTransition = () => {
      if (cancelled) return;
      if (
        reduceMotion ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        displayedRef.current = url;
        setDisplayedUrl(url);
        setPrevUrl(null);
        return;
      }
      setPrevUrl(displayedRef.current);
      displayedRef.current = url;
      setDisplayedUrl(url);
    };

    if (!url || import.meta.env.MODE === "test" || isWallpaperDecoded(url)) {
      commitTransition();
    } else {
      void preloadWallpaperImage(url).then(commitTransition);
    }

    return () => {
      cancelled = true;
    };
  }, [reduceMotion, url]);

  // An interrupted preload must not cancel retirement of the previous frame.
  useEffect(() => {
    if (!prevUrl) return;
    if (reduceMotion) {
      setPrevUrl(null);
      return;
    }
    const timer = window.setTimeout(() => setPrevUrl(null), 620);
    return () => window.clearTimeout(timer);
  }, [prevUrl, reduceMotion]);

  if (!displayedUrl && !prevUrl) return null;

  return (
    <div className="tv-wallpaper-stage" aria-hidden="true">
      {prevUrl && (
        <div
          className="tv-wallpaper-layer"
          style={{ backgroundImage: `url("${prevUrl}")` }}
        />
      )}
      {displayedUrl && (
        <div
          key={displayedUrl}
          className={
            prevUrl
              ? "tv-wallpaper-layer tv-wallpaper-layer-in"
              : "tv-wallpaper-layer"
          }
          style={{ backgroundImage: `url("${displayedUrl}")` }}
        />
      )}
    </div>
  );
}
