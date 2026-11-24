import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { authHeaders } from "@/core/auth/api";

export interface ASSStyledEvent {
  start: number;
  end: number;
  style: string;
  text: string;
  alignment: number;
  pos: [number, number] | null;
  color: string;
  bold: boolean;
  italic: boolean;
  fontsize: number;
}

export interface ASSStyledPayload {
  play_res_x: number;
  play_res_y: number;
  events: ASSStyledEvent[];
}

const SUB_SIZE_SCALE: Record<"sm" | "md" | "lg", number> = {
  sm: 0.85,
  md: 1,
  lg: 1.28,
};

function alignmentStyle(
  ev: ASSStyledEvent,
  playResX: number,
  playResY: number,
  scale: number,
): CSSProperties {
  const fontSizePx = Math.max(14, Math.round((ev.fontsize / Math.max(360, playResY)) * 420 * scale));
  const common: CSSProperties = {
    color: ev.color || "#ffffff",
    fontWeight: ev.bold ? 700 : 500,
    fontStyle: ev.italic ? "italic" : "normal",
    fontSize: `${fontSizePx}px`,
  };

  if (ev.pos && Number.isFinite(ev.pos[0]) && Number.isFinite(ev.pos[1])) {
    const leftPct = Math.max(2, Math.min(98, (ev.pos[0] / Math.max(1, playResX)) * 100));
    const topPct = Math.max(2, Math.min(98, (ev.pos[1] / Math.max(1, playResY)) * 100));
    return {
      ...common,
      position: "absolute",
      left: `${leftPct}%`,
      top: `${topPct}%`,
      transform: "translate(-50%, -50%)",
      textAlign: "center",
    };
  }

  // Standard SSA/ASS 9-grid alignment (\an1..\an9)
  const align = ev.alignment || 2;
  const col = (align - 1) % 3; // 0: left, 1: center, 2: right
  const row = Math.floor((align - 1) / 3); // 0: bottom, 1: middle, 2: top

  const horizontal: CSSProperties =
    col === 0
      ? { left: "6%", textAlign: "left" }
      : col === 2
        ? { right: "6%", textAlign: "right" }
        : { left: "50%", transform: row === 1 ? "translate(-50%, -50%)" : "translateX(-50%)", textAlign: "center" };

  const vertical: CSSProperties =
    row === 2
      ? { top: "7%" }
      : row === 1
        ? { top: "50%", ...(col !== 1 ? { transform: "translateY(-50%)" } : {}) }
        : { bottom: "11%" };

  return {
    ...common,
    position: "absolute",
    ...horizontal,
    ...vertical,
  };
}

export function TVAssSubtitleOverlay({
  styledUrl,
  videoRef,
  subSize,
}: {
  styledUrl: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  subSize: "sm" | "md" | "lg";
}) {
  const [payload, setPayload] = useState<ASSStyledPayload | null>(null);
  const [currentTime, setCurrentTime] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPayload(null);
    void fetch(styledUrl, {
      headers: authHeaders(),
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<ASSStyledPayload> | null) => {
        if (!controller.signal.aborted && data && Array.isArray(data.events)) {
          setPayload({
            play_res_x: Number(data.play_res_x) || 1920,
            play_res_y: Number(data.play_res_y) || 1080,
            events: data.events,
          });
        }
      })
      .catch(() => {
        // Fallback quietly to standard WebVTT <track> when styled JSON is unavailable.
      });
    return () => controller.abort();
  }, [styledUrl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !payload || payload.events.length === 0) return;
    let rafId = 0;

    const sync = () => {
      setCurrentTime(el.currentTime || 0);
      if (!el.paused && !el.ended && typeof requestAnimationFrame === "function") {
        rafId = requestAnimationFrame(sync);
      }
    };
    const onTick = () => {
      setCurrentTime(el.currentTime || 0);
    };
    const onPlay = () => {
      cancelAnimationFrame(rafId);
      sync();
    };
    const onPauseOrEnd = () => {
      cancelAnimationFrame(rafId);
      setCurrentTime(el.currentTime || 0);
    };

    sync();
    el.addEventListener("timeupdate", onTick);
    el.addEventListener("seeked", onTick);
    el.addEventListener("play", onPlay);
    el.addEventListener("playing", onPlay);
    el.addEventListener("pause", onPauseOrEnd);
    el.addEventListener("ended", onPauseOrEnd);
    return () => {
      cancelAnimationFrame(rafId);
      el.removeEventListener("timeupdate", onTick);
      el.removeEventListener("seeked", onTick);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("playing", onPlay);
      el.removeEventListener("pause", onPauseOrEnd);
      el.removeEventListener("ended", onPauseOrEnd);
    };
  }, [videoRef, payload]);

  if (!payload || payload.events.length === 0) return null;

  const active = payload.events.filter(
    (ev) => currentTime >= ev.start && currentTime <= ev.end,
  );
  if (active.length === 0) return null;

  const scale = SUB_SIZE_SCALE[subSize];
  return (
    <div
      className="tv-ass-overlay"
      data-testid="tv-ass-overlay"
      aria-live="off"
    >
      {active.map((ev, index) => (
        <div
          key={`${ev.start}-${ev.end}-${index}`}
          className="tv-ass-cue"
          style={alignmentStyle(ev, payload.play_res_x, payload.play_res_y, scale)}
        >
          {ev.text.split("\n").map((line, i) => (
            <span key={i} className="tv-ass-line">
              {line}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
