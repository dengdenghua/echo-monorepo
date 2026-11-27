export type TVLiquidGlassProfile =
  | "right"
  | "left"
  | "bottom"
  | "bottom-wide"
  | "pill";

type ProfileSpec = {
  id: string;
  profile: TVLiquidGlassProfile;
  width: number;
  height: number;
  radius: number;
  bevel: number;
  scaleR: number;
  scaleG: number;
  scaleB: number;
};

const PROFILE_SPECS: readonly ProfileSpec[] = [
  {
    id: "tv-lg-lens-right",
    profile: "right",
    width: 160,
    height: 256,
    radius: 22,
    bevel: 22,
    scaleR: 16,
    scaleG: 13.5,
    scaleB: 11,
  },
  {
    id: "tv-lg-lens-left",
    profile: "left",
    width: 160,
    height: 256,
    radius: 22,
    bevel: 22,
    scaleR: 16,
    scaleG: 13.5,
    scaleB: 11,
  },
  {
    id: "tv-lg-lens-bottom",
    profile: "bottom",
    width: 256,
    height: 144,
    radius: 26,
    bevel: 18,
    scaleR: 16,
    scaleG: 13.5,
    scaleB: 11,
  },
  {
    id: "tv-lg-lens-bottom-wide",
    profile: "bottom-wide",
    width: 256,
    height: 144,
    radius: 26,
    bevel: 18,
    scaleR: 16,
    scaleG: 13.5,
    scaleB: 11,
  },
  {
    id: "tv-lg-lens-pill",
    profile: "pill",
    width: 224,
    height: 96,
    radius: 40,
    bevel: 16,
    scaleR: 11,
    scaleG: 9.5,
    scaleB: 8,
  },
];

const FALLBACK_NEUTRAL_SVG = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" preserveAspectRatio="none">` +
    `<rect width="8" height="8" fill="rgb(128,128,128)"/></svg>`,
)}`;

const cachedDataUrls = new Map<TVLiquidGlassProfile, string>();

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * C^1-continuous convex bevel falloff so slope is zero where the bevel meets
 * the flat central lens (preventing any visible interior seam).
 */
function convexBevelMagnitude(distFromEdge: number, bevel: number): number {
  if (bevel <= 0 || distFromEdge >= bevel) return 0;
  const t = clamp(1 - Math.max(0, distFromEdge) / bevel, 0, 1);
  const s = smoothstep01(t);
  return s * s;
}

function isJsdomEnvironment(): boolean {
  return (
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent || "")
  );
}

function roundedBoxVector(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  bevel: number,
  infinityBottom = false,
): { nx: number; ny: number } {
  const effectiveHeight = infinityBottom ? height + 2000 : height;
  const cx = width * 0.5;
  const cy = effectiveHeight * 0.5;
  const hx = Math.max(0, width * 0.5 - radius);
  const hy = Math.max(0, effectiveHeight * 0.5 - radius);

  const px = x - cx;
  const py = y - cy;
  const qx = Math.abs(px) - hx;
  const qy = Math.abs(py) - hy;

  const dx = Math.max(qx, 0);
  const dy = Math.max(qy, 0);
  const outDist = Math.hypot(dx, dy);
  const inDist = Math.min(Math.max(qx, qy), 0);
  const sd = outDist + inDist - radius;

  const distFromEdge = sd < 0 ? -sd : 0;
  const mag = convexBevelMagnitude(distFromEdge, bevel);
  if (mag <= 1e-6) return { nx: 0, ny: 0 };

  let ux = 0;
  let uy = 0;
  if (outDist > 1e-5) {
    ux = (dx / outDist) * (px >= 0 ? 1 : -1);
    uy = (dy / outDist) * (py >= 0 ? 1 : -1);
  } else if (qx >= qy) {
    ux = px >= 0 ? 1 : -1;
  } else {
    uy = py >= 0 ? 1 : -1;
  }

  // Smoothly attenuate vertical pull right against flush bottom bezel.
  if (infinityBottom) {
    const bottomFade = smoothstep01(clamp((height - y) / Math.max(1, bevel * 0.5), 0, 1));
    uy *= bottomFade;
    const norm = Math.hypot(ux, uy);
    if (norm > 1e-6 && norm < 1) {
      ux = ux * (norm > 0 ? 1 : 0);
    }
  }

  return { nx: ux * mag, ny: uy * mag };
}

function rightEdgeBevelVector(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  bevel: number,
): { nx: number; ny: number } {
  // Flush right edge (and beyond bevel into flat interior) stays 100% neutral.
  if (x >= bevel || x >= width) return { nx: 0, ny: 0 };

  const inTopCorner = y < radius;
  const inBottomCorner = y > height - radius;

  if (!inTopCorner && !inBottomCorner) {
    const mag = convexBevelMagnitude(x, bevel);
    return mag > 1e-6 ? { nx: -mag, ny: 0 } : { nx: 0, ny: 0 };
  }

  const cy = inTopCorner ? radius : height - radius;
  const vx = x - radius; // <= 0
  const vy = y - cy; // <= 0 in top corner, >= 0 in bottom corner
  const distFromCornerCenter = Math.hypot(vx, vy);
  if (distFromCornerCenter < 1e-5) return { nx: 0, ny: 0 };

  const distFromArc = Math.max(0, radius - distFromCornerCenter);
  const baseMag = convexBevelMagnitude(distFromArc, bevel);
  if (baseMag <= 1e-6) return { nx: 0, ny: 0 };

  // Smoothly taper displacement to 0 as the corner meets the flush top/bottom bezel (x -> radius).
  const bezelDistFromEdge = inTopCorner ? y : height - y;
  const edgeProximity = 1 - clamp(bezelDistFromEdge / Math.max(1, radius), 0, 1);
  const horizontalProgress = smoothstep01(clamp(x / Math.max(1, radius), 0, 1));
  const flushAtten = 1 - horizontalProgress * smoothstep01(edgeProximity);
  const mag = baseMag * flushAtten;
  if (mag <= 1e-6) return { nx: 0, ny: 0 };

  const ux = vx / distFromCornerCenter;
  const uy = (vy / distFromCornerCenter) * (1 - horizontalProgress * 0.85);
  return { nx: ux * mag, ny: uy * mag };
}

/**
 * Computes normalized 2D optical bevel displacement vector in [-1, 1] for a
 * dock-aware SDF profile. Flush screen-bezel edges and the flat center band
 * return exact { nx: 0, ny: 0 }.
 */
export function computeBevelDisplacementVector(
  x: number,
  y: number,
  width: number,
  height: number,
  profile: TVLiquidGlassProfile,
  customRadius?: number,
  customBevel?: number,
): { nx: number; ny: number } {
  if (width <= 0 || height <= 0) return { nx: 0, ny: 0 };
  const radius =
    customRadius ??
    (profile === "pill" ? Math.min(width, height) * 0.42 : profile.startsWith("bottom") ? 26 : 22);
  const bevel =
    customBevel ?? (profile === "pill" ? 16 : profile.startsWith("bottom") ? 18 : 22);

  switch (profile) {
    case "right":
      return rightEdgeBevelVector(x, y, width, height, radius, bevel);
    case "left": {
      const mirrored = rightEdgeBevelVector(width - x, y, width, height, radius, bevel);
      return { nx: -mirrored.nx, ny: mirrored.ny };
    }
    case "bottom":
      return roundedBoxVector(x, y, width, height, radius, bevel, true);
    case "bottom-wide": {
      // Exposed top edge only; left, right, and bottom touch viewport bezels.
      if (y >= bevel || x <= 0 || x >= width) return { nx: 0, ny: 0 };
      const mag = convexBevelMagnitude(y, bevel);
      return mag > 1e-6 ? { nx: 0, ny: -mag } : { nx: 0, ny: 0 };
    }
    case "pill":
      return roundedBoxVector(x, y, width, height, radius, bevel, false);
  }
}

/**
 * Generates and caches a 2D SDF bevel PNG displacement map for the given dock
 * orientation. Safely falls back to a tiny neutral SVG data URL in JSDOM/SSR.
 */
export function generateBevelMapDataUrl(profile: TVLiquidGlassProfile): string {
  const existing = cachedDataUrls.get(profile);
  if (existing) return existing;

  const spec = PROFILE_SPECS.find((item) => item.profile === profile) ?? PROFILE_SPECS[4]!;
  if (typeof document === "undefined" || isJsdomEnvironment()) {
    cachedDataUrls.set(profile, FALLBACK_NEUTRAL_SVG);
    return FALLBACK_NEUTRAL_SVG;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = spec.width;
    canvas.height = spec.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      cachedDataUrls.set(profile, FALLBACK_NEUTRAL_SVG);
      return FALLBACK_NEUTRAL_SVG;
    }

    const imageData = ctx.createImageData(spec.width, spec.height);
    const data = imageData.data;

    for (let y = 0; y < spec.height; y++) {
      for (let x = 0; x < spec.width; x++) {
        const { nx, ny } = computeBevelDisplacementVector(
          x + 0.5,
          y + 0.5,
          spec.width,
          spec.height,
          spec.profile,
          spec.radius,
          spec.bevel,
        );
        const idx = (y * spec.width + x) * 4;
        data[idx] = clamp(Math.round(128 + nx * 127), 0, 255);
        data[idx + 1] = clamp(Math.round(128 + ny * 127), 0, 255);
        data[idx + 2] = 128;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const pngUrl = canvas.toDataURL("image/png");
    const resolved = pngUrl.startsWith("data:image/png") ? pngUrl : FALLBACK_NEUTRAL_SVG;
    cachedDataUrls.set(profile, resolved);
    return resolved;
  } catch {
    cachedDataUrls.set(profile, FALLBACK_NEUTRAL_SVG);
    return FALLBACK_NEUTRAL_SVG;
  }
}

function OpticalDispersionFilter({
  id,
  href,
  scaleR,
  scaleG,
  scaleB,
}: {
  id: string;
  href: string;
  scaleR: number;
  scaleG: number;
  scaleB: number;
}) {
  return (
    <filter
      id={id}
      x="0%"
      y="0%"
      width="100%"
      height="100%"
      colorInterpolationFilters="sRGB"
    >
      <feImage
        href={href}
        x="0%"
        y="0%"
        width="100%"
        height="100%"
        preserveAspectRatio="none"
        result="dispMap"
      />
      <feDisplacementMap
        in="SourceGraphic"
        in2="dispMap"
        scale={scaleR}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispR"
      />
      <feColorMatrix
        in="dispR"
        type="matrix"
        values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
        result="chanR"
      />
      <feDisplacementMap
        in="SourceGraphic"
        in2="dispMap"
        scale={scaleG}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispG"
      />
      <feColorMatrix
        in="dispG"
        type="matrix"
        values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
        result="chanG"
      />
      <feDisplacementMap
        in="SourceGraphic"
        in2="dispMap"
        scale={scaleB}
        xChannelSelector="R"
        yChannelSelector="G"
        result="dispB"
      />
      <feColorMatrix
        in="dispB"
        type="matrix"
        values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
        result="chanB"
      />
      <feBlend in="chanR" in2="chanG" mode="screen" result="rg" />
      <feBlend in="rg" in2="chanB" mode="screen" />
    </filter>
  );
}

/**
 * Shared Chromium SVG optical refraction + RGB chromatic dispersion filters
 * for dock-aware Liquid Glass surfaces. Flush monitor-bezel edges remain
 * strictly neutral (128,128) while exposed edges & rounded corners bend
 * light through a C^1-continuous 2D SDF lens.
 */
export function TVLiquidGlassFilter() {
  const pillSpec = PROFILE_SPECS[4]!;
  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{
        position: "fixed",
        width: 0,
        height: 0,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      <defs>
        {PROFILE_SPECS.map((spec) => (
          <OpticalDispersionFilter
            key={spec.id}
            id={spec.id}
            href={generateBevelMapDataUrl(spec.profile)}
            scaleR={spec.scaleR}
            scaleG={spec.scaleG}
            scaleB={spec.scaleB}
          />
        ))}
        <OpticalDispersionFilter
          id="tv-liquid-glass-lens"
          href={generateBevelMapDataUrl(pillSpec.profile)}
          scaleR={pillSpec.scaleR}
          scaleG={pillSpec.scaleG}
          scaleB={pillSpec.scaleB}
        />
      </defs>
    </svg>
  );
}
