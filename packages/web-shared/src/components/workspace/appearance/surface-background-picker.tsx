import { CheckIcon, ImageIcon, LayersIcon, SparklesIcon } from "lucide-react";

import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import type {
  BackdropSoftness,
  SurfaceBackground,
} from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

const SURFACE_MODES: readonly {
  id: SurfaceBackground;
  icon: typeof LayersIcon;
}[] = [
  { id: "clean", icon: LayersIcon },
  { id: "aurora", icon: SparklesIcon },
  { id: "wallpaper", icon: ImageIcon },
];

const SOFTNESS_OPTIONS: readonly BackdropSoftness[] = [
  "crisp",
  "balanced",
  "soft",
];

export function SurfaceBackgroundPicker({
  surfaceBackground,
  backdropSoftness,
  onSurfaceBackgroundChange,
  onBackdropSoftnessChange,
  compact = false,
}: {
  surfaceBackground: SurfaceBackground;
  backdropSoftness: BackdropSoftness;
  onSurfaceBackgroundChange: (mode: SurfaceBackground) => void;
  onBackdropSoftnessChange: (softness: BackdropSoftness) => void;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const copy = getAppearanceThemeCopy(locale);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {SURFACE_MODES.map(({ id, icon: Icon }) => {
          const active = surfaceBackground === id;
          const meta = copy.surfaces[id];
          return (
            <button
              key={id}
              type="button"
              data-testid={`surface-bg-${id}`}
              aria-pressed={active}
              onClick={() => onSurfaceBackgroundChange(id)}
              className={cn(
                "flex flex-col gap-2 rounded-xl border text-left transition-colors",
                compact ? "p-2.5" : "p-3",
                active
                  ? "border-primary bg-primary/8 text-foreground shadow-[var(--shadow-xs)]"
                  : "border-border bg-card/60 text-foreground hover:border-foreground/25 hover:bg-muted/50",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold sm:text-sm">
                  <Icon className="size-3.5 text-primary" />
                  {meta.name}
                </span>
                {active ? <CheckIcon className="size-3.5 text-primary" /> : null}
              </div>
              <p className="text-ui-caption leading-snug text-muted-foreground">
                {meta.desc}
              </p>
            </button>
          );
        })}
      </div>

      {surfaceBackground === "wallpaper" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">
            {copy.softnessTitle}
          </span>
          <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-0.5">
            {SOFTNESS_OPTIONS.map((option) => {
              const active = backdropSoftness === option;
              return (
                <button
                  key={option}
                  type="button"
                  data-testid={`backdrop-softness-${option}`}
                  aria-pressed={active}
                  onClick={() => onBackdropSoftnessChange(option)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {copy.softness[option]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
