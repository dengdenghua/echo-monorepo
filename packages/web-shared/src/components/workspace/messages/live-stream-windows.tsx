import {
  useEffect,
  useRef,
  type MutableRefObject,
  type RefObject,
} from "react";

import {
  STREAMING_TYPE_PRESETS,
  useStreamingTextBuffer,
} from "@/hooks/use-streaming-text-buffer";
import { useViewportAwareLiveWindowHeight } from "./use-live-window-height";

export function formatDuration(ms: number): string {
  const roundedSeconds = Math.round(ms / 1000);
  if (roundedSeconds < 60) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(roundedSeconds / 60);
  const remainingSeconds = roundedSeconds % 60;
  return `${minutes}m${remainingSeconds}s`;
}

/**
 * Smoothly glide a live stream window to the newest content instead of
 * snapping. Each typewriter tick calls this with the latest display text;
 * the scroll animates in a few rAF steps so long streams read like a
 * capped sliding window (newest line entering at the bottom) rather than a
 * jump. User scroll-away still pauses the stick.
 */
function useSmoothStickToBottom(
  ref: RefObject<HTMLDivElement | null>,
  stickToBottomRef: MutableRefObject<boolean>,
  trigger: string,
): MutableRefObject<boolean> {
  const targetRef = useRef(0);
  const animationRef = useRef<number | null>(null);
  const autoScrollingRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !stickToBottomRef.current) return;
    targetRef.current = Math.max(0, el.scrollHeight - el.clientHeight);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      autoScrollingRef.current = true;
      el.scrollTop = targetRef.current;
      autoScrollingRef.current = false;
      return;
    }
    if (typeof requestAnimationFrame !== "function") {
      autoScrollingRef.current = true;
      el.scrollTop = targetRef.current;
      autoScrollingRef.current = false;
      return;
    }
    // A token update only moves the destination. Keep one animation alive so
    // 40ms text ticks cannot repeatedly cancel an ~80ms scroll transition.
    if (animationRef.current !== null) return;
    const follow = () => {
      const current = ref.current;
      if (!current || !stickToBottomRef.current) {
        autoScrollingRef.current = false;
        animationRef.current = null;
        return;
      }
      // Recompute both directions. A live block usually grows, but it can
      // shrink when a provisional trace is replaced or normalised. Keeping
      // the old larger target makes browsers clamp scrollTop while this loop
      // continues chasing an unreachable position forever.
      targetRef.current = Math.max(
        0,
        current.scrollHeight - current.clientHeight,
      );
      const distance = targetRef.current - current.scrollTop;
      autoScrollingRef.current = true;
      if (Math.abs(distance) <= 1) {
        current.scrollTop = targetRef.current;
        autoScrollingRef.current = false;
        animationRef.current = null;
        return;
      }
      current.scrollTop += distance * 0.45;
      animationRef.current = requestAnimationFrame(follow);
    };
    animationRef.current = requestAnimationFrame(follow);
  }, [ref, stickToBottomRef, trigger]);

  useEffect(
    () => () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }
    },
    [],
  );

  return autoScrollingRef;
}

const LIVE_STREAM_WINDOW_MAX_HEIGHT_PX = 128;

export function getLiveStreamWindowHeight(naturalHeight: number): number {
  return Math.min(
    LIVE_STREAM_WINDOW_MAX_HEIGHT_PX,
    Math.max(0, Math.ceil(naturalHeight)),
  );
}

/**
 * Live typewriter window for the in-flight extended thinking.
 *
 * Reasoning can run for thousands of characters. Letting it grow in document
 * flow pushed the answer far down the transcript, so the window is capped at
 * a fixed height and scrolls internally: newest text enters at the bottom
 * (waterfall), history stays reachable by scrolling up. Scrolling away pauses
 * follow-mode until the reader returns to the bottom.
 */
export function LiveThinkingWindow({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  // Typewriter buffer: reveal the stream at a fixed tick rate instead of
  // flashing every delta. Full text appears instantly for
  // prefers-reduced-motion users. See STREAMING_TYPE_PRESETS.liveThinking
  // for the cadence rationale.
  const displayText = useStreamingTextBuffer({
    targetText: text,
    ...STREAMING_TYPE_PRESETS.liveThinking,
  });

  const autoScrollingRef = useSmoothStickToBottom(
    ref,
    stickToBottomRef,
    displayText,
  );
  const windowHeight = useViewportAwareLiveWindowHeight(
    ref,
    contentRef,
    displayText,
  );

  const handleScroll = () => {
    const el = ref.current;
    if (!el || autoScrollingRef.current) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  return (
    <div
      ref={ref}
      onScroll={handleScroll}
      className="live-thinking-window mt-1 ml-4 max-h-32 min-w-0 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] border-l-2 border-foreground/15 bg-transparent px-1 pl-3 text-[13px] leading-6 text-muted-foreground"
      data-height-policy="inner-content-capped-history-frozen"
      data-testid="live-thinking-stream"
      style={{ height: windowHeight }}
    >
      <div
        ref={contentRef}
        className="py-1.5"
        data-testid="live-thinking-content"
      >
        {displayText}
      </div>
    </div>
  );
}

/**
 * Live typewriter window for the in-flight execution output (shell stdout).
 * Same buffer + stick-to-bottom behaviour as LiveThinkingWindow, but monospace
 * since it renders command output. Appears only while the latest step is
 * still running; once it settles, the window folds away back to the summary
 * row ("fold only after the stream finishes").
 */
export function LiveExecWindow({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const displayText = useStreamingTextBuffer({
    targetText: text,
    ...STREAMING_TYPE_PRESETS.finalAnswer,
  });

  const autoScrollingRef = useSmoothStickToBottom(
    ref,
    stickToBottomRef,
    displayText,
  );
  const windowHeight = useViewportAwareLiveWindowHeight(
    ref,
    contentRef,
    displayText,
    224,
  );

  const handleScroll = () => {
    const el = ref.current;
    if (!el || autoScrollingRef.current) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  return (
    <div
      ref={ref}
      onScroll={handleScroll}
      className="ml-4 mt-1 min-w-0 max-w-full max-h-56 overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-r-md border-l-2 border-foreground/15 bg-muted/20 px-3 font-mono text-[13px] leading-6 text-foreground/85 [tab-size:4]"
      data-height-policy="inner-content-capped-history-frozen"
      data-testid="live-exec-stream"
      style={{ height: windowHeight }}
    >
      <div ref={contentRef} className="py-1.5" data-testid="live-exec-content">
        {displayText}
      </div>
    </div>
  );
}
