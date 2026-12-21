import { PaletteIcon } from "lucide-react";

import { SovereignVaultCard } from "@/components/workspace/settings/sovereign-vault-card";
import { PALETTE_OPTIONS, useAppearance } from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

export function IosVaultThemePane() {
  const { palette, setPalette } = useAppearance();

  return (
    <div className="space-y-3">
      <section className="space-y-2.5 rounded-xl border border-border bg-card/85 p-3">
        <div className="flex items-center gap-1.5">
          <PaletteIcon className="size-3.5 text-primary" aria-hidden="true" />
          <h2 className="font-semibold">Echo 家族六色主题（iOS / 桌面 / NAS 同源）</h2>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {PALETTE_OPTIONS.map((option) => {
            const active = palette === option.id;
            return (
              <button
                key={option.id}
                type="button"
                data-testid={`ios-palette-${option.id}`}
                aria-pressed={active}
                onClick={() => setPalette(option.id)}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-micro transition-colors",
                  active
                    ? "border-primary bg-primary/10 font-semibold text-foreground"
                    : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-3.5 shrink-0 rounded-full border border-white/30"
                  style={{ backgroundColor: option.darkPrimary }}
                />
                <span className="capitalize">{option.id === "echo" ? "Obsidian" : option.id}</span>
              </button>
            );
          })}
        </div>
      </section>

      <SovereignVaultCard />
    </div>
  );
}
