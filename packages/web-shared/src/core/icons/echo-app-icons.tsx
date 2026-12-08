import { memo, useId, type ReactNode } from "react";
import { ECHO_GLASS_TONE_PALETTES } from "./echo-entity-icon-spec.generated";
import type { EchoGlassIconId, EchoGlassTone } from "./echo-glass-icons";
import {
  FROST_GLASS,
  LIGHT_CANVAS_FROST,
  PEARL_GLASS,
  type IconSpec,
  type ShapeLayer,
  type Stops,
} from "./echo-app-icons-geometry";
import { CORE_ICON_SPECS } from "./echo-app-icons-specs-core";
import { APP_ICON_SPECS } from "./echo-app-icons-specs-apps";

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


const ICONS: Record<EchoGlassIconId, IconSpec> = {
  ...CORE_ICON_SPECS,
  ...APP_ICON_SPECS,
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
