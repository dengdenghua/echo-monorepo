import { memo, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import {
  ECHO_GLASS_TONE_PALETTES,
  EXACT_ENTITY_ICONS,
  KIND_DEFAULT_ICONS,
  SEMANTIC_ICON_RULES,
} from "./echo-entity-icon-spec.generated";
import type { EchoGlassIconId, EchoGlassTone } from "./echo-glass-icons";
import { RichEntityGlyph } from "./rich-entity-icon";
import { resolveRichEntityIcon } from "./rich-entity-icon-catalog";

export { ECHO_GLASS_TONE_PALETTES };

export type EchoEntityKind =
  | "app"
  | "plugin"
  | "connector"
  | "mcp"
  | "skill"
  | "tool"
  | "engine"
  | "agent"
  | "miniapp";

export type EchoEntityIconSpec = {
  icon: EchoGlassIconId;
  tone: EchoGlassTone;
};

export interface EchoEntityIconInput {
  id?: string | null;
  name?: string | null;
  category?: string | null;
  description?: string | null;
  tags?: readonly string[] | null;
  kind?: EchoEntityKind | string | null;
  iconKey?: string | null;
}

function normalizeSearchText(parts: Array<string | null | undefined>): string {
  return parts
    .filter(Boolean)
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
}

function defaultSpecForKind(kind?: string | null): EchoEntityIconSpec {
  const normalized = (kind ?? "").trim().toLowerCase();
  return (
    KIND_DEFAULT_ICONS[normalized] ??
    KIND_DEFAULT_ICONS.default ?? { icon: "puzzle", tone: "violet" }
  );
}

export function resolveEchoEntityIcon({
  id,
  name,
  category,
  tags,
  kind,
  iconKey,
}: EchoEntityIconInput): EchoEntityIconSpec {
  for (const candidate of [iconKey, id]) {
    const key = candidate?.trim().toLowerCase();
    const exact = key ? EXACT_ENTITY_ICONS[key] : undefined;
    if (exact) {
      return exact;
    }
  }

  const primaryText = normalizeSearchText([id, name, iconKey]);
  if (primaryText) {
    const matched = SEMANTIC_ICON_RULES.find(({ match }) =>
      match.test(primaryText),
    );
    if (matched) return matched.spec;
  }

  const secondaryText = normalizeSearchText([category, ...(tags ?? [])]);
  if (secondaryText) {
    const matched = SEMANTIC_ICON_RULES.find(({ match }) =>
      match.test(secondaryText),
    );
    if (matched) return matched.spec;
  }

  return defaultSpecForKind(kind);
}

const SIZE_CLASSES = {
  xs: "size-6",
  sm: "size-8",
  md: "size-9",
  lg: "size-10",
  xl: "size-12",
} as const;

export type EchoEntityIconSize = keyof typeof SIZE_CLASSES;

export interface EchoEntityIconProps extends EchoEntityIconInput {
  iconUrl?: string | null;
  brandSlot?: ReactNode;
  appearance?: "glass" | "rich";
  size?: EchoEntityIconSize;
  className?: string;
  imgTestId?: string;
}

export const EchoEntityIcon = memo(function EchoEntityIcon({
  id,
  name,
  category,
  description,
  tags,
  kind,
  iconKey,
  iconUrl,
  brandSlot,
  appearance = "glass",
  size = "md",
  className,
  imgTestId,
}: EchoEntityIconProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconUrl]);

  const resolved = resolveEchoEntityIcon({
    id,
    name,
    category,
    tags,
    kind,
    iconKey,
  });

  const showImage = !brandSlot && Boolean(iconUrl) && !imgFailed;
  const showFrostedPlate = Boolean(brandSlot) || showImage;
  const showRich = !brandSlot && !showImage && appearance === "rich";
  const rich = showRich
    ? resolveRichEntityIcon({
        id,
        name,
        category,
        description,
        tags,
        kind,
        iconKey,
      })
    : null;

  return (
    <span
      aria-hidden="true"
      data-slot="echo-entity-icon"
      data-echo-glass-icon={resolved.icon}
      data-echo-tone={resolved.tone}
      data-rich-glyph={rich?.glyph}
      data-rich-palette={rich?.palette}
      className={cn(
        "relative isolate inline-grid shrink-0 place-items-center overflow-hidden rounded-[22.5%] select-none",
        "shadow-[0_1px_2px_rgba(0,0,0,0.14),0_4px_10px_-3px_rgba(0,0,0,0.22)]",
        SIZE_CLASSES[size],
        showFrostedPlate &&
          "bg-gradient-to-br from-white/95 to-slate-100/90 ring-1 ring-inset ring-black/10 dark:from-slate-800/95 dark:to-slate-900/95 dark:ring-white/15",
        className,
      )}
    >
      {showFrostedPlate && (
        <span className="pointer-events-none absolute inset-x-[12%] top-0 h-[1px] bg-gradient-to-r from-transparent via-white/80 to-transparent dark:via-white/35" />
      )}
      {brandSlot ? (
        <span className="relative z-[1] grid size-full place-items-center p-[14%]">
          {brandSlot}
        </span>
      ) : showImage ? (
        <img
          src={iconUrl ?? undefined}
          alt=""
          data-testid={imgTestId}
          className="relative z-[1] size-full object-contain p-[14%]"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : rich ? (
        <RichEntityGlyph glyph={rich.glyph} palette={rich.palette} />
      ) : (
        <EchoAppIcon
          icon={resolved.icon}
          tone={resolved.tone}
          variant="square"
          className="block size-full"
        />
      )}
    </span>
  );
});
