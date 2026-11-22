import { memo, useId, type ReactNode } from "react";
import type { EchoGlassIconId } from "./echo-glass-icons";

/**
 * Echo OS Original Liquid Glass Icon Suite (4K Pure-Vector Edition).
 *
 * Design guarantees:
 * 1. 100% original Echo OS iconography — zero Apple first-party icon clones
 *    (no Safari compass, no Photos rainbow pinwheel, no App Store crossed "A",
 *    no Shortcuts stacked diamonds, no 3-spoke Settings wheel, no Dynamic Island).
 * 2. 100% pure hardware vector geometry (`<path>`, `<linearGradient>`,
 *    `<radialGradient>`, `<clipPath>`) with ZERO SVG `<filter>` /
 *    `<feGaussianBlur>` tags, ensuring infinite native 4K / 8K rasterization
 *    sharpness at every DPI and Dock magnification factor without bitmap blur.
 * 3. Supports `variant="square"` (`100x100`) for desktop surfaces and
 *    `variant="tv"` (`160x96`, 5:3) with three independent parallax planes
 *    (`.tv-layer-back`, `.tv-layer-mid`, `.tv-layer-front`).
 */

type Stops = readonly [string, string] | readonly [string, string, string];
type Depth = "back" | "mid" | "front";

interface ShapeLayer {
  d: string;
  depth?: Depth;
  /** glass = pearl white glass; tint = colored glass with top specular rim; flat = pure vector fill/stroke. */
  kind: "glass" | "tint" | "flat";
  colors?: Stops;
  stroke?: number;
  opacity?: number;
  transform?: string;
  /** Optional SVG path clipping this layer cleanly inside a screen or card interior. */
  clipTo?: string;
  /** Pure-vector radial halo behind glowing elements: [cx, cy, r, hexColor]. */
  halo?: readonly [number, number, number, string];
  evenodd?: boolean;
}

interface IconSpec {
  bg?: Stops;
  tvBg?: Stops;
  ambient?: string;
  /** Optional contact shadow color; defaults to the darkest stop of bg/tvBg. */
  shadow?: string;
  layers: ShapeLayer[];
  /** Wide 160x96 ambient vectors rendered behind the centered icon on TV tiles. */
  tvBackdrop?: ShapeLayer[];
  group?: { from: number; to: number; className: string };
}

const PEARL_GLASS: Stops = ["#FFFFFF", "#F5F8FC", "#DEE6F2"];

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
  const f = (n: number) => n.toFixed(2);
  return `M${f(x1 + nx)} ${f(y1 + ny)}L${f(x2 + nx)} ${f(y2 + ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x2 - nx)} ${f(y2 - ny)}L${f(x1 - nx)} ${f(y1 - ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x1 + nx)} ${f(y1 + ny)}Z`;
}

/** Regular rounded polygon (e.g. hexagon bore / prism). */
function regularPolygon(
  cx: number,
  cy: number,
  r: number,
  sides: number,
  rotRad = -Math.PI / 2,
): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i += 1) {
    const a = rotRad + (i * Math.PI * 2) / sides;
    pts.push(
      `${(cx + Math.cos(a) * r).toFixed(2)} ${(cy + Math.sin(a) * r).toFixed(2)}`,
    );
  }
  return `M${pts.join("L")}Z`;
}

/** Original Echo hexagonal-bore 8-tooth precision gear (distinct from 3-spoke wheels). */
function echoHexGearPath(cx: number, cy: number): string {
  const teeth = 8;
  const rOuter = 35;
  const rRoot = 27.5;
  const step = (Math.PI * 2) / teeth;
  const pts: string[] = [];
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step - Math.PI / 2;
    const seq: Array<[number, number]> = [
      [a - step * 0.3, rRoot],
      [a - step * 0.17, rOuter],
      [a + step * 0.17, rOuter],
      [a + step * 0.3, rRoot],
    ];
    for (const [ang, r] of seq) {
      pts.push(
        `${(cx + Math.cos(ang) * r).toFixed(2)} ${(cy + Math.sin(ang) * r).toFixed(2)}`,
      );
    }
  }
  return `M${pts.join("L")}Z${regularPolygon(cx, cy, 13.5, 6, 0)}`;
}

/** Four-point Echo starlight emblem. */
function star4(cx: number, cy: number, rOuter: number, rInner: number): string {
  const f = (n: number) => n.toFixed(2);
  return [
    `M${f(cx)} ${f(cy - rOuter)}`,
    `Q${f(cx + rInner)} ${f(cy - rInner)} ${f(cx + rOuter)} ${f(cy)}`,
    `Q${f(cx + rInner)} ${f(cy + rInner)} ${f(cx)} ${f(cy + rOuter)}`,
    `Q${f(cx - rInner)} ${f(cy + rInner)} ${f(cx - rOuter)} ${f(cy)}`,
    `Q${f(cx - rInner)} ${f(cy - rInner)} ${f(cx)} ${f(cy - rOuter)}Z`,
  ].join("");
}

const ECHO_C_SHELL =
  "M67.5 22.5a6.5 6.5 0 0 1 0 13H45.5a14.5 14.5 0 0 0 0 29h22a6.5 6.5 0 0 1 0 13H45.5a27.5 27.5 0 0 1 0-55Z";

const DOWNLOAD_ARROW =
  "M45.5 20a4.5 4.5 0 0 1 9 0v26.2l8.3-8.3a4.5 4.5 0 0 1 6.4 6.4l-16 16a4.5 4.5 0 0 1-6.4 0l-16-16a4.5 4.5 0 0 1 6.4-6.4l8.3 8.3Z";

const DOWNLOAD_TRAY = rr(24, 68, 52, 8.5, 4.25);

const SEARCH_LOUPE_RING = ring(44, 44, 24.5, 15.2);
const SEARCH_HANDLE = capsule(58.5, 58.5, 75.5, 75.5, 5);

const HEX_GEAR = echoHexGearPath(50, 50);

/** Isometric cube faces around (50, 50) with radius R for ECHO Hub. */
const HUB_TOP_FACE = "M50 18L77.7 34L50 50L22.3 34Z";
const HUB_LEFT_FACE = "M22.3 34L50 50V82L22.3 66Z";
const HUB_RIGHT_FACE = "M77.7 34L50 50V82L77.7 66Z";

const ICONS: Record<EchoGlassIconId, IconSpec> = {
  "echo-brand": {
    bg: ["#4862FF", "#2838D6", "#131B82"],
    tvBg: ["#2D44A8", "#182466", "#0B1033"],
    ambient: "#38D6FF",
    layers: [
      { d: ECHO_C_SHELL, depth: "mid", kind: "glass" },
      {
        d: circle(66.5, 50, 9.2),
        depth: "front",
        kind: "tint",
        colors: ["#EEFFFF", "#5CE1FF", "#0E8CE8"],
        halo: [66.5, 50, 22, "#4CE2FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M34 16a46 46 0 0 0 0 64M126 16a46 46 0 0 1 0 64",
        kind: "flat",
        colors: ["rgba(110,224,255,0.22)", "rgba(56,214,255,0.06)"],
        stroke: 1.6,
      },
    ],
  },

  folder: {
    bg: ["#5AC4FF", "#1F7EF2", "#0D52C4"],
    tvBg: ["#2BC2D4", "#0F85A3", "#07435C"],
    ambient: "#85F2FF",
    layers: [
      {
        d: "M16 30a7 7 0 0 1 7-7h16.5a7 7 0 0 1 5.4 2.6l3.4 4.2H77a7 7 0 0 1 7 7V68a7 7 0 0 1-7 7H23a7 7 0 0 1-7-7Z",
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.68)", "rgba(210,248,255,0.42)"],
      },
      {
        d: rr(21.5, 31.5, 57, 15, 4),
        depth: "mid",
        kind: "tint",
        colors: ["#E5FCFF", "#B4EFF8"],
      },
      {
        d: rr(15.5, 37.5, 69, 40.5, 8.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(37, 54.5, 26, 4.2, 2.1),
        depth: "front",
        kind: "flat",
        colors: ["#45D4E8", "#0F8DA8"],
      },
    ],
    tvBackdrop: [
      {
        d: "M12 22h22M126 22h22M12 74h26M122 74h26",
        kind: "flat",
        colors: ["rgba(180,250,255,0.2)", "rgba(180,250,255,0.06)"],
        stroke: 2,
      },
    ],
  },

  grid: {
    // Original Echo 2x2 Bento Glass Grid (3 pearl tiles + 1 tilted cyan active tile)
    bg: ["#3D6AE0", "#21409E", "#102059"],
    tvBg: ["#6B5BFF", "#3D2BBF", "#1D136E"],
    ambient: "#7AE8FF",
    layers: [
      { d: rr(20, 20, 26, 26, 7.5), depth: "mid", kind: "glass" },
      { d: rr(20, 54, 26, 26, 7.5), depth: "front", kind: "glass" },
      {
        d: rr(54, 54, 26, 26, 7.5),
        depth: "mid",
        kind: "glass",
        opacity: 0.9,
      },
      {
        d: rr(54, 20, 26, 26, 7.5),
        depth: "front",
        kind: "tint",
        colors: ["#C8FCFF", "#4AD8FF", "#1492F0"],
        transform: "rotate(12 67 33)",
        halo: [67, 33, 22, "#4CE2FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 28H146M14 68H146M30 10V86M130 10V86",
        kind: "flat",
        colors: ["rgba(255,255,255,0.16)", "rgba(255,255,255,0.04)"],
        stroke: 1.2,
      },
    ],
  },

  bag: {
    // Original Echo Hub: Isometric 3D faceted glass prism + glowing cyan core
    bg: ["#3CC2FF", "#1E68EB", "#122B8A"],
    ambient: "#68E8FF",
    layers: [
      {
        d: HUB_LEFT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["#DCEBFF", "#A6C8FA"],
      },
      {
        d: HUB_RIGHT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["#B4D4FF", "#7AA8F5"],
      },
      {
        d: HUB_TOP_FACE,
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 50, 9.5),
        depth: "front",
        kind: "tint",
        colors: ["#F2FFFF", "#5CE6FF", "#0E8CE8"],
        halo: [50, 50, 22, "#5CE6FF"],
      },
    ],
  },

  globe: {
    // Original Echo AI Browser: Deep ocean aurora + meridian glass globe + tilted orbital light ring
    bg: ["#1AD2E6", "#186AE8", "#0E297E"],
    ambient: "#4AF2EA",
    layers: [
      {
        d: circle(50, 50, 25.5),
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.92)",
          "rgba(210,242,255,0.72)",
          "rgba(148,212,255,0.82)",
        ],
      },
      // Globe meridian & latitude glass curves
      {
        d: ellipsePath(50, 50, 12, 25),
        depth: "mid",
        kind: "flat",
        colors: ["#1B72EB", "#0E4CB5"],
        stroke: 2.3,
        opacity: 0.48,
      },
      {
        d: "M25.5 50H74.5",
        depth: "mid",
        kind: "flat",
        colors: ["#1B72EB", "#0E4CB5"],
        stroke: 2.3,
        opacity: 0.42,
      },
      // Sweeping tilted orbital ring around the globe
      {
        d: "M16 57.5A37 13.5 -24 1 0 84 42.5A37 13.5 -24 1 0 16 57.5Z",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#7CEEFF"],
        stroke: 4.2,
      },
      // Starlight AI node on orbit
      {
        d: circle(75, 36.5, 5.2),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#7EF4FF", "#1BB8F5"],
        halo: [75, 36.5, 13, "#7EF4FF"],
      },
    ],
  },

  flower: {
    // Original Echo Photos: Two fanned Liquid Glass gallery frames with golden sun & alpine peaks
    bg: ["#FFB457", "#F0587E", "#6538D9"],
    ambient: "#FFD27D",
    layers: [
      // Back tilted frosted glass photo frame
      {
        d: rr(21, 21, 56, 56, 9.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.58)", "rgba(240,232,255,0.3)"],
        transform: "rotate(-10 49 49)",
      },
      // Front crisp pearl-framed gallery card
      {
        d: rr(22, 22, 58, 58, 10),
        depth: "front",
        kind: "glass",
        transform: "rotate(3 51 51)",
      },
      // Inner scenic canvas
      {
        d: rr(26.5, 26.5, 49, 49, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#FFE29E", "#FF9472", "#5D54E0"],
        transform: "rotate(3 51 51)",
      },
      {
        d: circle(61, 38, 6.2),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFE0", "#FFD44D"],
        clipTo: rr(26.5, 26.5, 49, 49, 6.8),
        transform: "rotate(3 51 51)",
      },
      {
        d: "M26.5 64L42 48.5l13 12 9-8.5 11.5 11.5v5.2a6.8 6.8 0 0 1-6.8 6.8H33.3a6.8 6.8 0 0 1-6.8-6.8Z",
        depth: "front",
        kind: "tint",
        colors: ["#38BDF8", "#1D4ED8"],
        clipTo: rr(26.5, 26.5, 49, 49, 6.8),
        transform: "rotate(3 51 51)",
      },
    ],
  },

  phone: {
    // Original Echo Screen Cast: Recessed backdrop screen + borderless handheld glass slab (no Dynamic Island)
    bg: ["#3AD4F2", "#1F6EEB", "#13328F"],
    ambient: "#72F2FF",
    layers: [
      {
        d: rr(18, 22, 48, 36, 7),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.42)", "rgba(186,230,255,0.18)"],
      },
      {
        d: rr(42, 20, 38, 62, 9),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(46, 25, 30, 50, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CE6FF", "#267BF5", "#1C3FAA"],
      },
      {
        d: "M53 56a12 12 0 0 1 16 0M57 62a6 6 0 0 1 8 0",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#BAF6FF"],
        stroke: 3,
      },
    ],
  },

  database: {
    bg: ["#FFFFFF", "#F2F5FA", "#DCE3EE"],
    layers: [
      {
        d: rr(20, 61.5, 60, 16, 6.5),
        depth: "mid",
        kind: "tint",
        colors: ["#388BFF", "#1354D8"],
      },
      {
        d: rr(20, 42.5, 60, 16, 6.5),
        depth: "mid",
        kind: "tint",
        colors: ["#55A6FF", "#2370EC"],
      },
      {
        d: rr(20, 23.5, 60, 16, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#7BC4FF", "#388AF7"],
      },
      {
        d: `${circle(30.5, 31.5, 2.5)}${circle(30.5, 50.5, 2.5)}${circle(30.5, 69.5, 2.5)}`,
        depth: "front",
        kind: "flat",
        colors: ["#B8FFF0", "#64F5D2"],
      },
      {
        d: `${rr(39, 29.9, 29, 3.2, 1.6)}${rr(39, 48.9, 29, 3.2, 1.6)}${rr(39, 67.9, 29, 3.2, 1.6)}`,
        depth: "front",
        kind: "flat",
        colors: ["rgba(255,255,255,0.88)", "rgba(255,255,255,0.68)"],
      },
    ],
  },

  checklist: {
    // Original Echo Task Space: Emerald-teal squircle + pearl task card + bold check & progress bars
    bg: ["#3CE3B8", "#109E90", "#085259"],
    ambient: "#85FFDF",
    layers: [
      {
        d: rr(21, 18, 58, 64, 11),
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
        d: `${rr(49, 37, 21, 6, 3)}${rr(28, 56, 42, 6, 3)}${rr(28, 67, 28, 6, 3)}`,
        depth: "front",
        kind: "tint",
        colors: ["#94D8D2", "#5EB5AE"],
      },
    ],
  },

  shield: {
    bg: ["#FFD559", "#FF9E1B", "#E36A00"],
    layers: [
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5C34.2 77.5 22.5 64.6 22.5 47V26Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.45)", "rgba(226,232,240,0.28)"],
      },
      {
        d: "M37.5 49.8l8.8 8.8 17.2-17.6",
        depth: "front",
        kind: "flat",
        colors: ["#F58400", "#D96200"],
        stroke: 6.8,
      },
    ],
  },

  pulse: {
    bg: ["#2E3542", "#171B22", "#0B0D12"],
    ambient: "#28DF88",
    layers: [
      {
        d: "M14 30H86M14 50H86M14 70H86M30 14V86M50 14V86M70 14V86",
        depth: "back",
        kind: "flat",
        colors: ["#64F5B0", "#64F5B0"],
        stroke: 1,
        opacity: 0.1,
      },
      {
        d: "M14 54H31l8.5-25L51 74l9-34 7 14H86",
        depth: "front",
        kind: "flat",
        colors: ["#A8FFD2", "#2AE088", "#10B566"],
        stroke: 5.5,
        halo: [50, 50, 32, "#2AE088"],
      },
    ],
  },

  gear: {
    // Original Echo Hexagonal-Core Precision Gear on dark slate titanium (desktop) & warm silver-titanium (TV)
    bg: ["#525E73", "#2B3445", "#151A24"],
    tvBg: ["#8592A6", "#535F73", "#2B3342"],
    ambient: "#8ED2FF",
    layers: [
      {
        d: ring(50, 50, 21.5, 16),
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.08)"],
        evenodd: true,
      },
      {
        d: HEX_GEAR,
        depth: "mid",
        kind: "glass",
        evenodd: true,
      },
      {
        d: circle(50, 50, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#C8F7FF", "#46B8FF", "#1678E8"],
        halo: [50, 50, 17, "#46B8FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M20 48a60 60 0 0 1 120 0M28 48a52 52 0 0 0 104 0",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.06)"],
        stroke: 1.5,
      },
    ],
  },

  downloads: {
    bg: ["#6BD0FF", "#2282F5", "#0C58D4"],
    ambient: "#85E3FF",
    layers: [
      { d: DOWNLOAD_TRAY, depth: "mid", kind: "glass", opacity: 0.9 },
      { d: DOWNLOAD_ARROW, depth: "front", kind: "glass" },
    ],
  },

  trash: {
    layers: [
      {
        d: ellipsePath(50, 87.5, 22, 4),
        depth: "back",
        kind: "flat",
        colors: ["rgba(9,20,40,0.26)", "rgba(9,20,40,0.08)"],
      },
      {
        d: "M27 29.5h46L68.4 82a5.2 5.2 0 0 1-5.2 4.8H36.8A5.2 5.2 0 0 1 31.6 82Z",
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(248,251,255,0.96)",
          "rgba(220,229,242,0.9)",
          "rgba(184,197,216,0.94)",
        ],
      },
      {
        d: "M39.5 38l1.5 40.5M50 38v40.5M60.5 38L59 78.5",
        depth: "front",
        kind: "flat",
        colors: ["#8A99B0", "#708199"],
        stroke: 2.3,
        opacity: 0.72,
      },
      { d: rr(23.5, 22.5, 53, 7.5, 3.75), depth: "front", kind: "glass" },
      {
        d: rr(41.5, 17, 17, 5.8, 2.9),
        depth: "front",
        kind: "tint",
        colors: ["#EDF2F8", "#B2BFD2"],
      },
    ],
  },

  "trash-full": {
    layers: [
      {
        d: rr(32, 18, 16, 18, 3),
        depth: "mid",
        kind: "glass",
        transform: "rotate(-14 40 27)",
      },
      {
        d: rr(45, 15.5, 17, 19, 3),
        depth: "mid",
        kind: "glass",
        transform: "rotate(10 53 25)",
      },
      {
        d: rr(54, 20, 14, 16, 3),
        depth: "mid",
        kind: "tint",
        colors: ["#F0F6FF", "#C4D7F2"],
        transform: "rotate(22 61 28)",
      },
      {
        d: ellipsePath(50, 87.5, 22, 4),
        depth: "back",
        kind: "flat",
        colors: ["rgba(9,20,40,0.26)", "rgba(9,20,40,0.08)"],
      },
      {
        d: "M27 32h46l-4.4 50a5.2 5.2 0 0 1-5.2 4.8H36.6a5.2 5.2 0 0 1-5.2-4.8Z",
        depth: "front",
        kind: "tint",
        colors: [
          "rgba(248,251,255,0.96)",
          "rgba(220,229,242,0.9)",
          "rgba(184,197,216,0.94)",
        ],
      },
      {
        d: "M39.5 40.5L41 78.5M50 40.5v38M60.5 40.5L59 78.5",
        depth: "front",
        kind: "flat",
        colors: ["#8A99B0", "#708199"],
        stroke: 2.3,
        opacity: 0.72,
      },
      { d: rr(24.5, 29.5, 51, 5.5, 2.75), depth: "front", kind: "glass" },
    ],
    group: { from: 0, to: 3, className: "mac-trash-contents" },
  },

  play: {
    bg: ["#FF6272", "#DF1E3E", "#8A0A22"],
    tvBg: ["#FF5A6E", "#D61B3C", "#6E081D"],
    ambient: "#FF9CA8",
    layers: [
      {
        d: ring(50, 50, 39, 37.5),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.24)", "rgba(255,255,255,0.06)"],
        evenodd: true,
      },
      {
        d: circle(50, 50, 29.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.34)", "rgba(255,255,255,0.14)"],
      },
      {
        d: "M42 34.5c0-3.1 3.4-5 6-3.3l22.2 15.5c2.4 1.6 2.4 5 0 6.6L48 68.8c-2.6 1.7-6-.2-6-3.3Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M12 24h10M12 40h10M12 56h10M12 72h10M138 24h10M138 40h10M138 56h10M138 72h10",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.08)"],
        stroke: 3,
      },
    ],
  },

  book: {
    // Original Echo Knowledge Base: Deep lagoon-teal + open glass codex + spine + rising Echo star
    bg: ["#32DFC6", "#0E9A94", "#075059"],
    tvBg: ["#2AD4BC", "#0D8C86", "#06454E"],
    ambient: "#8CFCEB",
    layers: [
      {
        d: "M17.5 34c10.5-2.2 22-.8 31 4.6v39c-9-5-20.5-6.2-31-4.2Z",
        depth: "mid",
        kind: "tint",
        colors: ["#FFFFFF", "#E6F7F5", "#C7EAE6"],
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
        colors: ["rgba(10,120,115,0.34)", "rgba(10,120,115,0.18)"],
        stroke: 2.2,
      },
      {
        d: star4(50, 24.5, 9.5, 2.4),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#9EFFF2"],
        halo: [50, 24.5, 16, "#8CFCEB"],
      },
    ],
    tvBackdrop: [
      {
        d: "M16 48c16-14 32-18 46-18M144 48c-16-14-32-18-46-18",
        kind: "flat",
        colors: ["rgba(168,255,244,0.24)", "rgba(168,255,244,0.06)"],
        stroke: 1.6,
      },
    ],
  },

  monitor: {
    bg: ["#2B3954", "#182236", "#0C1220"],
    tvBg: ["#1E4B7A", "#112B4C", "#09162B"],
    ambient: "#45B8FF",
    layers: [
      {
        d: "M43 66h14l3 10.5H40Z",
        depth: "mid",
        kind: "tint",
        colors: ["#9AA8BE", "#69778F"],
      },
      {
        d: rr(31, 75, 38, 5, 2.5),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(14, 18.5, 72, 49.5, 7.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(18, 22.5, 64, 41.5, 4.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CE0FF", "#1E84F5", "#1242AB"],
      },
      {
        d: "M18 51c14-10 28 6 44-6 8-5.5 14-4 20-1v20H18Z",
        depth: "front",
        kind: "flat",
        colors: ["rgba(156,246,255,0.72)", "rgba(20,184,166,0.58)"],
        clipTo: rr(18, 22.5, 64, 41.5, 4.5),
      },
    ],
    tvBackdrop: [
      {
        d: "M10 62c38-8 102-8 140 0",
        kind: "flat",
        colors: ["rgba(92,224,255,0.22)", "rgba(92,224,255,0.08)"],
        stroke: 2,
      },
    ],
  },

  search: {
    bg: ["#63C9FF", "#1E7BF2", "#0B46B5"],
    tvBg: ["#48B2FF", "#186CE0", "#0A3380"],
    ambient: "#85E4FF",
    layers: [
      {
        d: ring(46, 44, 33, 31.5),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.05)"],
        evenodd: true,
      },
      {
        d: circle(46, 44, 19.2),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.36)", "rgba(186,236,255,0.16)"],
      },
      {
        d: capsule(60, 58, 76.5, 74.5, 4.9),
        depth: "mid",
        kind: "glass",
      },
      {
        d: ring(46, 44, 24, 15),
        depth: "front",
        kind: "glass",
        evenodd: true,
      },
    ],
    tvBackdrop: [
      {
        d: ring(80, 48, 60, 58.6),
        kind: "flat",
        colors: ["rgba(255,255,255,0.18)", "rgba(255,255,255,0.04)"],
        evenodd: true,
      },
    ],
  },

  "play-file": {
    // Distinct royal violet local video document card + folded corner + play badge
    bg: ["#9C66FF", "#6830D8", "#34147E"],
    tvBg: ["#9C66FF", "#6830D8", "#34147E"],
    ambient: "#C69CFF",
    layers: [
      {
        d: "M22 25a8 8 0 0 1 8-8h30l18 18v40a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M60 17v12a6 6 0 0 0 6 6h12Z",
        depth: "mid",
        kind: "tint",
        colors: ["#E4D4FF", "#B494F6"],
      },
      {
        d: circle(50, 53, 14.5),
        depth: "front",
        kind: "tint",
        colors: ["#9C66FF", "#5B26CC"],
      },
      {
        d: "M46.2 46.8c0-1.5 1.7-2.4 3-1.5l9.4 6.2c1.2.8 1.2 2.2 0 3l-9.4 6.2c-1.3.9-3 0-3-1.5Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M14 26v44M146 26v44M22 34v28M138 34v28",
        kind: "flat",
        colors: ["rgba(232,216,255,0.22)", "rgba(232,216,255,0.06)"],
        stroke: 3,
      },
    ],
  },

  picture: {
    // Warm sunset amber-coral TV card with aligned front layers & clean clipPath (zero parallax drift!)
    bg: ["#FFFFFF", "#F1F5FA", "#DCE3EE"],
    tvBg: ["#FFA94D", "#E85D4A", "#7A2848"],
    ambient: "#FFD27D",
    layers: [
      {
        d: rr(14, 19, 72, 62, 10),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(18.5, 23.5, 63, 53, 7),
        depth: "front",
        kind: "tint",
        colors: ["#FFE0A8", "#FF9A70", "#5BC4FF"],
      },
      {
        d: circle(63, 36, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#FFF9C8", "#FFD24C"],
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
      {
        d: "M18.5 64l19.5-19.5 15.5 14.5 11-10 17 15.5v5a7 7 0 0 1-7 7h-49a7 7 0 0 1-7-7Z",
        depth: "front",
        kind: "tint",
        colors: ["#3E9BFF", "#1560D4"],
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
      {
        d: "M18.5 68.5l17.5-15.5 19.5 16.5 26-10v10a7 7 0 0 1-7 7h-49a7 7 0 0 1-7-7Z",
        depth: "front",
        kind: "tint",
        colors: ["#2ED4C4", "#0E8F8C"],
        opacity: 0.9,
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
    ],
    tvBackdrop: [
      {
        d: "M12 68a76 28 0 0 1 136 0",
        kind: "flat",
        colors: ["rgba(255,235,190,0.24)", "rgba(255,180,120,0.08)"],
        stroke: 1.8,
      },
    ],
  },

  speaker: {
    bg: ["#3B4250", "#1E232B", "#0E1015"],
    tvBg: ["#475366", "#272F3D", "#121720"],
    ambient: "#45C8FF",
    layers: [
      {
        d: "M60.5 38a16 16 0 0 1 0 24",
        depth: "mid",
        kind: "flat",
        colors: ["#9AEBFF", "#2EB8F5"],
        stroke: 5,
      },
      {
        d: "M69.5 29.5a27.5 27.5 0 0 1 0 41",
        depth: "back",
        kind: "flat",
        colors: ["#9AEBFF", "#2EB8F5"],
        stroke: 5,
        opacity: 0.62,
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
        colors: ["rgba(110,218,255,0.2)", "rgba(110,218,255,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  puzzle: {
    // Original Echo Modular Plugin: Left pearl socket module + right cyan plug module on warm coral-rose TV tile
    bg: ["#8566FF", "#4E2FD9", "#241278"],
    tvBg: ["#FF7B54", "#D93860", "#6B1538"],
    ambient: "#5EE6FF",
    layers: [
      // Left pearl base module with circular socket cutout (evenodd)
      {
        d: `${rr(15, 25, 34, 50, 9)}${circle(49, 50, 8.5)}`,
        depth: "mid",
        kind: "glass",
        evenodd: true,
      },
      // Right glowing cyan plugin module with matching circular tenon tab
      {
        d: `M55 34a9 9 0 0 1 9-9h15a9 9 0 0 1 9 9v32a9 9 0 0 1-9 9H64a9 9 0 0 1-9-9v-7.5a8 8 0 1 1 0-15Z`,
        depth: "front",
        kind: "tint",
        colors: ["#CAFCFF", "#4AD6FF", "#1685F0"],
        halo: [66, 50, 24, "#5EE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M12 48h20M128 48h20",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.06)"],
        stroke: 2,
      },
    ],
  },

  chat: {
    bg: ["#8378FF", "#5246F0", "#2B20B8"],
    ambient: "#6EE7FF",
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
        colors: ["#55D6FF", "#4E54F5", "#7B3FE8"],
      },
    ],
  },

  drive: {
    bg: ["#4E6B8F", "#2B3F5B", "#162133"],
    ambient: "#45E696",
    layers: [
      {
        d: rr(21, 17, 58, 66, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: ring(50, 44, 16.5, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#4C5E78", "#273345"],
        evenodd: true,
      },
      {
        d: rr(29, 70, 28, 3.6, 1.8),
        depth: "front",
        kind: "flat",
        colors: ["#8A9BB2", "#687A94"],
      },
      {
        d: circle(67, 71.8, 2.8),
        depth: "front",
        kind: "flat",
        colors: ["#7CFFB8", "#1ED66C"],
        halo: [67, 71.8, 8, "#34E88A"],
      },
    ],
  },

  link: {
    bg: ["#4CE3CF", "#14A89E", "#086B6B"],
    layers: [
      {
        d: rr(14, 24, 52, 35, 6),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(18, 28, 44, 27, 3.2),
        depth: "mid",
        kind: "tint",
        colors: ["#7CF5E6", "#149690"],
      },
      {
        d: rr(59, 35, 25, 42, 6.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(63, 39.5, 17, 33, 3.5),
        depth: "front",
        kind: "tint",
        colors: ["#9AF8FF", "#1E9CE8"],
      },
    ],
  },

  terminal: {
    bg: ["#4A4F5A", "#262A32", "#14171C"],
    layers: [
      {
        d: rr(12, 16, 76, 68, 12),
        depth: "mid",
        kind: "tint",
        colors: ["#1B1E24", "#0C0E12"],
      },
      {
        d: "M27 38.5l12 10.5-12 10.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#DCE4F0"],
        stroke: 5.5,
      },
      {
        d: rr(44, 57, 19, 5.2, 2.6),
        depth: "front",
        kind: "glass",
      },
    ],
  },

  kanban: {
    bg: ["#FFFFFF", "#F2F5FA", "#DCE3EE"],
    layers: [
      {
        d: rr(18.5, 21, 18, 56, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CA8FF", "#1B6CF0"],
      },
      {
        d: rr(41, 21, 18, 39, 5.5),
        depth: "mid",
        kind: "tint",
        colors: ["#FFBF4D", "#F28500"],
      },
      {
        d: rr(63.5, 21, 18, 48, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#64DF88", "#1DB252"],
      },
    ],
  },

  chart: {
    bg: ["#1A3858", "#0E2238", "#06111E"],
    ambient: "#34E08E",
    layers: [
      {
        d: "M16 74L34 57l14 6 18-23 18-11v53H16Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(56,228,148,0.4)", "rgba(56,228,148,0)"],
      },
      {
        d: "M16 74L34 57l14 6 18-23 18-11",
        depth: "front",
        kind: "flat",
        colors: ["#AAFFD2", "#32DE8B"],
        stroke: 5.2,
      },
    ],
  },

  pen: {
    bg: ["#FF80AB", "#F24472", "#D91B4B"],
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
        colors: ["#F24472", "#C91844"],
        stroke: 3,
      },
      {
        d: circle(50, 51.5, 4.5),
        depth: "front",
        kind: "flat",
        colors: ["#F24472", "#C91844"],
      },
      { d: rr(37, 76.5, 26, 7.5, 3.5), depth: "mid", kind: "glass" },
    ],
  },

  quill: {
    bg: ["#FFD063", "#FFA324", "#E67500"],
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
        colors: ["#F08C14", "#CF6800"],
        stroke: 3,
      },
    ],
  },

  helix: {
    bg: ["#B08CFF", "#7C4DF2", "#5126CC"],
    layers: [
      {
        d: "M39 30h22M36 50h28M39 70h22",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 3.2,
        opacity: 0.55,
      },
      {
        d: "M33 20c0 17 34 17 34 30s-34 13-34 30",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E2E8F5"],
        stroke: 6.2,
      },
      {
        d: "M67 20c0 17-34 17-34 30s34 13 34 30",
        depth: "mid",
        kind: "flat",
        colors: ["#B0F2FF", "#4CCAF2"],
        stroke: 6.2,
      },
    ],
  },

  bolt: {
    bg: ["#FFE459", "#FFBD14", "#EB8800"],
    layers: [
      {
        d: "M56 14L25.5 54.5h22L42.5 86 74.5 44.5h-22Z",
        depth: "front",
        kind: "glass",
      },
    ],
  },

  people: {
    bg: ["#68C2FF", "#2880F5", "#1058D0"],
    layers: [
      { d: circle(63, 36, 10), depth: "mid", kind: "glass", opacity: 0.72 },
      {
        d: "M48 74c0-11.5 7-18 16-18s16 6.5 16 18Z",
        depth: "mid",
        kind: "glass",
        opacity: 0.72,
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
    bg: ["#56B8FF", "#1C74EA", "#0E42A8"],
    ambient: "#7EE0FF",
    shadow: "#08245E",
    layers: [
      {
        d: rr(16, 26, 68, 48, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M22 31C22 28.5 24.5 27 27.5 27H72.5C75.5 27 78 28.5 78 31L50 50Z",
        depth: "front",
        kind: "tint",
        colors: ["#E4F3FF", "#A8D8FF"],
        opacity: 0.72,
      },
      {
        d: "M23 35L50 54L77 35",
        depth: "front",
        kind: "flat",
        colors: ["#1C74EA", "#0E42A8"],
        stroke: 4.5,
      },
      {
        d: circle(76, 25, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#7EE8FF", "#18A6E8"],
        halo: [76, 25, 13, "#7EE8FF"],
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
  variant?: "square" | "tv";
  className?: string;
}

export const EchoAppIcon = memo(function EchoAppIcon({
  icon,
  variant = "square",
  className,
}: EchoAppIconProps) {
  const uid = useId().replace(/:/g, "");
  const spec = ICONS[icon];
  const isTV = variant === "tv";
  const vbW = isTV ? 160 : 100;
  const vbH = isTV ? 96 : 100;
  const bgStops = (isTV && spec.tvBg) || spec.bg;
  const shadowColor = spec.shadow ?? bgStops?.at(-1) ?? "#07152B";

  const rimLight = `${uid}-rl`;
  const rimEdge = `${uid}-re`;
  const domeSheen = `${uid}-dome`;
  const bottomBounce = `${uid}-bounce`;

  const renderShape = (layer: ShapeLayer, i: number, keyPrefix = "l"): ReactNode => {
    const id = `${uid}-${keyPrefix}${i}`;
    const body = `${id}-g`;
    const clip = `${id}-c`;
    const extClip = `${id}-xc`;
    const haloId = `${id}-h`;
    const stops = layer.colors ?? PEARL_GLASS;
    const glassy = layer.kind !== "flat";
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

    const geometry = (
      <>
        {/* Pure-vector multi-step colored contact elevation (zero SVG <filter> blur!) */}
        {glassy && (
          <>
            <use
              href={`#${id}`}
              {...paint(shadowColor)}
              opacity={0.09}
              transform="translate(0 3.2)"
            />
            <use
              href={`#${id}`}
              {...paint(shadowColor)}
              opacity={0.16}
              transform="translate(0 1.4)"
            />
          </>
        )}
        <use href={`#${id}`} {...paint(`url(#${body})`)} />
        {glassy && !isStroke && (
          <g clipPath={`url(#${clip})`}>
            <use href={`#${id}`} fill={`url(#${domeSheen})`} />
            {spec.ambient && (
              <use href={`#${id}`} fill={`url(#${bottomBounce})`} />
            )}
            <use
              href={`#${id}`}
              fill="none"
              stroke={`url(#${rimLight})`}
              strokeWidth={1.9}
            />
          </g>
        )}
      </>
    );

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
              x1="0"
              y1="14"
              x2="0"
              y2="86"
            >
              {gradientStops(stops)}
            </linearGradient>
          ) : (
            <linearGradient
              id={body}
              gradientUnits="objectBoundingBox"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              {gradientStops(stops)}
            </linearGradient>
          )}
          {glassy && !isStroke && (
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
              <stop offset="0%" stopColor={layer.halo[3]} stopOpacity="0.48" />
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
    const center = "translate(32 0) scale(0.96)";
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
          {spec.ambient && (
            <ellipse
              cx="80"
              cy="78"
              rx="64"
              ry="34"
              fill={`url(#${uid}-amb)`}
            />
          )}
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
      preserveAspectRatio="xMidYMid slice"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id={rimLight}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="14"
          x2="0"
          y2="86"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="38%" stopColor="#FFFFFF" stopOpacity="0.14" />
          <stop offset="78%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.38" />
        </linearGradient>
        <linearGradient id={domeSheen} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.42" />
          <stop offset="40%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="46%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        {spec.ambient && (
          <linearGradient id={bottomBounce} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="68%" stopColor={spec.ambient} stopOpacity="0" />
            <stop offset="100%" stopColor={spec.ambient} stopOpacity="0.2" />
          </linearGradient>
        )}
        {bgStops && (
          <>
            <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
              {gradientStops(bgStops)}
            </linearGradient>
            <radialGradient
              id={`${uid}-sheen`}
              cx={isTV ? "0.5" : "0.32"}
              cy="0"
              r={isTV ? "0.95" : "0.88"}
            >
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={rimEdge} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
              <stop offset="35%" stopColor="#FFFFFF" stopOpacity="0.14" />
              <stop offset="70%" stopColor="#FFFFFF" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.45" />
            </linearGradient>
          </>
        )}
        {spec.ambient && (
          <radialGradient id={`${uid}-amb`} cx="0.5" cy="0.65" r="0.55">
            <stop offset="0%" stopColor={spec.ambient} stopOpacity="0.32" />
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
          {!isTV && spec.ambient && (
            <circle cx="50" cy="82" r="42" fill={`url(#${uid}-amb)`} />
          )}
        </>
      )}

      {bodyNodes}

      {bgStops && !isTV && (
        <path
          d="M50 0.75C86 0.75 99.25 14 99.25 50C99.25 86 86 99.25 50 99.25C14 99.25 0.75 86 0.75 50C0.75 14 14 0.75 50 0.75Z"
          fill="none"
          stroke={`url(#${rimEdge})`}
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
});
