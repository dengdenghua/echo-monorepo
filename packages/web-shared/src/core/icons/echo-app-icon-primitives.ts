/** Shared vector geometry primitives for Echo OS Liquid Glass icons. */

export type Stops = readonly [string, string] | readonly [string, string, string];
export type Depth = "back" | "mid" | "front";

export interface ShapeLayer {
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

export interface IconSpec {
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

export const PEARL_GLASS: Stops = ["#FFFFFF", "#F5F8FC", "#DEE6F2"];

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
  const f = (n: number) => n.toFixed(2);
  return `M${f(x1 + nx)} ${f(y1 + ny)}L${f(x2 + nx)} ${f(y2 + ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x2 - nx)} ${f(y2 - ny)}L${f(x1 - nx)} ${f(y1 - ny)}A${f(r)} ${f(r)} 0 0 0 ${f(x1 + nx)} ${f(y1 + ny)}Z`;
}

/** Regular rounded polygon (e.g. hexagon bore / prism). */
export function regularPolygon(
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
export function echoHexGearPath(cx: number, cy: number): string {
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
export function star4(cx: number, cy: number, rOuter: number, rInner: number): string {
  const f = (n: number) => n.toFixed(2);
  return [
    `M${f(cx)} ${f(cy - rOuter)}`,
    `Q${f(cx + rInner)} ${f(cy - rInner)} ${f(cx + rOuter)} ${f(cy)}`,
    `Q${f(cx + rInner)} ${f(cy + rInner)} ${f(cx)} ${f(cy + rOuter)}`,
    `Q${f(cx - rInner)} ${f(cy + rInner)} ${f(cx - rOuter)} ${f(cy)}`,
    `Q${f(cx - rInner)} ${f(cy - rInner)} ${f(cx)} ${f(cy - rOuter)}Z`,
  ].join("");
}

export const ECHO_C_SHELL =
  "M67.5 22.5a6.5 6.5 0 0 1 0 13H45.5a14.5 14.5 0 0 0 0 29h22a6.5 6.5 0 0 1 0 13H45.5a27.5 27.5 0 0 1 0-55Z";

export const DOWNLOAD_ARROW =
  "M45.5 20a4.5 4.5 0 0 1 9 0v26.2l8.3-8.3a4.5 4.5 0 0 1 6.4 6.4l-16 16a4.5 4.5 0 0 1-6.4 0l-16-16a4.5 4.5 0 0 1 6.4-6.4l8.3 8.3Z";

export const DOWNLOAD_TRAY = rr(24, 68, 52, 8.5, 4.25);

export const SEARCH_LOUPE_RING = ring(44, 44, 24.5, 15.2);
export const SEARCH_HANDLE = capsule(58.5, 58.5, 75.5, 75.5, 5);

export const HEX_GEAR = echoHexGearPath(50, 50);

/** Isometric cube faces around (50, 50) with radius R for ECHO Hub. */
export const HUB_TOP_FACE = "M50 18L77.7 34L50 50L22.3 34Z";
export const HUB_LEFT_FACE = "M22.3 34L50 50V82L22.3 66Z";
export const HUB_RIGHT_FACE = "M77.7 34L50 50V82L77.7 66Z";

