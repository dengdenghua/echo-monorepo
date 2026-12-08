import { useEffect, useState, type MutableRefObject, type RefObject } from "react";
import { CLIPS, prefersReducedMotion, type CompanionMood } from "./companion-pet-model";

interface UseCompanionSpriteParams {
  effectiveActive: boolean;
  fullscreenQuiet: boolean;
  mood: CompanionMood;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  oneShotRef: MutableRefObject<{ clip: string; since: number } | null>;
}

/**
 * Animates the sprite sheet onto the companion canvas at 24fps,
 * falling back cleanly to the static droplet image under reduced-motion or jsdom.
 */
export function useCompanionSprite({
  effectiveActive,
  fullscreenQuiet,
  mood,
  canvasRef,
  oneShotRef,
}: UseCompanionSpriteParams): boolean {
  const [canvasReady, setCanvasReady] = useState(false);

  useEffect(() => {
    if (!effectiveActive || fullscreenQuiet) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d", { alpha: true });
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    if (prefersReducedMotion()) {
      setCanvasReady(false);
      return;
    }

    let disposed = false;
    let timer = 0;
    const cache = new Map<string, HTMLImageElement>();
    const failed = new Set<string>();
    let startedAt = performance.now();
    let activeClip = "";

    const targetClipName = () => {
      if (oneShotRef.current) {
        const elapsedFrames = Math.floor(((performance.now() - oneShotRef.current.since) * 24) / 1000);
        const spec = CLIPS[oneShotRef.current.clip];
        if (!spec || elapsedFrames >= spec.frames) {
          oneShotRef.current = null;
        } else {
          return oneShotRef.current.clip;
        }
      }
      if (mood === "thinking") return "think";
      if (mood === "working") return "work";
      if (mood === "waiting") return "wait";
      if (mood === "success") return "success";
      return "idle";
    };

    const loadImage = (file: string): HTMLImageElement | null => {
      if (failed.has(file)) return null;
      const existing = cache.get(file);
      if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
      const img = new Image();
      cache.set(file, img);
      img.onload = () => {
        if (!disposed) drawFrame();
      };
      img.onerror = () => {
        failed.add(file);
        cache.delete(file);
        if (!disposed) setCanvasReady(false);
      };
      img.src = `./companion-assets/${file}`;
      return null;
    };

    const drawFrame = () => {
      if (disposed || !ctx) return;
      const clipName = targetClipName();
      if (clipName !== activeClip) {
        activeClip = clipName;
        startedAt = performance.now();
      }
      const spec = CLIPS[clipName] ?? CLIPS.idle!;
      const img = loadImage(spec.file);
      if (img) {
        const framePos = Math.max(0, Math.floor(((performance.now() - startedAt) * 24) / 1000));
        const idx = spec.loop ? framePos % spec.frames : Math.min(framePos, spec.frames - 1);
        const spriteIndex = spec.sequence[idx] ?? 0;
        const sx = (spriteIndex % spec.columns) * spec.size;
        const sy = Math.floor(spriteIndex / spec.columns) * spec.size;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, sx, sy, spec.size, spec.size, 0, 0, canvas.width, canvas.height);
        setCanvasReady(true);
      }
      timer = window.setTimeout(drawFrame, 1000 / 24);
    };

    drawFrame();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      for (const img of cache.values()) {
        img.onload = null;
        img.onerror = null;
      }
      cache.clear();
    };
  }, [effectiveActive, fullscreenQuiet, mood, canvasRef, oneShotRef]);

  return canvasReady;
}
