import { CheckIcon } from "lucide-react";

import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import {
  PALETTE_OPTIONS,
  type Palette,
} from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

export function ThemePalettePicker({
  value,
  onChange,
  compact = false,
}: {
  value: Palette;
  onChange: (palette: Palette) => void;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const copy = getAppearanceThemeCopy(locale);

  return (
    <div
      className={cn(
        "grid gap-2.5",
        compact
          ? "grid-cols-2 sm:grid-cols-3"
          : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
      )}
    >
      {PALETTE_OPTIONS.map((option) => {
        const active = value === option.id;
        const meta = copy.palettes[option.id];
        return (
          <button
            key={option.id}
            type="button"
            data-testid={`palette-option-${option.id}`}
            aria-pressed={active}
            onClick={() => onChange(option.id)}
            className={cn(
              "group relative flex items-center rounded-xl border text-left transition-colors",
              compact ? "gap-2 px-2.5 py-2 pr-6" : "gap-3 px-3.5 py-3",
              active
                ? "border-primary bg-primary/8 text-foreground shadow-[var(--shadow-xs)]"
                : "border-border bg-card/60 text-foreground hover:border-foreground/25 hover:bg-muted/50",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "relative flex shrink-0 overflow-hidden rounded-lg border border-border-strong shadow-xs",
                compact ? "size-7" : "size-8",
              )}
            >
              <span
                className="h-full w-1/2"
                style={{ backgroundColor: option.lightSurface }}
              />
              <span
                className="h-full w-1/2"
                style={{ backgroundColor: option.darkSurface }}
              />
              <span
                className="absolute inset-x-1.5 bottom-1.5 h-2 rounded-full ring-1 ring-black/15"
                style={{
                  background: `linear-gradient(90deg, ${option.lightPrimary} 50%, ${option.darkPrimary} 50%)`,
                }}
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold sm:text-sm">
                {meta.name}
              </span>
              {!compact ? (
                <span className="mt-0.5 block truncate text-ui-caption text-muted-foreground">
                  {meta.desc}
                </span>
              ) : null}
            </span>
            {active ? (
              <CheckIcon
                className={cn(
                  "text-primary",
                  compact
                    ? "absolute top-1.5 right-1.5 size-3.5"
                    : "size-4 shrink-0",
                )}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
