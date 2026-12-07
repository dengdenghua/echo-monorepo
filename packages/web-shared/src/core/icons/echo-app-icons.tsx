import { memo, useId, type ReactNode } from "react";
import { ECHO_GLASS_TONE_PALETTES } from "./echo-entity-icon-spec.generated";
import type { EchoGlassIconId, EchoGlassTone } from "./echo-glass-icons";

/**
 * Echo OS Original Liquid Glass × 光感几何 Icon Suite (4K Pure-Vector Edition).
 *
 * Design architecture (inspired by Apple tvOS/macOS 26 Liquid Glass & Huawei
 * HarmonyOS "以光构物" translucent luminous geometry, 100% original Echo OS symbols):
 * 1. Pure mathematical vector geometry (`<path>`, `<linearGradient>`,
 *    `<radialGradient>`, `<clipPath>`) with ZERO SVG `<filter>` /
 *    `<feGaussianBlur>` tags and ZERO `<image>` bitmaps — infinite sharpness
 *    at every DPI and Dock magnification factor.
 * 2. Luminous high-key diagonal canvases with ZERO muddy black-edge vignettes,
 *    combining vibrant clean hues with airy pearl/silver-mist light canvases.
 * 3. Multi-plane translucent material stack (`frost`, `glass`, `tint`, `flat`)
 *    mapping natively to 3-layer TV parallax (`.tv-layer-back`, `.tv-layer-mid`,
 *    `.tv-layer-front`) and desktop squircle / free-object plates.
 */

type Stops = readonly [string, string] | readonly [string, string, string];
type Depth = "back" | "mid" | "front";
type Point = readonly [number, number];

interface ShapeLayer {
  d: string;
  depth?: Depth;
  /**
   * frost = translucent frosted white/mist backplane with luminous inner chamfer;
   * glass = crisp Apple Liquid Glass pearl foreground layer;
   * tint  = translucent colored acrylic / crystal glass;
   * flat  = clean unstroked or rounded-cap geometric vector accent.
   */
  kind: "frost" | "glass" | "tint" | "flat";
  colors?: Stops;
  stroke?: number;
  opacity?: number;
  transform?: string;
  /** Optional SVG path clipping this layer cleanly inside a screen or card. */
  clipTo?: string;
  /** Pure-vector radial bloom behind glowing nodes: [cx, cy, r, hexColor]. */
  halo?: readonly [number, number, number, string];
  evenodd?: boolean;
}

interface IconSpec {
  bg?: Stops;
  tvBg?: Stops;
  /** High-key pearl/silver/ice canvas (brighter top sheen, whisper-light shadow). */
  lightCanvas?: boolean;
  ambient?: string;
  /** Optional contact shadow color; defaults to darkest bg stop or cool slate. */
  shadow?: string;
  layers: ShapeLayer[];
  /** Wide 160x96 atmospheric vector backdrop rendered in `.tv-layer-back`. */
  tvBackdrop?: ShapeLayer[];
  group?: { from: number; to: number; className: string };
}

const PEARL_GLASS: Stops = ["#FFFFFF", "#F8FBFF", "#E5EEF9"];
const FROST_GLASS: Stops = [
  "rgba(255,255,255,0.52)",
  "rgba(255,255,255,0.28)",
  "rgba(255,255,255,0.14)",
];
const LIGHT_CANVAS_FROST: Stops = [
  "rgba(148,163,184,0.24)",
  "rgba(148,163,184,0.10)",
];

const fmt = (n: number) => n.toFixed(2);

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;

const ring = (cx: number, cy: number, rOuter: number, rInner: number) =>
  `${circle(cx, cy, rOuter)}${circle(cx, cy, rInner)}`;

/** Closed rounded-capsule contour between (x1,y1) and (x2,y2) of radius r. */
function capsule(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * r;
  const ny = (dx / len) * r;
  return `M${fmt(x1 + nx)} ${fmt(y1 + ny)}L${fmt(x2 + nx)} ${fmt(y2 + ny)}A${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(x2 - nx)} ${fmt(y2 - ny)}L${fmt(x1 - nx)} ${fmt(y1 - ny)}A${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(x1 + nx)} ${fmt(y1 + ny)}Z`;
}

/** Polygon with smoothly filleted quadratic Bezier corners. */
function roundedPolygonPath(pts: readonly Point[], radius: number): string {
  const n = pts.length;
  const segs: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y) || 1;
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l2 = Math.hypot(v2x, v2y) || 1;
    const cut = Math.min(radius, l1 * 0.36, l2 * 0.36);
    const sX = curr[0] + (v1x / l1) * cut;
    const sY = curr[1] + (v1y / l1) * cut;
    const eX = curr[0] + (v2x / l2) * cut;
    const eY = curr[1] + (v2y / l2) * cut;
    segs.push(i === 0 ? `M${fmt(sX)} ${fmt(sY)}` : `L${fmt(sX)} ${fmt(sY)}`);
    segs.push(`Q${fmt(curr[0])} ${fmt(curr[1])} ${fmt(eX)} ${fmt(eY)}`);
  }
  segs.push("Z");
  return segs.join("");
}

/**
 * C1-smooth 8-lobe precision geometric gear (zero jagged points or sharp corners).
 * Uses paired collinear quadratic transitions between inner root and outer crest arcs.
 */
function smoothGearPath(
  cx: number,
  cy: number,
  teeth = 8,
  rOuter = 32,
  rRoot = 24.4,
  rBore = 11.4,
): string {
  const step = (Math.PI * 2) / teeth;
  const pt = (ang: number, rad: number): Point => [
    cx + Math.cos(ang) * rad,
    cy + Math.sin(ang) * rad,
  ];
  const cmds: string[] = [];
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step - Math.PI / 2;
    const rootL = pt(a - step * 0.33, rRoot);
    const c1 = pt(a - step * 0.23, rRoot);
    const c2 = pt(a - step * 0.14, rOuter);
    const midL: Point = [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2];
    const crestL = pt(a - step * 0.085, rOuter);
    const crestR = pt(a + step * 0.085, rOuter);
    const c3 = pt(a + step * 0.14, rOuter);
    const c4 = pt(a + step * 0.23, rRoot);
    const midR: Point = [(c3[0] + c4[0]) / 2, (c3[1] + c4[1]) / 2];
    const rootR = pt(a + step * 0.33, rRoot);

    if (i === 0) {
      cmds.push(`M${fmt(rootL[0])} ${fmt(rootL[1])}`);
    } else {
      cmds.push(
        `A${fmt(rRoot)} ${fmt(rRoot)} 0 0 1 ${fmt(rootL[0])} ${fmt(rootL[1])}`,
      );
    }
    cmds.push(`Q${fmt(c1[0])} ${fmt(c1[1])} ${fmt(midL[0])} ${fmt(midL[1])}`);
    cmds.push(`Q${fmt(c2[0])} ${fmt(c2[1])} ${fmt(crestL[0])} ${fmt(crestL[1])}`);
    cmds.push(
      `A${fmt(rOuter)} ${fmt(rOuter)} 0 0 1 ${fmt(crestR[0])} ${fmt(crestR[1])}`,
    );
    cmds.push(`Q${fmt(c3[0])} ${fmt(c3[1])} ${fmt(midR[0])} ${fmt(midR[1])}`);
    cmds.push(`Q${fmt(c4[0])} ${fmt(c4[1])} ${fmt(rootR[0])} ${fmt(rootR[1])}`);
  }
  const firstRootL = pt(-Math.PI / 2 - step * 0.33, rRoot);
  cmds.push(
    `A${fmt(rRoot)} ${fmt(rRoot)} 0 0 1 ${fmt(firstRootL[0])} ${fmt(firstRootL[1])}Z`,
  );
  cmds.push(circle(cx, cy, rBore));
  return cmds.join("");
}

/** Four-point Echo starlight emblem. */
function star4(cx: number, cy: number, rOuter: number, rInner: number): string {
  return [
    `M${fmt(cx)} ${fmt(cy - rOuter)}`,
    `Q${fmt(cx + rInner)} ${fmt(cy - rInner)} ${fmt(cx + rOuter)} ${fmt(cy)}`,
    `Q${fmt(cx + rInner)} ${fmt(cy + rInner)} ${fmt(cx)} ${fmt(cy + rOuter)}`,
    `Q${fmt(cx - rInner)} ${fmt(cy + rInner)} ${fmt(cx - rOuter)} ${fmt(cy)}`,
    `Q${fmt(cx - rInner)} ${fmt(cy - rInner)} ${fmt(cx)} ${fmt(cy - rOuter)}Z`,
  ].join("");
}

const ECHO_C_SHELL =
  "M67.5 22.5a6.5 6.5 0 0 1 0 13H45.5a14.5 14.5 0 0 0 0 29h22a6.5 6.5 0 0 1 0 13H45.5a27.5 27.5 0 0 1 0-55Z";

const HERO_PLAY_TRIANGLE = roundedPolygonPath(
  [
    [40.5, 31.5],
    [70.5, 50],
    [40.5, 68.5],
  ],
  4.6,
);

const CARD_PLAY_TRIANGLE = roundedPolygonPath(
  [
    [46.6, 42.6],
    [58.8, 50],
    [46.6, 57.4],
  ],
  2.2,
);

const ROUNDED_BOLT = roundedPolygonPath(
  [
    [57.5, 16.5],
    [27.5, 53.5],
    [47.5, 53.5],
    [42.5, 83.5],
    [72.5, 46.5],
    [52.5, 46.5],
  ],
  3.2,
);

const SMOOTH_GEAR = smoothGearPath(50, 50);

const DOWNLOAD_ARROW =
  "M45.5 20a4.5 4.5 0 0 1 9 0v26.2l8.3-8.3a4.5 4.5 0 0 1 6.4 6.4l-16 16a4.5 4.5 0 0 1-6.4 0l-16-16a4.5 4.5 0 0 1 6.4-6.4l8.3 8.3Z";

const DOWNLOAD_TRAY = rr(24, 68, 52, 8.5, 4.25);

/** Isometric cube faces around (50, 50) for ECHO Hub. */
const HUB_TOP_FACE = "M50 18.5L77.2 34.2L50 50L22.8 34.2Z";
const HUB_LEFT_FACE = "M22.8 34.2L50 50V81.5L22.8 65.8Z";
const HUB_RIGHT_FACE = "M77.2 34.2L50 50V81.5L77.2 65.8Z";

const PHOTO_PETAL = rr(42.5, 15.5, 15, 29.5, 7.5);

const ICONS: Record<EchoGlassIconId, IconSpec> = {
  "echo-brand": {
    bg: ["#2B74FF", "#1E4AE8", "#162DB8"],
    tvBg: ["#2B74FF", "#1E4AE8", "#162DB8"],
    ambient: "#5AE6FF",
    shadow: "#0E238A",
    layers: [
      {
        d: ECHO_C_SHELL,
        depth: "mid",
        kind: "frost",
        transform: "translate(46 50) scale(1.05) translate(-50 -50)",
        opacity: 0.62,
      },
      { d: ECHO_C_SHELL, depth: "front", kind: "glass" },
      {
        d: circle(67, 50, 9.5),
        depth: "front",
        kind: "tint",
        colors: ["#ECFFFF", "#5CE8FF", "#129CFF"],
        halo: [67, 50, 22, "#5AE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 42),
        kind: "flat",
        colors: ["rgba(120,232,255,0.16)", "rgba(56,180,255,0.02)"],
      },
      {
        d: "M-10 70C36 32 118 76 170 26V104H-10Z",
        kind: "flat",
        colors: ["rgba(140,235,255,0.14)", "rgba(56,180,255,0.01)"],
      },
    ],
  },

  play: {
    bg: ["#FF6B6B", "#F23557", "#D41A46"],
    tvBg: ["#FF6B6B", "#F23557", "#D41A46"],
    ambient: "#FFC2B8",
    shadow: "#8F0F2E",
    layers: [
      {
        d: ring(50, 50, 38, 36.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.16)", "rgba(255,255,255,0.03)"],
        evenodd: true,
      },
      {
        d: circle(50, 50, 30),
        depth: "mid",
        kind: "frost",
      },
      {
        d: circle(50, 50, 22.5),
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.04)"],
      },
      {
        d: HERO_PLAY_TRIANGLE,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M-8 66C32 32 76 74 168 30V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,210,200,0.16)", "rgba(255,130,150,0.02)"],
      },
    ],
  },

  flower: {
    // Luminous Pure Pearl Canvas (Apple/Huawei/Xiaomi Photos freshness)
    bg: ["#FFFFFF", "#F7F9FD", "#EBF0F8"],
    tvBg: ["#FFFFFF", "#F7F9FD", "#EBF0F8"],
    lightCanvas: true,
    ambient: "#FFD8B5",
    shadow: "#64748B",
    layers: [
      // 4 Diagonal translucent frosted glass petals (mid parallax plane)
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#FFC44D", "#FF8B28"],
        opacity: 0.84,
        transform: "rotate(45 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#4CE89C", "#18C27C"],
        opacity: 0.84,
        transform: "rotate(135 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#A688FF", "#6C4EF6"],
        opacity: 0.84,
        transform: "rotate(225 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#FF7CB8", "#EC3D86"],
        opacity: 0.84,
        transform: "rotate(315 50 50)",
      },
      // 4 Cardinal overlapping petals + crisp pearl center gem (front parallax plane)
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#FF7566", "#F23B4B"],
        opacity: 0.86,
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#FFE055", "#FFAA1D"],
        opacity: 0.86,
        transform: "rotate(90 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#3CE8D6", "#12B5B8"],
        opacity: 0.86,
        transform: "rotate(180 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#54D8FF", "#1E8EF5"],
        opacity: 0.86,
        transform: "rotate(270 50 50)",
      },
      {
        d: circle(50, 50, 5.4),
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(255,212,175,0.24)", "rgba(186,230,255,0.08)"],
      },
      {
        d: circle(80, 48, 56),
        kind: "flat",
        colors: ["rgba(203,213,225,0.10)", "rgba(203,213,225,0.01)"],
      },
    ],
  },

  grid: {
    bg: ["#9472FF", "#6842F5", "#4D29D9"],
    tvBg: ["#9472FF", "#6842F5", "#4D29D9"],
    ambient: "#B8DEFF",
    shadow: "#2D1699",
    layers: [
      {
        d: rr(20, 20, 26, 26, 8.5),
        depth: "mid",
        kind: "glass",
        opacity: 0.94,
      },
      {
        d: rr(54, 54, 26, 26, 8.5),
        depth: "mid",
        kind: "frost",
        colors: ["rgba(255,255,255,0.68)", "rgba(255,255,255,0.38)"],
      },
      { d: rr(20, 54, 26, 26, 8.5), depth: "front", kind: "glass" },
      {
        d: rr(54, 20, 26, 26, 8.5),
        depth: "front",
        kind: "tint",
        colors: ["#DCFFFF", "#5CE4FF", "#1CA0F8"],
        transform: "rotate(8 67 33)",
        halo: [67, 33, 21, "#5CE4FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(186,230,255,0.12)", "rgba(186,230,255,0.01)"],
      },
      {
        d: "M-10 72C38 28 118 80 170 24V104H-10Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.13)", "rgba(255,255,255,0.01)"],
      },
    ],
  },

  monitor: {
    // 100% front-facing minimalist frosted glass display (zero Vista tilt)
    bg: ["#48B8FF", "#1E7FF5", "#1256D4"],
    tvBg: ["#48B8FF", "#1E7FF5", "#1256D4"],
    ambient: "#94F0FF",
    shadow: "#0B3691",
    layers: [
      {
        d: rr(35, 73.5, 30, 5.2, 2.6),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(14, 18.5, 72, 49, 11.5),
        depth: "mid",
        kind: "frost",
        opacity: 0.78,
      },
      {
        d: rr(16, 20, 68, 46, 10),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(20.5, 24.5, 59, 37, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#70E8FF", "#2A88FF", "#3A4DF2"],
      },
      {
        d: "M20.5 49C33 39 45 55 59 42C66 35 73 37 79.5 41V61.5H20.5Z",
        depth: "front",
        kind: "tint",
        colors: ["rgba(205,250,255,0.82)", "rgba(74,230,220,0.68)"],
        clipTo: rr(20.5, 24.5, 59, 37, 6.5),
      },
      {
        d: "M20.5 54C36 45 50 58 79.5 48V61.5H20.5Z",
        depth: "front",
        kind: "tint",
        colors: ["rgba(255,255,255,0.52)", "rgba(130,220,255,0.34)"],
        clipTo: rr(20.5, 24.5, 59, 37, 6.5),
      },
    ],
    tvBackdrop: [
      {
        d: "M-6 64C40 44 120 44 166 64",
        kind: "flat",
        colors: ["rgba(190,248,255,0.24)", "rgba(190,248,255,0.06)"],
        stroke: 2.0,
      },
    ],
  },

  gear: {
    // Clean Luminous Silver-Mist Canvas + smooth 8-lobe anodized gear & pearl ring
    bg: ["#F1F5FA", "#DFE7F2", "#C9D5E6"],
    tvBg: ["#F1F5FA", "#DFE7F2", "#C9D5E6"],
    lightCanvas: true,
    ambient: "#7CD4FF",
    shadow: "#475569",
    layers: [
      {
        d: ring(50, 50, 38.5, 37),
        depth: "back",
        kind: "flat",
        colors: ["rgba(100,116,139,0.20)", "rgba(100,116,139,0.06)"],
        evenodd: true,
      },
      {
        d: SMOOTH_GEAR,
        depth: "mid",
        kind: "tint",
        colors: ["#94A7BE", "#667994", "#485A75"],
        evenodd: true,
      },
      {
        d: ring(50, 50, 21, 12),
        depth: "front",
        kind: "glass",
        evenodd: true,
      },
      {
        d: circle(50, 50, 7.2),
        depth: "front",
        kind: "tint",
        colors: ["#B8F4FF", "#38A8FF", "#166CE8"],
        halo: [50, 50, 14, "#5CE0FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 46),
        kind: "flat",
        colors: ["rgba(148,163,184,0.12)", "rgba(148,163,184,0.01)"],
      },
      {
        d: "M-8 66C44 36 116 70 168 30V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.02)"],
      },
    ],
  },

  search: {
    // Airy Ice-Sky Canvas + bold oceanic frosted search ring & translucent lens
    bg: ["#EAF5FF", "#D2EAFF", "#B5DCFF"],
    tvBg: ["#EAF5FF", "#D2EAFF", "#B5DCFF"],
    lightCanvas: true,
    ambient: "#5CC8FF",
    shadow: "#2B6CB0",
    layers: [
      {
        d: circle(45, 44, 33),
        depth: "back",
        kind: "flat",
        colors: ["rgba(56,168,255,0.14)", "rgba(56,168,255,0.03)"],
      },
      {
        d: circle(45, 44, 17.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(112,226,255,0.48)", "rgba(38,144,250,0.22)"],
      },
      {
        d: capsule(59, 58, 76, 75, 5.8),
        depth: "mid",
        kind: "tint",
        colors: ["#5CC4FF", "#1D78F2"],
      },
      {
        d: ring(45, 44, 24.5, 14.2),
        depth: "front",
        kind: "tint",
        colors: ["#4EB2FF", "#1C74F2", "#1252C8"],
        evenodd: true,
      },
      {
        d: "M35.5 39a11.5 11.5 0 0 1 11.5-10.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E0F6FF"],
        stroke: 2.8,
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 52),
        kind: "flat",
        colors: ["rgba(56,168,255,0.10)", "rgba(56,168,255,0.01)"],
      },
      {
        d: "M-8 32C46 66 112 28 168 62V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.02)"],
      },
    ],
  },

  "play-file": {
    // Modern frosted stacked media cards + floating play crystal (zero vintage film reel)
    bg: ["#B878FF", "#8546F5", "#5F2CE0"],
    tvBg: ["#B878FF", "#8546F5", "#5F2CE0"],
    ambient: "#F0C4FF",
    shadow: "#3C1799",
    layers: [
      {
        d: rr(18, 15, 54, 58, 12),
        depth: "back",
        kind: "frost",
        transform: "rotate(-10 45 44)",
        opacity: 0.85,
      },
      {
        d: rr(24, 21, 54, 58, 12),
        depth: "mid",
        kind: "glass",
      },
      {
        d: circle(51, 50, 16.5),
        depth: "front",
        kind: "tint",
        colors: ["#C982FF", "#8240F5", "#5B26D9"],
        halo: [51, 50, 22, "#D29CFF"],
      },
      {
        d: CARD_PLAY_TRIANGLE,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(245,220,255,0.14)", "rgba(245,220,255,0.01)"],
      },
      {
        d: "M-8 26C48 64 114 26 168 62V104H-8Z",
        kind: "flat",
        colors: ["rgba(245,220,255,0.15)", "rgba(245,220,255,0.01)"],
      },
    ],
  },

  phone: {
    // Sleek front-facing frosted capsule controller + integrated signal dot & touch ring
    bg: ["#32E0E8", "#10A8D4", "#0C78B8"],
    tvBg: ["#32E0E8", "#10A8D4", "#0C78B8"],
    ambient: "#A4FFF8",
    shadow: "#074B80",
    layers: [
      {
        d: rr(30, 15, 40, 70, 17),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(34.5, 19.5, 31, 61, 13),
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 25, 1.8),
        depth: "front",
        kind: "tint",
        colors: ["#C8FCFF", "#28AEFF"],
        halo: [50, 25, 6, "#7CEEFF"],
      },
      {
        d: ring(50, 41, 10.2, 6),
        depth: "front",
        kind: "tint",
        colors: ["#4AD8FF", "#1686F0"],
        evenodd: true,
      },
      {
        d: circle(50, 41, 3.1),
        depth: "front",
        kind: "tint",
        colors: ["#7CEBFF", "#1E92F5"],
      },
      {
        d: `${rr(42, 59, 16, 4.2, 2.1)}${rr(44.5, 67, 11, 3.8, 1.9)}`,
        depth: "front",
        kind: "tint",
        colors: ["#6EE4FF", "#2296F2"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(180,255,252,0.14)", "rgba(180,255,252,0.01)"],
      },
      {
        d: "M-8 66C42 36 114 70 168 32V104H-8Z",
        kind: "flat",
        colors: ["rgba(180,255,252,0.14)", "rgba(180,255,252,0.01)"],
      },
    ],
  },

  bolt: {
    // Sunset tangerine-gold + translucent frost halo disc + smooth-corner lightning + starlight
    bg: ["#FFC44D", "#FF7F3F", "#F24B4B"],
    tvBg: ["#FFC44D", "#FF7F3F", "#F24B4B"],
    ambient: "#FFF0A8",
    shadow: "#B52B1E",
    layers: [
      {
        d: circle(50, 50, 32),
        depth: "mid",
        kind: "frost",
      },
      {
        d: star4(73.5, 25.5, 7.5, 2.1),
        depth: "mid",
        kind: "frost",
        halo: [73.5, 25.5, 13, "#FFF3B8"],
      },
      {
        d: ROUNDED_BOLT,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 46),
        kind: "flat",
        colors: ["rgba(255,248,210,0.18)", "rgba(255,210,160,0.01)"],
      },
      {
        d: "M-8 74C42 40 116 66 168 22V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,245,200,0.14)", "rgba(255,210,160,0.01)"],
      },
    ],
  },

  picture: {
    // Frameless twilight frosted art glass card + luminous sun + pastel alpine waves
    bg: ["#FFA87A", "#F26688", "#9D5BF2"],
    tvBg: ["#FFA87A", "#F26688", "#9D5BF2"],
    ambient: "#FFE3AE",
    shadow: "#6D288C",
    layers: [
      {
        d: rr(16, 20, 68, 60, 14),
        depth: "mid",
        kind: "frost",
      },
      {
        d: circle(63, 35.5, 8.2),
        depth: "mid",
        kind: "glass",
        halo: [63, 35.5, 18, "#FFE699"],
        clipTo: rr(16, 20, 68, 60, 14),
      },
      {
        d: "M16 58C28 45 40 43 52 53C63 62 72 48 84 54V66A14 14 0 0 1 70 80H30A14 14 0 0 1 16 66Z",
        depth: "mid",
        kind: "tint",
        colors: ["rgba(182,130,255,0.68)", "rgba(116,78,242,0.72)"],
        clipTo: rr(16, 20, 68, 60, 14),
      },
      {
        d: "M16 63C29 49 41 48 52 58C63 67 72 53 84 59V66A14 14 0 0 1 70 80H30A14 14 0 0 1 16 66Z",
        depth: "front",
        kind: "glass",
        opacity: 0.94,
        clipTo: rr(16, 20, 68, 60, 14),
      },
    ],
    tvBackdrop: [
      {
        d: "M12 68a78 28 0 0 1 136 0",
        kind: "flat",
        colors: ["rgba(255,240,200,0.22)", "rgba(255,190,150,0.05)"],
        stroke: 1.8,
      },
    ],
  },

  folder: {
    // TV: Fresh Mint-Emerald (Media Sources); Desktop: Clear Azure Blue (Finder)
    bg: ["#58C4FF", "#2284F8", "#145CD6"],
    tvBg: ["#3CE8B2", "#14B898", "#0D8A82"],
    ambient: "#9EFFF0",
    shadow: "#085C66",
    layers: [
      {
        d: "M17 31a8 8 0 0 1 8-8h14.5a7.5 7.5 0 0 1 5.8 2.8l3.2 4H75a8 8 0 0 1 8 8v28a8 8 0 0 1-8 8H25a8 8 0 0 1-8-8Z",
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(23, 33, 54, 15, 5),
        depth: "mid",
        kind: "tint",
        colors: ["#F4FFFD", "#D0FAF2"],
      },
      {
        d: rr(16, 40, 68, 37, 10),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(39, 55.5, 22, 4.5, 2.25),
        depth: "front",
        kind: "tint",
        colors: ["#4AE6CC", "#169EC2"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(44, 22, 34),
        kind: "flat",
        colors: ["rgba(215,255,250,0.16)", "rgba(215,255,250,0.01)"],
      },
      {
        d: "M-8 68C44 38 110 76 168 34V104H-8Z",
        kind: "flat",
        colors: ["rgba(215,255,250,0.16)", "rgba(215,255,250,0.01)"],
      },
    ],
  },

  bag: {
    // Faceted translucent glass prism + glowing cyan crystal core (ECHO Hub)
    bg: ["#38E8A2", "#12B87E", "#0B8A66"],
    ambient: "#9EFFE6",
    shadow: "#075943",
    layers: [
      {
        d: HUB_LEFT_FACE,
        depth: "mid",
        kind: "frost",
      },
      {
        d: HUB_RIGHT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["rgba(216,255,242,0.72)", "rgba(128,232,202,0.52)"],
      },
      {
        d: HUB_TOP_FACE,
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 50, 9.2),
        depth: "front",
        kind: "tint",
        colors: ["#F2FFFF", "#5CE6FF", "#0E8CE8"],
        halo: [50, 50, 20, "#5CE6FF"],
      },
    ],
  },

  globe: {
    // Translucent frost meridian sphere + sweeping pearl orbital ring + AI beacon
    bg: ["#2CE8D2", "#0EB6B8", "#0A859E"],
    ambient: "#78FFF2",
    shadow: "#065666",
    layers: [
      {
        d: "M13.85 64.62A39 13 -22 0 1 86.15 35.38",
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.48)", "rgba(180,255,255,0.22)"],
        stroke: 2.8,
      },
      {
        d: circle(50, 50, 24.5),
        depth: "mid",
        kind: "frost",
      },
      {
        d: ellipsePath(50, 50, 11.2, 24.2),
        depth: "mid",
        kind: "flat",
        colors: ["#1290B5", "#0B668A"],
        stroke: 2.0,
        opacity: 0.42,
      },
      {
        d: "M26 50H74",
        depth: "mid",
        kind: "flat",
        colors: ["#1290B5", "#0B668A"],
        stroke: 2.0,
        opacity: 0.38,
      },
      {
        d: "M13.85 64.62A39 13 -22 0 0 86.15 35.38",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#A8FCFF"],
        stroke: 3.4,
      },
      {
        d: circle(81.5, 34, 4.8),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#8CF8FF", "#16B4EA"],
        halo: [81.5, 34, 12, "#8CF8FF"],
      },
    ],
  },

  database: {
    // Luminous sapphire-slate glass + 3 tiered frosted/pearl data layers (non-white stop)
    bg: ["#4A74B8", "#2B4D8C", "#1B3366"],
    ambient: "#7CEBFF",
    shadow: "#102147",
    layers: [
      {
        d: rr(20, 61.5, 60, 15.5, 6),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(20, 42.25, 60, 15.5, 6),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(218,242,255,0.74)", "rgba(130,194,255,0.52)"],
      },
      {
        d: rr(20, 23, 60, 15.5, 6),
        depth: "front",
        kind: "glass",
      },
      {
        d: `${circle(30, 30.75, 2.4)}${circle(30, 50, 2.4)}${circle(30, 69.25, 2.4)}`,
        depth: "front",
        kind: "flat",
        colors: ["#8CFFD4", "#1AD680"],
      },
      {
        d: `${rr(38, 29.3, 30, 3, 1.5)}${rr(38, 48.5, 30, 3, 1.5)}${rr(38, 67.7, 30, 3, 1.5)}`,
        depth: "front",
        kind: "flat",
        colors: ["rgba(56,120,210,0.56)", "rgba(255,255,255,0.82)"],
      },
    ],
  },

  checklist: {
    bg: ["#36E8BA", "#14B59A", "#0C8582"],
    ambient: "#9EFFEE",
    shadow: "#075454",
    layers: [
      {
        d: rr(19, 17, 56, 61, 11),
        depth: "back",
        kind: "frost",
        transform: "rotate(-6 47 47)",
        opacity: 0.72,
      },
      {
        d: rr(21, 18.5, 58, 63, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: circle(36, 40, 8.5),
        depth: "front",
        kind: "tint",
        colors: ["#3CE3B8", "#0E9688"],
      },
      {
        d: "M32.2 40.2l2.6 2.6 5.2-5.4",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 2.6,
      },
      {
        d: `${rr(49, 37, 21, 5.8, 2.9)}${rr(28, 56, 42, 5.8, 2.9)}${rr(28, 67, 28, 5.8, 2.9)}`,
        depth: "front",
        kind: "tint",
        colors: ["#9CE0DA", "#62BAB3"],
      },
    ],
  },

  shield: {
    bg: ["#FFD966", "#FFA62B", "#F07814"],
    ambient: "#FFF2B8",
    shadow: "#AD4D08",
    layers: [
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5C34.2 77.5 22.5 64.6 22.5 47V26Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5Z",
        depth: "mid",
        kind: "frost",
        opacity: 0.45,
      },
      {
        d: "M37.5 49.8l8.8 8.8 17.2-17.6",
        depth: "front",
        kind: "flat",
        colors: ["#F58400", "#D96200"],
        stroke: 6.4,
      },
    ],
  },

  pulse: {
    bg: ["#3A4660", "#242D42", "#171E2E"],
    ambient: "#45F0A2",
    shadow: "#0E1420",
    layers: [
      {
        d: "M14 30H86M14 50H86M14 70H86M30 14V86M50 14V86M70 14V86",
        depth: "back",
        kind: "flat",
        colors: ["#9EFFE0", "#9EFFE0"],
        stroke: 1,
        opacity: 0.14,
      },
      {
        d: rr(16, 22, 68, 56, 12),
        depth: "mid",
        kind: "frost",
        opacity: 0.38,
      },
      {
        d: "M15 54H31l8.5-24L51 73l9-33 7 14H85",
        depth: "front",
        kind: "flat",
        colors: ["#C2FFE2", "#38EB96", "#16BD6E"],
        stroke: 5.4,
        halo: [50, 50, 32, "#38EB96"],
      },
    ],
  },

  downloads: {
    bg: ["#62CEFF", "#2488FA", "#125FE0"],
    ambient: "#A4ECFF",
    shadow: "#0A3991",
    layers: [
      { d: DOWNLOAD_TRAY, depth: "mid", kind: "frost" },
      { d: DOWNLOAD_ARROW, depth: "front", kind: "glass" },
    ],
  },

  trash: {
    layers: [
      {
        d: ellipsePath(50, 88.5, 22, 3.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(15,23,42,0.22)", "rgba(15,23,42,0.06)"],
      },
      {
        d: "M26.5 29h47L68.6 82.8a5.4 5.4 0 0 1-5.4 4.8H36.8a5.4 5.4 0 0 1-5.4-4.8Z",
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.94)",
          "rgba(228,238,252,0.82)",
          "rgba(196,214,238,0.88)",
        ],
      },
      {
        d: "M38 36.5L39.8 79.5M46 36.5L46.8 79.5M54 36.5L53.2 79.5M62 36.5L60.2 79.5",
        depth: "front",
        kind: "flat",
        colors: ["rgba(148,163,184,0.48)", "rgba(255,255,255,0.52)"],
        stroke: 1.8,
        opacity: 0.72,
      },
      { d: rr(23, 23, 54, 7, 3.5), depth: "front", kind: "glass" },
      {
        d: rr(42, 18, 16, 5.4, 2.7),
        depth: "front",
        kind: "tint",
        colors: ["#F8FAFC", "#CBD5E1"],
      },
    ],
  },

  "trash-full": {
    layers: [
      {
        d: rr(31, 18.5, 16, 18, 3.2),
        depth: "mid",
        kind: "glass",
        transform: "rotate(-14 39 27.5)",
      },
      {
        d: rr(45, 15.5, 17, 19, 3.2),
        depth: "mid",
        kind: "glass",
        transform: "rotate(9 53.5 25)",
      },
      {
        d: rr(54, 20.5, 14, 16, 3.2),
        depth: "mid",
        kind: "tint",
        colors: ["#EBF5FF", "#C4DCF8"],
        transform: "rotate(20 61 28.5)",
      },
      {
        d: ellipsePath(50, 88.5, 22, 3.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(15,23,42,0.22)", "rgba(15,23,42,0.06)"],
      },
      {
        d: "M26.5 31.5h47L68.6 82.8a5.4 5.4 0 0 1-5.4 4.8H36.8a5.4 5.4 0 0 1-5.4-4.8Z",
        depth: "front",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.94)",
          "rgba(228,238,252,0.82)",
          "rgba(196,214,238,0.88)",
        ],
      },
      {
        d: "M38 39L39.8 79.5M46 39L46.8 79.5M54 39L53.2 79.5M62 39L60.2 79.5",
        depth: "front",
        kind: "flat",
        colors: ["rgba(148,163,184,0.48)", "rgba(255,255,255,0.52)"],
        stroke: 1.8,
        opacity: 0.72,
      },
      { d: rr(23.5, 28.5, 53, 5.6, 2.8), depth: "front", kind: "glass" },
    ],
    group: { from: 0, to: 3, className: "mac-trash-contents" },
  },

  book: {
    bg: ["#3AE6C8", "#12AE9E", "#0C7F85"],
    tvBg: ["#3AE6C8", "#12AE9E", "#0C7F85"],
    ambient: "#A4FFF2",
    shadow: "#074F54",
    layers: [
      {
        d: "M17.5 34c10.5-2.2 22-.8 31 4.6v39c-9-5-20.5-6.2-31-4.2Z",
        depth: "mid",
        kind: "frost",
      },
      {
        d: "M82.5 34c-10.5-2.2-22-.8-31 4.6v39c9-5 20.5-6.2 31-4.2Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M50 39.5V76",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(12,127,133,0.34)", "rgba(12,127,133,0.16)"],
        stroke: 2.2,
      },
      {
        d: star4(50, 24.5, 9.5, 2.4),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#A4FFF2"],
        halo: [50, 24.5, 16, "#9EFFF0"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 48c16-14 32-18 46-18M146 48c-16-14-32-18-46-18",
        kind: "flat",
        colors: ["rgba(200,255,248,0.20)", "rgba(200,255,248,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  speaker: {
    // Fresh Rose-Magenta Audio (Apple Music / HarmonyOS Audio vibrancy)
    bg: ["#FF6B9D", "#E83878", "#B82268"],
    tvBg: ["#FF6B9D", "#E83878", "#B82268"],
    ambient: "#FFC8DC",
    shadow: "#7A1244",
    layers: [
      {
        d: "M69.5 29.5a27.5 27.5 0 0 1 0 41",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFD0E2"],
        stroke: 5,
        opacity: 0.65,
      },
      {
        d: "M60.5 38a16 16 0 0 1 0 24",
        depth: "mid",
        kind: "flat",
        colors: ["#FFFFFF", "#FFE2ED"],
        stroke: 5,
      },
      {
        d: "M21 39.5h11.5L51 24v52L32.5 60.5H21a4.5 4.5 0 0 1-4.5-4.5V44a4.5 4.5 0 0 1 4.5-4.5Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M24 26a36 36 0 0 0 0 44M136 26a36 36 0 0 1 0 44",
        kind: "flat",
        colors: ["rgba(255,225,238,0.22)", "rgba(255,225,238,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  puzzle: {
    bg: ["#8F70FF", "#5F3CF0", "#4222C8"],
    tvBg: ["#FF7B6B", "#E6406E", "#A31E4D"],
    ambient: "#7EEBFF",
    shadow: "#2A128A",
    layers: [
      {
        d: `${rr(15, 25, 34, 50, 9)}${circle(49, 50, 8.5)}`,
        depth: "mid",
        kind: "frost",
        evenodd: true,
      },
      {
        d: "M55 34a9 9 0 0 1 9-9h15a9 9 0 0 1 9 9v32a9 9 0 0 1-9 9H64a9 9 0 0 1-9-9v-7.5a8 8 0 1 1 0-15Z",
        depth: "front",
        kind: "tint",
        colors: ["#D4FCFF", "#52DCFF", "#188DF5"],
        halo: [66, 50, 22, "#5EE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 48h20M126 48h20",
        kind: "flat",
        colors: ["rgba(255,255,255,0.18)", "rgba(255,255,255,0.05)"],
        stroke: 1.8,
      },
    ],
  },

  chat: {
    bg: ["#7C88FF", "#5058F5", "#383AD4"],
    ambient: "#85EEFF",
    shadow: "#222496",
    layers: [
      {
        d: "M33 19h34a13 13 0 0 1 13 13v22a13 13 0 0 1-13 13H45L29.5 78.5V67A13 13 0 0 1 20 54V32a13 13 0 0 1 13-13Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: star4(50, 43, 13.5, 3.4),
        depth: "front",
        kind: "tint",
        colors: ["#64DFFF", "#5458F5", "#8B4AF5"],
      },
    ],
  },

  drive: {
    bg: ["#5478A8", "#355380", "#22395E"],
    ambient: "#52F2A8",
    shadow: "#14243D",
    layers: [
      {
        d: rr(18, 20, 64, 60, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: `${rr(24, 28, 52, 12, 3.5)}${rr(24, 44, 52, 12, 3.5)}${rr(24, 60, 52, 12, 3.5)}`,
        depth: "front",
        kind: "tint",
        colors: ["#526C92", "#324668"],
      },
      {
        d: `${rr(29, 32.8, 26, 2.4, 1.2)}${rr(29, 48.8, 26, 2.4, 1.2)}${rr(29, 64.8, 26, 2.4, 1.2)}`,
        depth: "front",
        kind: "flat",
        colors: ["#D0DEF0", "#9AB0CC"],
      },
      {
        d: `${circle(68.5, 34, 2.3)}${circle(68.5, 50, 2.3)}${circle(68.5, 66, 2.3)}`,
        depth: "front",
        kind: "flat",
        colors: ["#8CFFC4", "#1EE07E"],
        halo: [68.5, 50, 12, "#42ED98"],
      },
    ],
  },

  link: {
    bg: ["#3AD4F5", "#188CF2", "#125EC8"],
    ambient: "#85F5FF",
    shadow: "#0B3A85",
    layers: [
      {
        d: rr(14, 24, 52, 35, 7),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(18, 28, 44, 27, 4),
        depth: "mid",
        kind: "tint",
        colors: ["#9AF8EC", "#1EA6A2"],
      },
      {
        d: rr(59, 35, 25, 42, 7),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(63, 39.5, 17, 33, 4),
        depth: "front",
        kind: "tint",
        colors: ["#A8FAFF", "#28A6F5"],
      },
    ],
  },

  terminal: {
    bg: ["#3E485C", "#272F3F", "#191F2C"],
    ambient: "#52F0A2",
    shadow: "#0E121B",
    layers: [
      {
        d: rr(14, 18, 72, 64, 12),
        depth: "mid",
        kind: "frost",
        opacity: 0.34,
      },
      {
        d: "M24 36.5L39.5 49.5L24 62.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#D4FFF0"],
        stroke: 6.2,
      },
      {
        d: rr(45, 57, 22, 6, 3),
        depth: "front",
        kind: "flat",
        colors: ["#94FFE0", "#2CE092"],
        halo: [56, 60, 14, "#42EFA0"],
      },
    ],
  },

  kanban: {
    bg: ["#FFFFFF", "#F5F8FC", "#E6EEF8"],
    lightCanvas: true,
    ambient: "#94D4FF",
    shadow: "#64748B",
    layers: [
      {
        d: rr(18.5, 21, 18, 56, 6),
        depth: "front",
        kind: "tint",
        colors: ["#5CA8FF", "#1B6CF0"],
      },
      {
        d: rr(41, 21, 18, 39, 6),
        depth: "mid",
        kind: "tint",
        colors: ["#FFBF4D", "#F28500"],
      },
      {
        d: rr(63.5, 21, 18, 48, 6),
        depth: "front",
        kind: "tint",
        colors: ["#64DF88", "#1DB252"],
      },
    ],
  },

  chart: {
    bg: ["#2B6296", "#1A4370", "#112D52"],
    ambient: "#45EB9E",
    shadow: "#0A1D38",
    layers: [
      {
        d: "M16 74L34 57l14 6 18-23 18-11v53H16Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(68,238,160,0.44)", "rgba(68,238,160,0)"],
      },
      {
        d: "M16 74L34 57l14 6 18-23 18-11",
        depth: "front",
        kind: "flat",
        colors: ["#BEFFD9", "#38E696"],
        stroke: 5.2,
      },
    ],
  },

  pen: {
    bg: ["#FF85B3", "#F5477C", "#D6245B"],
    ambient: "#FFD4E4",
    shadow: "#96123B",
    layers: [
      {
        d: "M50 15l21.5 35L60 73H40L28.5 50Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M50 16v32",
        depth: "front",
        kind: "flat",
        colors: ["#F5477C", "#D6245B"],
        stroke: 3,
      },
      {
        d: circle(50, 51.5, 4.5),
        depth: "front",
        kind: "flat",
        colors: ["#F5477C", "#D6245B"],
      },
      { d: rr(37, 76.5, 26, 7.5, 3.75), depth: "mid", kind: "frost" },
    ],
  },

  quill: {
    bg: ["#FFD56B", "#FFA82E", "#ED7B10"],
    ambient: "#FFF2BE",
    shadow: "#B05206",
    layers: [
      {
        d: "M78 18C54 20 32 38 24 66l-4 15.5 14-5.5c26-8 43-30 44-58Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M31 70L63 36",
        depth: "front",
        kind: "flat",
        colors: ["#F59216", "#D96F06"],
        stroke: 3,
      },
    ],
  },

  helix: {
    bg: ["#B892FF", "#8454F5", "#5C2ED8"],
    ambient: "#D8E8FF",
    shadow: "#3A199E",
    layers: [
      {
        d: "M39 30h22M36 50h28M39 70h22",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 3.2,
        opacity: 0.58,
      },
      {
        d: "M33 20c0 17 34 17 34 30s-34 13-34 30",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E8F0FC"],
        stroke: 6.2,
      },
      {
        d: "M67 20c0 17-34 17-34 30s34 13 34 30",
        depth: "mid",
        kind: "flat",
        colors: ["#BDF4FF", "#54CEFF"],
        stroke: 6.2,
      },
    ],
  },

  people: {
    bg: ["#6CC6FF", "#2E88F8", "#1860D8"],
    ambient: "#A8F0FF",
    shadow: "#0E3F99",
    layers: [
      { d: circle(63, 36, 10), depth: "mid", kind: "frost" },
      {
        d: "M48 74c0-11.5 7-18 16-18s16 6.5 16 18Z",
        depth: "mid",
        kind: "frost",
      },
      { d: circle(40, 38, 12.5), depth: "front", kind: "glass" },
      {
        d: "M19 78c0-13.5 9-20.5 21-20.5S61 64.5 61 78Z",
        depth: "front",
        kind: "glass",
      },
    ],
  },

  mail: {
    bg: ["#52C2FF", "#207CF5", "#1252C8"],
    ambient: "#9EEEFF",
    shadow: "#0B358C",
    layers: [
      {
        d: rr(16, 27, 68, 46, 10),
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M21 31.5C21 29.2 23.2 28 26 28H74C76.8 28 79 29.2 79 31.5L50 51.5Z",
        depth: "front",
        kind: "frost",
        colors: ["rgba(235,248,255,0.88)", "rgba(182,226,255,0.62)"],
      },
      {
        d: "M21.5 34.5L50 54.5L78.5 34.5",
        depth: "front",
        kind: "flat",
        colors: ["#207CF5", "#0E4CC2"],
        stroke: 3.8,
      },
    ],
  },
};

function gradientStops(stops: Stops) {
  return stops.map((color, i) => (
    <stop
      key={i}
      offset={`${(i / (stops.length - 1)) * 100}%`}
      stopColor={color}
    />
  ));
}

export interface EchoAppIconProps {
  icon: EchoGlassIconId;
  tone?: EchoGlassTone;
  variant?: "square" | "tv";
  className?: string;
}

export const EchoAppIcon = memo(function EchoAppIcon({
  icon,
  tone,
  variant = "square",
  className,
}: EchoAppIconProps) {
  const uid = useId().replace(/:/g, "");
  const spec = ICONS[icon];
  const isTV = variant === "tv";
  const isLightCanvas = Boolean(spec.lightCanvas);
  const vbW = isTV ? 160 : 100;
  const vbH = isTV ? 96 : 100;
  const tonePalette = tone ? ECHO_GLASS_TONE_PALETTES[tone] : undefined;
  const bgStops =
    tonePalette && spec.bg
      ? tonePalette.stops
      : (isTV && spec.tvBg) || spec.bg;
  const shadowColor =
    tonePalette && spec.bg
      ? tonePalette.shadow
      : (spec.shadow ?? bgStops?.at(-1) ?? "#334B70");

  const rimLight = `${uid}-rl`;
  const domeSheen = `${uid}-dome`;
  const bottomBounce = `${uid}-bounce`;

  const renderShape = (
    layer: ShapeLayer,
    i: number,
    keyPrefix = "l",
  ): ReactNode => {
    const id = `${uid}-${keyPrefix}${i}`;
    const body = `${id}-g`;
    const clip = `${id}-c`;
    const extClip = `${id}-xc`;
    const haloId = `${id}-h`;
    const stops =
      layer.colors ??
      (layer.kind === "frost"
        ? isLightCanvas
          ? LIGHT_CANVAS_FROST
          : FROST_GLASS
        : PEARL_GLASS);
    const isGlassy = layer.kind !== "flat";
    const isFrost = layer.kind === "frost";
    const isStroke = layer.stroke !== undefined;
    const paint = (fill: string) =>
      isStroke
        ? {
            fill: "none",
            stroke: fill,
            strokeWidth: layer.stroke,
            strokeLinecap: "round" as const,
            strokeLinejoin: "round" as const,
          }
        : { fill };

    const nearShadowOpacity = isFrost
      ? isLightCanvas
        ? 0.025
        : 0.04
      : isLightCanvas
        ? 0.065
        : 0.105;
    const farShadowOpacity = isFrost ? 0 : isLightCanvas ? 0.028 : 0.05;

    const geometry = (
      <>
        {isGlassy && !isStroke && (
          <>
            {farShadowOpacity > 0 && (
              <use
                href={`#${id}`}
                {...paint(shadowColor)}
                opacity={farShadowOpacity}
                transform="translate(0 2.6)"
              />
            )}
            <use
              href={`#${id}`}
              {...paint(shadowColor)}
              opacity={nearShadowOpacity}
              transform="translate(0 1.2)"
            />
          </>
        )}
        <use href={`#${id}`} {...paint(`url(#${body})`)} />
        {isGlassy && !isStroke && (
          <g clipPath={`url(#${clip})`}>
            <use href={`#${id}`} fill={`url(#${domeSheen})`} />
            {spec.ambient && layer.kind === "glass" && (
              <use href={`#${id}`} fill={`url(#${bottomBounce})`} />
            )}
            <use
              href={`#${id}`}
              fill="none"
              stroke={`url(#${rimLight})`}
              strokeWidth={isFrost ? 1.8 : 1.5}
              opacity={layer.kind === "tint" ? 0.78 : 1}
            />
          </g>
        )}
      </>
    );

    const isBackdropStroke = keyPrefix === "b";

    return (
      <g key={id} opacity={layer.opacity} transform={layer.transform}>
        <defs>
          <path
            id={id}
            d={layer.d}
            fillRule={layer.evenodd ? "evenodd" : undefined}
            clipRule={layer.evenodd ? "evenodd" : undefined}
          />
          {isStroke ? (
            <linearGradient
              id={body}
              gradientUnits="userSpaceOnUse"
              x1={isBackdropStroke ? "12" : "0"}
              y1={isBackdropStroke ? "8" : "14"}
              x2={isBackdropStroke ? "148" : "0"}
              y2={isBackdropStroke ? "88" : "86"}
            >
              {gradientStops(stops)}
            </linearGradient>
          ) : (
            <linearGradient
              id={body}
              gradientUnits="objectBoundingBox"
              x1="0.1"
              y1="0"
              x2="0.9"
              y2="1"
            >
              {gradientStops(stops)}
            </linearGradient>
          )}
          {isGlassy && !isStroke && (
            <clipPath id={clip}>
              <use href={`#${id}`} />
            </clipPath>
          )}
          {layer.clipTo && (
            <clipPath id={extClip}>
              <path d={layer.clipTo} />
            </clipPath>
          )}
          {layer.halo && (
            <radialGradient id={haloId} cx="0.5" cy="0.5" r="0.5">
              <stop offset="0%" stopColor={layer.halo[3]} stopOpacity="0.46" />
              <stop offset="55%" stopColor={layer.halo[3]} stopOpacity="0.14" />
              <stop offset="100%" stopColor={layer.halo[3]} stopOpacity="0" />
            </radialGradient>
          )}
        </defs>
        {layer.halo && (
          <circle
            cx={layer.halo[0]}
            cy={layer.halo[1]}
            r={layer.halo[2]}
            fill={`url(#${haloId})`}
          />
        )}
        {layer.clipTo ? (
          <g clipPath={`url(#${extClip})`}>{geometry}</g>
        ) : (
          geometry
        )}
      </g>
    );
  };

  let bodyNodes: ReactNode;
  if (isTV) {
    const center = "translate(37 5) scale(0.86)";
    const backdropNodes = (spec.tvBackdrop ?? []).map((l, i) =>
      renderShape(l, i, "b"),
    );
    const backNodes = spec.layers
      .map((l, i) =>
        (l.depth ?? "front") === "back" ? renderShape(l, i) : null,
      )
      .filter(Boolean);
    const midNodes = spec.layers
      .map((l, i) =>
        (l.depth ?? "front") === "mid" ? renderShape(l, i) : null,
      )
      .filter(Boolean);
    const frontNodes = spec.layers
      .map((l, i) =>
        (l.depth ?? "front") === "front" ? renderShape(l, i) : null,
      )
      .filter(Boolean);

    bodyNodes = (
      <>
        <g className="tv-layer-back">
          {backdropNodes}
          <g transform={center}>{backNodes}</g>
        </g>
        <g className="tv-layer-mid">
          <g transform={center}>{midNodes}</g>
        </g>
        <g className="tv-layer-front">
          <g transform={center}>{frontNodes}</g>
        </g>
      </>
    );
  } else {
    const rendered = spec.layers.map((l, i) => renderShape(l, i));
    const grouped = spec.group
      ? [
          ...rendered.slice(0, spec.group.from),
          <g key="group" className={spec.group.className}>
            {rendered.slice(spec.group.from, spec.group.to)}
          </g>,
          ...rendered.slice(spec.group.to),
        ]
      : rendered;

    bodyNodes = bgStops ? (
      grouped
    ) : (
      <g transform="translate(50 54) scale(1.16) translate(-50 -54)">
        {grouped}
      </g>
    );
  }

  return (
    <svg
      viewBox={`0 0 ${vbW} ${vbH}`}
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      data-plate={bgStops ? "squircle" : "object"}
      data-art="liquid-glass"
      data-light-canvas={isLightCanvas ? "true" : undefined}
      preserveAspectRatio="xMidYMid slice"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id={rimLight}
          gradientUnits="objectBoundingBox"
          x1="0.06"
          y1="0.04"
          x2="0.94"
          y2="0.96"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.86" />
          <stop offset="42%" stopColor="#FFFFFF" stopOpacity="0.18" />
          <stop offset="72%" stopColor="#FFFFFF" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.48" />
        </linearGradient>
        <linearGradient
          id={domeSheen}
          gradientUnits="objectBoundingBox"
          x1="0"
          y1="0"
          x2="0.85"
          y2="0.85"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        {spec.ambient && (
          <linearGradient
            id={bottomBounce}
            gradientUnits="objectBoundingBox"
            x1="0.2"
            y1="0"
            x2="0.8"
            y2="1"
          >
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="68%" stopColor={spec.ambient} stopOpacity="0" />
            <stop offset="100%" stopColor={spec.ambient} stopOpacity="0.22" />
          </linearGradient>
        )}
        {bgStops && (
          <>
            <linearGradient
              id={`${uid}-bg`}
              x1="0.1"
              y1="0"
              x2="0.9"
              y2="1"
            >
              {gradientStops(bgStops)}
            </linearGradient>
            <radialGradient
              id={`${uid}-sheen`}
              cx={isTV ? "0.28" : "0.24"}
              cy="0.06"
              r={isTV ? "0.85" : "0.82"}
            >
              <stop
                offset="0%"
                stopColor="#FFFFFF"
                stopOpacity={isLightCanvas ? "0.55" : "0.24"}
              />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </radialGradient>
          </>
        )}
        {spec.ambient && (
          <radialGradient id={`${uid}-amb`} cx="0.76" cy="0.86" r="0.62">
            <stop
              offset="0%"
              stopColor={spec.ambient}
              stopOpacity={isLightCanvas ? "0.16" : "0.30"}
            />
            <stop offset="100%" stopColor={spec.ambient} stopOpacity="0" />
          </radialGradient>
        )}
      </defs>

      {bgStops && (
        <>
          <rect
            x="-6"
            y="-6"
            width={vbW + 12}
            height={vbH + 12}
            fill={`url(#${uid}-bg)`}
          />
          <rect
            x="-6"
            y="-6"
            width={vbW + 12}
            height={vbH + 12}
            fill={`url(#${uid}-sheen)`}
          />
          {spec.ambient && (
            <rect
              x="-6"
              y="-6"
              width={vbW + 12}
              height={vbH + 12}
              fill={`url(#${uid}-amb)`}
            />
          )}
        </>
      )}

      {bodyNodes}
    </svg>
  );
});
