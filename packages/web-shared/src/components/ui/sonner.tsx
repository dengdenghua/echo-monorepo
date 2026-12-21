import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { createPortal } from "react-dom";
import { Toaster as Sonner, toast, type ToasterProps } from "sonner";

function detectDarkOrTvSurface(): { isTv: boolean; isDarkSurface: boolean } {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { isTv: false, isDarkSurface: false };
  }
  const isTv =
    window.location.hash.startsWith("#/tv") ||
    window.location.pathname.startsWith("/tv");
  const root = document.documentElement;
  const hasDarkClass =
    root.classList.contains("dark") ||
    root.classList.contains("theme-glass") ||
    root.classList.contains("theme-dark");
  return { isTv, isDarkSurface: isTv || hasDarkClass };
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  const [surface, setSurface] = useState(detectDarkOrTvSurface);
  const prevIsTvRef = useRef(surface.isTv);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const syncSurface = () => {
      const next = detectDarkOrTvSurface();
      if (prevIsTvRef.current !== next.isTv) {
        prevIsTvRef.current = next.isTv;
        toast.dismiss();
      }
      setSurface(next);
    };
    syncSurface();
    const observer = new MutationObserver(syncSurface);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    window.addEventListener("hashchange", syncSurface);
    window.addEventListener("popstate", syncSurface);
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", syncSurface);
      window.removeEventListener("popstate", syncSurface);
    };
  }, []);

  const isDarkSurface = surface.isDarkSurface || theme === "dark";
  const resolvedTheme: ToasterProps["theme"] = isDarkSurface
    ? "dark"
    : theme === "light"
      ? "light"
      : "light";

  const toaster = (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        style: {
          backdropFilter: "blur(28px) saturate(1.7)",
          WebkitBackdropFilter: "blur(28px) saturate(1.7)",
          padding: "10px 14px",
          fontSize: "13px",
          maxWidth: "300px",
          boxShadow: isDarkSurface
            ? "0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.16)"
            : "0 14px 36px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
        },
        ...props.toastOptions,
      }}
      style={
        {
          "--normal-bg": isDarkSurface
            ? "rgba(18, 24, 36, 0.72)"
            : "rgba(255, 255, 255, 0.72)",
          "--normal-text": isDarkSurface
            ? "rgba(248, 250, 252, 0.96)"
            : "rgba(15, 23, 42, 0.94)",
          "--normal-border": isDarkSurface
            ? "rgba(255, 255, 255, 0.18)"
            : "rgba(255, 255, 255, 0.68)",
          "--border-radius": "14px",
          ...props.style,
        } as CSSProperties
      }
      {...props}
    />
  );
  // #root is its own stacking context (z-index: 1) while dialogs portal to
  // <body> at z-50, so a toaster left inside #root sat under every modal
  // overlay. Mount it on <body> so toasts stay readable over dialogs.
  return typeof document === "undefined"
    ? toaster
    : createPortal(toaster, document.body);
};

export { Toaster };
