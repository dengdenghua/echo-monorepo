/**
 * Shared 24fps sprite-sheet canvas player used by both the floating
 * WebCompanionPet and in-chat EchoPetAvatar.
 */
import { useEffect, useState, type RefObject } from "react";

import {
  COMPANION_ASSET_VERSION,
  COMPANION_ASSETS_BASE,
  COMPANION_CLIPS,
  type CompanionClipName,
  type CompanionMood,
  clipForMood,
  prefersReducedMotion,
} from "./companion-clips";

export interface OneShotClip {
  clip: CompanionClipName;
  since: number;
}

export function useCompanionSpriteCanvas({
  canvasRef,
  active,
  mood,
  oneShotRef,
  greetNonce = 0,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  active: boolean;
  mood: CompanionMood;
  oneShotRef?: RefObject<OneShotClip | null>;
  greetNonce?: number;
}): boolean {
  const [canvasReady, setCanvasReady] = useState(false);

  useEffect(() => {
    if (greetNonce > 0 && oneShotRef) {
      oneShotRef.current = { clip: "greet", since: performance.now() };
    }
  }, [greetNonce, oneShotRef]);

  useEffect(() => {
    if (!active) {
      setCanvasReady(false);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion()) {
      setCanvasReady(false);
      return;
    }

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d", { alpha: true });
    } catch {
      ctx = null;
    }
    if (!ctx) {
      setCanvasReady(false);
      return;
    }

    let disposed = false;
    let timer = 0;
    const cache = new Map<string, HTMLImageElement>();
    const failed = new Set<string>();
    let startedAt = performance.now();
    let activeClip: CompanionClipName | "" = "";

    const targetClipName = (): CompanionClipName => {
      const oneShot = oneShotRef?.current;
      if (oneShot) {
        const elapsedFrames = Math.floor(
          ((performance.now() - oneShot.since) * 24) / 1000,
        );
        const spec = COMPANION_CLIPS[oneShot.clip];
        if (!spec || elapsedFrames >= spec.frames) {
          if (oneShotRef) oneShotRef.current = null;
        } else {
          return oneShot.clip;
        }
      }
      return clipForMood(mood);
    };

    const loadImage = (file: string): HTMLImageElement | null => {
      if (failed.has(file)) return null;
      const existing = cache.get(file);
      if (existing) {
        return existing.complete && existing.naturalWidth > 0 ? existing : null;
      }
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
      img.src = `${COMPANION_ASSETS_BASE}/${file}?v=${COMPANION_ASSET_VERSION}`;
      return null;
    };

    const drawFrame = () => {
      if (disposed || !ctx) return;
      const clipName = targetClipName();
      if (clipName !== activeClip) {
        activeClip = clipName;
        startedAt = performance.now();
      }
      const spec = COMPANION_CLIPS[clipName] ?? COMPANION_CLIPS.idle;
      const img = loadImage(spec.file);
      if (img) {
        const framePos = Math.max(
          0,
          Math.floor(((performance.now() - startedAt) * 24) / 1000),
        );
        const idx = spec.loop
          ? framePos % spec.frames
          : Math.min(framePos, spec.frames - 1);
        const spriteIndex = spec.sequence[idx] ?? 0;
        const sx = (spriteIndex % spec.columns) * spec.size;
        const sy = Math.floor(spriteIndex / spec.columns) * spec.size;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(
          img,
          sx,
          sy,
          spec.size,
          spec.size,
          0,
          0,
          canvas.width,
          canvas.height,
        );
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
  }, [active, canvasRef, mood, oneShotRef]);

  return canvasReady;
}
