/**
 * Shared vector geometry primitives and material constants for EchoAppIcon.
 */

export type Stops = readonly [string, string] | readonly [string, string, string];
export type Depth = "back" | "mid" | "front";
export type Point = readonly [number, number];

export interface ShapeLayer {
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

export interface IconSpec {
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

export const PEARL_GLASS: Stops = ["#FFFFFF", "#F8FBFF", "#E5EEF9"];
export const FROST_GLASS: Stops = [
  "rgba(255,255,255,0.52)",
  "rgba(255,255,255,0.28)",
  "rgba(255,255,255,0.14)",
];
export const LIGHT_CANVAS_FROST: Stops = [
  "rgba(148,163,184,0.24)",
  "rgba(148,163,184,0.10)",
];

export const fmt = (n: number) => n.toFixed(2);

export const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

export const ellipsePath = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;

export const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;

export const ring = (cx: number, cy: number, rOuter: number, rInner: number) =>
  `${circle(cx, cy, rOuter)}${circle(cx, cy, rInner)}`;

/** Closed rounded-capsule contour between (x1,y1) and (x2,y2) of radius r. */
export function capsule(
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
export function roundedPolygonPath(pts: readonly Point[], radius: number): string {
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
export function smoothGearPath(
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
export function star4(cx: number, cy: number, rOuter: number, rInner: number): string {
  return [
    `M${fmt(cx)} ${fmt(cy - rOuter)}`,
    `Q${fmt(cx + rInner)} ${fmt(cy - rInner)} ${fmt(cx + rOuter)} ${fmt(cy)}`,
    `Q${fmt(cx + rInner)} ${fmt(cy + rInner)} ${fmt(cx)} ${fmt(cy + rOuter)}`,
    `Q${fmt(cx - rInner)} ${fmt(cy + rInner)} ${fmt(cx - rOuter)} ${fmt(cy)}`,
    `Q${fmt(cx - rInner)} ${fmt(cy - rInner)} ${fmt(cx)} ${fmt(cy - rOuter)}Z`,
  ].join("");
}

export const ECHO_C_SHELL =
  "M67.5 22.5a6.5 6.5 0 0 1 0 13H45.5a14.5 14.5 0 0 0 0 29h22a6.5 6.5 0 0 1 0 13H45.5a27.5 27.5 0 0 1 0-55Z";

export const HERO_PLAY_TRIANGLE = roundedPolygonPath(
  [
    [40.5, 31.5],
    [70.5, 50],
    [40.5, 68.5],
  ],
  4.6,
);

export const CARD_PLAY_TRIANGLE = roundedPolygonPath(
  [
    [46.6, 42.6],
    [58.8, 50],
    [46.6, 57.4],
  ],
  2.2,
);

export const ROUNDED_BOLT = roundedPolygonPath(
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

export const SMOOTH_GEAR = smoothGearPath(50, 50);

export const DOWNLOAD_ARROW =
  "M45.5 20a4.5 4.5 0 0 1 9 0v26.2l8.3-8.3a4.5 4.5 0 0 1 6.4 6.4l-16 16a4.5 4.5 0 0 1-6.4 0l-16-16a4.5 4.5 0 0 1 6.4-6.4l8.3 8.3Z";

export const DOWNLOAD_TRAY = rr(24, 68, 52, 8.5, 4.25);

/** Isometric cube faces around (50, 50) for ECHO Hub. */
export const HUB_TOP_FACE = "M50 18.5L77.2 34.2L50 50L22.8 34.2Z";
export const HUB_LEFT_FACE = "M22.8 34.2L50 50V81.5L22.8 65.8Z";
export const HUB_RIGHT_FACE = "M77.2 34.2L50 50V81.5L77.2 65.8Z";

export const PHOTO_PETAL = rr(42.5, 15.5, 15, 29.5, 7.5);

