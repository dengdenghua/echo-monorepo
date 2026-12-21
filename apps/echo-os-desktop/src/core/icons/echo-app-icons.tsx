import { memo, useId } from "react";
import { ECHO_GLASS_TONE_PALETTES } from "@/core/icons/echo-entity-icon-spec.generated";
import type {
  EchoGlassIconId,
  EchoGlassTone,
} from "@/core/icons/echo-glass-icons";
import { iconPaint, plates, type Artwork, type Paint } from "./icon-materials";
import {
  core,
  folder,
  photo,
  cinema,
  grid,
  monitor,
  globe,
  gear,
  storeBag,
} from "./icon-objects";
import {
  link,
  phone,
  remote,
  storage,
  trash,
  terminal,
  audio,
  frame,
  search,
} from "./icon-devices";
import { toolArt } from "./icon-tools";
import { tvPlates, tvPlacement } from "./icon-scenes";

const objects: Record<EchoGlassIconId, (p: Paint) => Artwork> = {
  ...toolArt,
  "echo-brand": core,
  folder,
  flower: photo,
  play: cinema,
  grid,
  monitor,
  globe,
  gear,
  bag: storeBag,
  link,
  phone,
  database: (p) => storage(p, true),
  drive: (p) => storage(p, false),
  trash: (p) => trash(p, false),
  "trash-full": (p) => trash(p, true),
  terminal,
  speaker: audio,
  picture: frame,
  search,
};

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
  const uid = "ico-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const tv = variant === "tv";
  const bare = icon === "trash" || icon === "trash-full";
  const lightCanvas =
    icon === "gear" ||
    icon === "flower" ||
    icon === "checklist" ||
    icon === "drive";
  const width = tv ? 160 : 100;
  const height = tv ? 96 : 100;
  const stops = tone
    ? ECHO_GLASS_TONE_PALETTES[tone].stops
    : (tv && tvPlates[icon]) || plates[icon];
  const p = iconPaint(uid);
  const object = tv && icon === "phone" ? remote() : objects[icon](p);
  // The SVG groups outside this transform belong to the pointer controller.
  const center = tv ? tvPlacement(icon) : undefined;
  return (
    <svg
      viewBox={"0 0 " + width + " " + height}
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      data-plate={bare ? "object" : "squircle"}
      data-art="liquid-glass"
      data-icon={icon}
      fill="#fff"
      data-light-canvas={icon === "gear" ? "true" : undefined}
      preserveAspectRatio="xMidYMid slice"
      shapeRendering="geometricPrecision"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {!bare && (
          <>
            <linearGradient id={uid + "-bg"} x1=".37" y1="0" x2=".6" y2="1">
              {stops.map((color, index) => (
                <stop
                  key={index}
                  offset={index / (stops.length - 1)}
                  stopColor={color}
                />
              ))}
            </linearGradient>
            <linearGradient id={uid + "-sheen"} x1="0.2" y1="0" x2="0.65" y2="1">
              <stop
                offset="0%"
                stopColor="#ffffff"
                stopOpacity={lightCanvas ? 0.45 : 0.3}
              />
              <stop
                offset="42%"
                stopColor="#ffffff"
                stopOpacity={lightCanvas ? 0.14 : 0.08}
              />
              <stop offset="78%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            {!tv && (
              <linearGradient id={uid + "-rim"} x1="0.5" y1="0" x2="0.5" y2="1">
                <stop
                  offset="0%"
                  stopColor="#ffffff"
                  stopOpacity={lightCanvas ? 0.85 : 0.56}
                />
                <stop offset="45%" stopColor="#ffffff" stopOpacity="0.1" />
                <stop
                  offset="100%"
                  stopColor="#091326"
                  stopOpacity={lightCanvas ? 0.14 : 0.22}
                />
              </linearGradient>
            )}
          </>
        )}
        {p.defs}
      </defs>
      <g className="tv-layer-back">
        {!bare && (
          <>
            <rect
              width={width}
              height={height}
              rx={tv ? 0 : 22}
              fill={"url(#" + uid + "-bg)"}
            />
            <path
              d={
                tv
                  ? "M0 0 H160 V36 Q80 50 0 38 Z"
                  : "M22 0 H78 Q100 0 100 22 V36 Q54 52 0 40 V22 Q0 0 22 0 Z"
              }
              fill={"url(#" + uid + "-sheen)"}
            />
          </>
        )}
        {object.back && <g transform={center}>{object.back}</g>}
      </g>
      <g className="tv-layer-mid">
        <g transform={center}>{object.middle}</g>
      </g>
      <g className="tv-layer-front">
        <g transform={center}>{object.front}</g>
        {!bare && !tv && (
          <rect
            x="0.7"
            y="0.7"
            width={width - 1.4}
            height={height - 1.4}
            rx={21.3}
            fill="none"
            stroke={"url(#" + uid + "-rim)"}
            strokeWidth="1.4"
          />
        )}
      </g>
    </svg>
  );
});
