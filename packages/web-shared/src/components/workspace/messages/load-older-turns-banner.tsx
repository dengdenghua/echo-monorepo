// Banner shown above the first message when thread/resume returned a
// paginated window (Conversation.hasMoreTurns). Clicking pages one more
// batch of older turns in; the hook ignores re-entrant calls, so the
// local pending flag is purely cosmetic.

import { useCallback, useEffect, useRef, useState } from "react";
import { HistoryIcon, Loader2Icon } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/core/i18n/hooks";

export function LoadOlderTurnsBanner({
  onLoad,
}: {
  onLoad: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  // Auto-load arms only after explicit user input (wheel/touch/key), so a
  // programmatic scrollToBottom on mount never self-triggers pagination.
  const userScrolledRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      await onLoad();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t.common.error,
      );
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [onLoad, t.common.error]);

  useEffect(() => {
    const arm = () => {
      userScrolledRef.current = true;
    };
    const armOnKey = (event: KeyboardEvent) => {
      if (
        event.key === "PageUp" ||
        event.key === "Home" ||
        event.key === "ArrowUp"
      ) {
        userScrolledRef.current = true;
      }
    };
    window.addEventListener("wheel", arm, { passive: true });
    window.addEventListener("touchmove", arm, { passive: true });
    window.addEventListener("keydown", armOnKey, { passive: true });
    return () => {
      window.removeEventListener("wheel", arm);
      window.removeEventListener("touchmove", arm);
      window.removeEventListener("keydown", armOnKey);
    };
  }, []);

  // Reaching the top of the loaded window is explicit intent to read older
  // turns: page the next batch in automatically. One load per viewport
  // entry — the banner must leave and re-enter view before the next
  // automatic page, so a chain of short pages cannot self-trigger. The
  // button remains as the manual fallback.
  useEffect(() => {
    const node = bannerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (
            entry.isIntersecting &&
            userScrolledRef.current &&
            !loadingRef.current
          ) {
            void load();
          }
        }
      },
      { rootMargin: "200px 0px 0px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [load]);

  return (
    <div ref={bannerRef} className="flex justify-center py-1">
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-muted/30 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? (
          <Loader2Icon className="size-3.5 animate-spin" />
        ) : (
          <HistoryIcon className="size-3.5" />
        )}
        {loading ? t.message.loadingOlderTurns : t.message.loadOlderTurns}
      </button>
    </div>
  );
}
