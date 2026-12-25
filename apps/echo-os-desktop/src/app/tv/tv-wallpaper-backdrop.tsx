import { useEffect, useRef, useState } from "react";
import {
  echoArtworkSrcSet,
  isWallpaperDecoded,
  preloadWallpaperImage,
} from "@/appliance/desktop-wallpaper";

/**
 * Double-buffered full-bleed backdrop for Echo TV: pre-decodes the next
 * wallpaper before starting the 600ms crossfade so switches never flash black.
 * Uses responsive <img> with srcSet so high-DPI / 4K displays fetch true 4K/5K masters.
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

  const prevSrcSet = prevUrl ? echoArtworkSrcSet(prevUrl) : undefined;
  const activeSrcSet = displayedUrl ? echoArtworkSrcSet(displayedUrl) : undefined;

  return (
    <div className="tv-wallpaper-stage" aria-hidden="true">
      {prevUrl && (
        <img
          className="tv-wallpaper-layer"
          src={prevUrl}
          srcSet={prevSrcSet}
          sizes={prevSrcSet ? "100vw" : undefined}
          decoding="async"
          alt=""
        />
      )}
      {displayedUrl && (
        <img
          key={displayedUrl}
          className={
            prevUrl
              ? "tv-wallpaper-layer tv-wallpaper-layer-in"
              : "tv-wallpaper-layer"
          }
          src={displayedUrl}
          srcSet={activeSrcSet}
          sizes={activeSrcSet ? "100vw" : undefined}
          decoding="async"
          fetchPriority="high"
          onError={(event) => {
            const image = event.currentTarget;
            if (image.srcset) image.removeAttribute("srcset");
          }}
          alt=""
        />
      )}
    </div>
  );
}
