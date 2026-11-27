import {
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type ImgHTMLAttributes,
} from "react";

import { swallow } from "@/core/utils/log";
import { untypedApi } from "@/core/api/request";
import { getToken } from "@/core/auth/api";
import { getBackendTransportBaseURL } from "@/core/config";

interface AuthenticatedImageProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "alt"
> {
  src: string;
  alt: string;
  className?: string;
  fallback?: ReactNode;
  loadingFallback?: ReactNode;
}

function normalizeImageSrc(src: string): string {
  if (
    src.startsWith("http://") ||
    src.startsWith("https://") ||
    src.startsWith("blob:") ||
    src.startsWith("data:")
  ) {
    return src;
  }
  if (src.startsWith("/")) {
    return src;
  }
  return src;
}

function needsAuthenticatedFetch(src: string): boolean {
  // Public endpoints that don't require authentication
  const publicPaths = [
    "/api/agents/", // Agent metadata and visuals
  ];

  if (src.startsWith("/api/")) {
    // Check if it's a public path
    if (publicPaths.some((path) => src.startsWith(path))) {
      return false;
    }
    return true;
  }

  if (!src.startsWith("http://") && !src.startsWith("https://")) {
    return false;
  }

  try {
    const url = new URL(src);
    const backend = new URL(getBackendTransportBaseURL());
    if (url.origin === backend.origin && url.pathname.startsWith("/api/")) {
      // Check if it's a public path
      if (publicPaths.some((path) => url.pathname.startsWith(path))) {
        return false;
      }
      return true;
    }
    return false;
  } catch (e) {
    swallow(e);
    return false;
  }
}

export function AuthenticatedImage({
  src,
  alt,
  className,
  fallback = null,
  loadingFallback = null,
  onError,
  ...imageProps
}: AuthenticatedImageProps) {
  const normalizedSrc = useMemo(() => {
    const normalized = normalizeImageSrc(src);

    if (
      !normalized.startsWith("http://") &&
      !normalized.startsWith("https://")
    ) {
      return normalized;
    }

    try {
      const url = new URL(normalized);
      const backend = new URL(getBackendTransportBaseURL());
      if (url.origin === backend.origin && url.pathname.startsWith("/api/")) {
        return `${url.pathname}${url.search}`;
      }
    } catch (e) {
      swallow(e);
    }

    return normalized;
  }, [src]);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(
    needsAuthenticatedFetch(normalizedSrc) ? null : normalizedSrc,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);

    if (!needsAuthenticatedFetch(normalizedSrc)) {
      setResolvedSrc(normalizedSrc);
      return;
    }

    if (!getToken()) {
      setResolvedSrc(null);
      setFailed(true);
      return;
    }

    let revokedUrl: string | null = null;
    let cancelled = false;

    async function loadProtectedImage() {
      try {
        const res = await untypedApi.fetch("get", normalizedSrc, {
          reason: "Fetch authenticated image blob",
          baseUrl: "",
          cache: "no-store",
          errorMessage: (f) => `Failed to load image: ${f.status}`,
        });
        const blob = await res.blob();
        if (cancelled) return;
        revokedUrl = URL.createObjectURL(blob);
        setResolvedSrc(revokedUrl);
      } catch (e) {
        swallow(e);
        if (!cancelled) {
          setResolvedSrc(null);
          setFailed(true);
        }
      }
    }

    void loadProtectedImage();

    return () => {
      cancelled = true;
      if (revokedUrl) {
        URL.revokeObjectURL(revokedUrl);
      }
    };
  }, [normalizedSrc]);

  if (failed) {
    return <>{fallback}</>;
  }
  if (!resolvedSrc) return <>{loadingFallback}</>;

  return (
    <img
      {...imageProps}
      src={resolvedSrc}
      alt={alt}
      className={className}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}
