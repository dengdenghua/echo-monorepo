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
  outline_color?: string;
  outline?: number;
  shadow?: number;
  margin_v?: number;
  opacity?: number;
  rotate_z?: number;
  fade_in_ms?: number;
  fade_out_ms?: number;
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

function computeCueOpacity(ev: ASSStyledEvent, effectiveTime: number): number {
  let factor = typeof ev.opacity === "number" ? ev.opacity : 1;
  const elapsedMs = Math.max(0, (effectiveTime - ev.start) * 1000);
  const remainingMs = Math.max(0, (ev.end - effectiveTime) * 1000);
  if (ev.fade_in_ms && ev.fade_in_ms > 0) {
    factor *= Math.min(1, elapsedMs / ev.fade_in_ms);
  }
  if (ev.fade_out_ms && ev.fade_out_ms > 0) {
    factor *= Math.min(1, remainingMs / ev.fade_out_ms);
  }
  return Math.max(0, Math.min(1, Number(factor.toFixed(2))));
}

function buildCueTextShadow(ev: ASSStyledEvent): string {
  const outlineColor = ev.outline_color || "#000000";
  const outlinePx = Math.max(0, Math.min(6, ev.outline ?? 2));
  const shadowPx = Math.max(0, Math.min(8, ev.shadow ?? 1));
  if (outlinePx <= 0 && shadowPx <= 0) {
    return "0 2px 10px rgba(0,0,0,0.85)";
  }
  const r = Math.max(1, Math.round(outlinePx));
  const parts = [
    `-${r}px -${r}px 0 ${outlineColor}`,
    `${r}px -${r}px 0 ${outlineColor}`,
    `-${r}px ${r}px 0 ${outlineColor}`,
    `${r}px ${r}px 0 ${outlineColor}`,
  ];
  if (shadowPx > 0) {
    const s = Math.round(shadowPx + 1);
    parts.push(`0 ${s}px ${s * 3}px rgba(0,0,0,0.88)`);
  }
  return parts.join(", ");
}

function baseCueTypography(
  ev: ASSStyledEvent,
  playResY: number,
  scale: number,
  effectiveTime: number,
): CSSProperties {
  const fontSizePx = Math.max(14, Math.round((ev.fontsize / Math.max(360, playResY)) * 420 * scale));
  return {
    color: ev.color || "#ffffff",
    fontWeight: ev.bold ? 700 : 500,
    fontStyle: ev.italic ? "italic" : "normal",
    fontSize: `${fontSizePx}px`,
    opacity: computeCueOpacity(ev, effectiveTime),
    textShadow: buildCueTextShadow(ev),
  };
}

function positionedCueStyle(
  ev: ASSStyledEvent,
  playResX: number,
  playResY: number,
  scale: number,
  effectiveTime: number,
): CSSProperties {
  const typography = baseCueTypography(ev, playResY, scale, effectiveTime);
  const leftPct = Math.max(2, Math.min(98, ((ev.pos?.[0] ?? 0) / Math.max(1, playResX)) * 100));
  const topPct = Math.max(2, Math.min(98, ((ev.pos?.[1] ?? 0) / Math.max(1, playResY)) * 100));
  const rot = ev.rotate_z ? ` rotate(${ev.rotate_z}deg)` : "";
  return {
    ...typography,
    position: "absolute",
    left: `${leftPct}%`,
    top: `${topPct}%`,
    transform: `translate(-50%, -50%)${rot}`,
    textAlign: "center",
  };
}

function regionBucketStyle(align: number): CSSProperties {
  const safeAlign = align >= 1 && align <= 9 ? align : 2;
  const col = (safeAlign - 1) % 3;
  const row = Math.floor((safeAlign - 1) / 3);

  const alignItems: CSSProperties["alignItems"] =
    col === 0 ? "flex-start" : col === 2 ? "flex-end" : "center";
  const textAlign: CSSProperties["textAlign"] =
    col === 0 ? "left" : col === 2 ? "right" : "center";
  const horizontal: CSSProperties =
    col === 0
      ? { left: "5%" }
      : col === 2
        ? { right: "5%" }
        : {
            left: "50%",
            transform: row === 1 ? "translate(-50%, -50%)" : "translateX(-50%)",
          };
  const vertical: CSSProperties =
    row === 2
      ? { top: "6%", flexDirection: "column" }
      : row === 1
        ? {
            top: "50%",
            ...(col !== 1 ? { transform: "translateY(-50%)" } : {}),
            flexDirection: "column",
          }
        : { bottom: "11%", flexDirection: "column-reverse" };

  return {
    position: "absolute",
    display: "flex",
    gap: "6px",
    maxWidth: "86%",
    alignItems,
    textAlign,
    ...horizontal,
    ...vertical,
  };
}

export function TVAssSubtitleOverlay({
  styledUrl,
  videoRef,
  subSize,
  offsetSeconds = 0,
  onActiveTextChange,
}: {
  styledUrl: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  subSize: "sm" | "md" | "lg";
  offsetSeconds?: number;
  onActiveTextChange?: (text: string) => void;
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
    const onTick = () => setCurrentTime(el.currentTime || 0);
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

  const effectiveTime = currentTime + offsetSeconds;
  const active = payload
    ? payload.events.filter((ev) => effectiveTime >= ev.start && effectiveTime <= ev.end)
    : [];
  const activeSummary = active.map((ev) => ev.text.replace(/\n+/g, " ")).join(" / ");

  useEffect(() => {
    onActiveTextChange?.(activeSummary);
  }, [activeSummary, onActiveTextChange]);

  if (!payload || payload.events.length === 0 || active.length === 0) {
    return null;
  }

  const scale = SUB_SIZE_SCALE[subSize];
  const positioned: ASSStyledEvent[] = [];
  const regionMap = new Map<number, ASSStyledEvent[]>();

  for (const ev of active) {
    if (ev.pos && Number.isFinite(ev.pos[0]) && Number.isFinite(ev.pos[1])) {
      positioned.push(ev);
    } else {
      const align = ev.alignment >= 1 && ev.alignment <= 9 ? ev.alignment : 2;
      const bucket = regionMap.get(align) ?? [];
      bucket.push(ev);
      regionMap.set(align, bucket);
    }
  }

  return (
    <div
      className="tv-ass-overlay"
      data-testid="tv-ass-overlay"
      aria-live="off"
    >
      {positioned.map((ev, index) => (
        <div
          key={`pos-${ev.start}-${ev.end}-${index}`}
          className="tv-ass-cue"
          style={positionedCueStyle(ev, payload.play_res_x, payload.play_res_y, scale, effectiveTime)}
        >
          {ev.text.split("\n").map((line, i) => (
            <span key={i} className="tv-ass-line">
              {line}
            </span>
          ))}
        </div>
      ))}
      {Array.from(regionMap.entries()).map(([align, cues]) => (
        <div
          key={`region-${align}`}
          className={`tv-ass-region tv-ass-align-${align}`}
          style={regionBucketStyle(align)}
        >
          {cues.map((ev, index) => (
            <div
              key={`reg-${align}-${ev.start}-${ev.end}-${index}`}
              className="tv-ass-cue"
              style={{
                ...baseCueTypography(ev, payload.play_res_y, scale, effectiveTime),
                ...(ev.rotate_z ? { transform: `rotate(${ev.rotate_z}deg)` } : {}),
              }}
            >
              {ev.text.split("\n").map((line, i) => (
                <span key={i} className="tv-ass-line">
                  {line}
                </span>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
