export const LIQUID_GLASS_INTERACTION_SETTLE_MS = 180;

export type LiquidGlassRenderState = "active" | "idle" | "suspended";

export type LiquidGlassFrameScheduler = Readonly<{
  request: (animateForMs?: number) => void;
  suspend: () => void;
  dispose: () => void;
}>;

type LiquidGlassFrameSchedulerOptions = Readonly<{
  requestFrame: (callback: FrameRequestCallback) => number;
  cancelFrame: (handle: number) => void;
  now: () => number;
  isVisible: () => boolean;
  render: (timestamp: number) => boolean;
  onStateChange?: (state: LiquidGlassRenderState) => void;
}>;

/**
 * Coalesce invalidations into one frame and keep rendering only for a short
 * interaction settle window. The compositor is completely idle afterwards.
 */
export function createLiquidGlassFrameScheduler({
  requestFrame,
  cancelFrame,
  now,
  isVisible,
  render,
  onStateChange,
}: LiquidGlassFrameSchedulerOptions): LiquidGlassFrameScheduler {
  let pendingFrame: number | null = null;
  let animateUntil = 0;
  let disposed = false;

  const setState = (state: LiquidGlassRenderState) => {
    onStateChange?.(state);
  };

  const tick = (timestamp: number) => {
    pendingFrame = null;
    if (disposed) return;
    if (!isVisible()) {
      animateUntil = 0;
      setState("suspended");
      return;
    }

    const canAnimate = render(timestamp);
    if (canAnimate && timestamp < animateUntil) {
      setState("active");
      pendingFrame = requestFrame(tick);
      return;
    }

    animateUntil = 0;
    setState("idle");
  };

  return {
    request(animateForMs = 0) {
      if (disposed) return;
      if (!isVisible()) {
        setState("suspended");
        return;
      }
      animateUntil = Math.max(animateUntil, now() + Math.max(0, animateForMs));
      if (pendingFrame !== null) return;
      setState("active");
      pendingFrame = requestFrame(tick);
    },
    suspend() {
      animateUntil = 0;
      if (pendingFrame !== null) cancelFrame(pendingFrame);
      pendingFrame = null;
      if (!disposed) setState("suspended");
    },
    dispose() {
      disposed = true;
      animateUntil = 0;
      if (pendingFrame !== null) cancelFrame(pendingFrame);
      pendingFrame = null;
    },
  };
}

export type CoverTransform = Readonly<{
  scale: number;
  cropX: number;
  cropY: number;
}>;

/**
 * Return the same centre/cover crop used by CSS background-size: cover.
 * Keeping this arithmetic explicit makes the WebGL and DOM fallback paths
 * independently testable against the real wallpaper dimensions.
 */
export function calculateCoverTransform(
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number,
  imageHeight: number,
): CoverTransform {
  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return { scale: 1, cropX: 0, cropY: 0 };
  }
  const scale = Math.max(
    viewportWidth / imageWidth,
    viewportHeight / imageHeight,
  );
  return {
    scale,
    cropX: (imageWidth * scale - viewportWidth) / 2,
    cropY: (imageHeight * scale - viewportHeight) / 2,
  };
}

export function liquidIntensityScale(intensity: string | undefined): number {
  if (intensity === "weak") return 0.72;
  if (intensity === "strong") return 1.28;
  return 1;
}

export type LiquidGlassShaderTuning = Readonly<{
  ior: number;
  thickness: number;
  roughness: number;
  dispersion: number;
  absorption: number;
  opacity: number;
  saturation: number;
  tint: readonly [number, number, number];
}>;

export type LiquidGlassSurfaceOptics = Readonly<{
  thicknessScale: number;
  alpha: number;
  edgeWidth: number;
}>;

/**
 * Material depth belongs to each surface, not to a single desktop-wide slab.
 * In particular, the Dock is a thin tray and must bend the scene less than a
 * widget or window even when they share the same user-facing tuning.
 */
export function liquidGlassSurfaceOptics(
  material: string | undefined,
  dock = false,
): LiquidGlassSurfaceOptics {
  if (dock) return { thicknessScale: 0.58, alpha: 0.44, edgeWidth: 2.4 };
  switch (material) {
    case "ultra-thin":
      return { thicknessScale: 0.38, alpha: 0.34, edgeWidth: 8 };
    case "thin":
      return { thicknessScale: 0.62, alpha: 0.46, edgeWidth: 10 };
    case "thick-dark":
      return { thicknessScale: 1, alpha: 0.56, edgeWidth: 18 };
    case "ultra-thick":
      return { thicknessScale: 1.12, alpha: 0.6, edgeWidth: 20 };
    case "thick":
    default:
      return { thicknessScale: 0.92, alpha: 0.53, edgeWidth: 16 };
  }
}

function boundedNumber(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed)
    ? Math.min(max, Math.max(min, parsed))
    : fallback;
}

function hexChannel(value: string, offset: number): number {
  return Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
}

export function liquidGlassShaderTuning(
  dataset: Record<string, string | undefined>,
): LiquidGlassShaderTuning {
  const transparency = boundedNumber(dataset.liquidTransparency, 72, 35, 100);
  const refraction = boundedNumber(dataset.liquidRefraction, 60, 0, 100);
  const frost = boundedNumber(dataset.liquidFrost, 32, 0, 64);
  const thickness = boundedNumber(dataset.liquidThickness, 8, 1, 24);
  const dispersion = boundedNumber(dataset.liquidDispersion, 8, 0, 40);
  const saturation = boundedNumber(dataset.liquidSaturation, 125, 70, 180);
  const tintStrength = boundedNumber(dataset.liquidTintStrength, 12, 0, 40);
  const tint = /^#[0-9a-f]{6}$/i.test(dataset.liquidTint ?? "")
    ? dataset.liquidTint!
    : "#dbeeff";

  const fill = 100 - transparency;

  return {
    // The control now maps directly to the physical refractive-index range
    // printed in the UI. Optical strength comes from thickness and incidence,
    // never from a second hidden multiplier.
    ior: 1 + refraction * 0.008,
    thickness,
    roughness: frost / 64,
    dispersion: dispersion / 1000,
    absorption: tintStrength / 40,
    // Transparency controls material fill, not the optical transmission.
    // A fully clear surface must still carry enough displaced wallpaper to
    // read as refractive glass instead of disappearing altogether.
    opacity: 0.66 + (fill / 100) * 0.32,
    saturation: saturation / 100,
    tint: [hexChannel(tint, 1), hexChannel(tint, 3), hexChannel(tint, 5)],
  };
}

export function nativeLiquidGlassOwnsOptics(
  state: string | undefined,
  backend: string | undefined,
): boolean {
  return (
    state === "ready" &&
    (backend === "appkit" || backend === "kwin-wayland-effect")
  );
}

/**
 * Rounded-box distance using a fourth-order superellipse at the corners.
 * CSS `corner-shape: squircle` uses the same continuous-corner family; the
 * exponent keeps more of the corner full than a circular arc while retaining
 * straight box edges.
 */
export function roundedSuperellipseDistance(
  x: number,
  y: number,
  halfWidth: number,
  halfHeight: number,
  radius: number,
  exponent = 4,
): number {
  const safeExponent = Math.max(2, exponent);
  const qx = Math.abs(x) - halfWidth + radius;
  const qy = Math.abs(y) - halfHeight + radius;
  const outsideX = Math.max(qx, 0);
  const outsideY = Math.max(qy, 0);
  const cornerDistance = Math.pow(
    Math.pow(outsideX, safeExponent) + Math.pow(outsideY, safeExponent),
    1 / safeExponent,
  );
  return Math.min(Math.max(qx, qy), 0) + cornerDistance - radius;
}

export type LiquidScissorRect = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

/** Clamp a floating-point lens rectangle to the physical canvas. */
export function calculateLiquidScissor(
  left: number,
  bottom: number,
  width: number,
  height: number,
  canvasWidth: number,
  canvasHeight: number,
): LiquidScissorRect | null {
  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(bottom));
  const right = Math.min(canvasWidth, Math.ceil(left + width));
  const top = Math.min(canvasHeight, Math.ceil(bottom + height));
  if (right <= x || top <= y) return null;
  return { x, y, width: right - x, height: top - y };
}
