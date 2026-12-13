/**
 * Unified v5 小怪兽 / echo-imp pet avatar used across Echo chat header,
 * message turns, agent cards, and companion settings so every Echo surface
 * renders the same pet.
 */
import { useRef, useState } from "react";

import { EchoOrbGlyph } from "@/components/brand/echo-brand-mark";
import { cn } from "@/lib/utils";

import {
  COMPANION_DROPLET_URL,
  type CompanionMood,
  moodIndicatorColor,
} from "./companion-clips";
import {
  type OneShotClip,
  useCompanionSpriteCanvas,
  usePrefersReducedMotion,
} from "./companion-sprite";

export type EchoPetAvatarSize = "xs" | "sm" | "md" | "lg" | "fill";

const SIZE_CLASSES: Record<EchoPetAvatarSize, string> = {
  xs: "size-5 rounded-full",
  sm: "size-6 rounded-xl",
  md: "size-8 rounded-lg",
  lg: "size-12 rounded-xl",
  fill: "size-full",
};

const DOT_CLASSES: Record<EchoPetAvatarSize, string> = {
  xs: "-bottom-0.5 -right-0.5 size-2",
  sm: "-bottom-0.5 -right-0.5 size-2",
  md: "-bottom-0.5 -right-0.5 size-2.5",
  lg: "-bottom-0.5 -right-0.5 size-3",
  fill: "bottom-0 right-0 size-2",
};

export interface EchoPetAvatarProps {
  size?: EchoPetAvatarSize;
  mood?: CompanionMood;
  animated?: boolean;
  showStatusDot?: boolean;
  alt?: string;
  className?: string;
  greetNonce?: number;
}

export function EchoPetAvatar({
  size = "sm",
  mood = "idle",
  animated = false,
  showStatusDot = false,
  alt = "Echo",
  className,
  greetNonce = 0,
}: EchoPetAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const oneShotRef = useRef<OneShotClip | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  const canvasReady = useCompanionSpriteCanvas({
    canvasRef,
    active: animated && !imageFailed && !reducedMotion,
    mood,
    oneShotRef,
    greetNonce,
  });
  const showCanvas = animated && !imageFailed && !reducedMotion && canvasReady;

  return (
    <span
      data-echo-pet="echo-imp"
      data-mood={mood}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-visible",
        SIZE_CLASSES[size],
        className,
      )}
    >
      <span
        className={cn(
          "relative flex size-full items-center justify-center overflow-hidden bg-primary/8",
          size === "xs"
            ? "rounded-full"
            : size === "fill"
              ? "rounded-[inherit]"
              : "rounded-[inherit] border border-primary/20",
        )}
      >
        {imageFailed ? (
          <EchoOrbGlyph className="size-[72%] text-primary" />
        ) : (
          <>
            <img
              src={COMPANION_DROPLET_URL}
              alt={alt}
              draggable={false}
              hidden={showCanvas}
              className="size-full object-contain"
              onError={() => setImageFailed(true)}
            />
            {animated && !reducedMotion ? (
              <canvas
                ref={canvasRef}
                width={320}
                height={320}
                aria-hidden="true"
                className={cn(
                  "size-full object-contain",
                  !showCanvas && "pointer-events-none absolute inset-0 opacity-0",
                )}
              />
            ) : null}
          </>
        )}
      </span>
      {showStatusDot ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute rounded-full border border-background shadow-xs",
            DOT_CLASSES[size],
          )}
          style={{ backgroundColor: moodIndicatorColor(mood) }}
        />
      ) : null}
    </span>
  );
}
