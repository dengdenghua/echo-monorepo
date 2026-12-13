import {
  ArrowUpRightIcon,
  MonitorSmartphoneIcon,
  MoonIcon,
  PaletteIcon,
  SunIcon,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { useI18n } from "@/core/i18n/hooks";
import {
  APPEARANCE_QUICK_DIALOG_EVENT,
  useAppearance,
} from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

import { SurfaceBackgroundPicker } from "./surface-background-picker";
import { ThemePalettePicker } from "./theme-palette-picker";
import { WallpaperGallery } from "./wallpaper-gallery";

export function AppearanceQuickDialog({
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = controlledOnOpenChange ?? setUncontrolledOpen;

  const { locale } = useI18n();
  const copy = getAppearanceThemeCopy(locale);
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const currentScheme = theme ?? "system";

  const {
    palette,
    surfaceBackground,
    backdropSoftness,
    wallpaperId,
    customWallpaper,
    setPalette,
    setSurfaceBackground,
    setBackdropSoftness,
    setWallpaperId,
    saveCustomWallpaper,
    clearCustomWallpaper,
  } = useAppearance();

  useEffect(() => {
    const onOpenEvent = () => {
      if (controlledOnOpenChange) controlledOnOpenChange(true);
      else setUncontrolledOpen(true);
    };
    window.addEventListener(APPEARANCE_QUICK_DIALOG_EVENT, onOpenEvent);
    return () =>
      window.removeEventListener(APPEARANCE_QUICK_DIALOG_EVENT, onOpenEvent);
  }, [controlledOnOpenChange]);

  const schemeOptions = [
    { id: "system", label: copy.systemMode, icon: MonitorSmartphoneIcon },
    { id: "light", label: copy.lightMode, icon: SunIcon },
    { id: "dark", label: copy.darkMode, icon: MoonIcon },
  ] as const;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-testid="appearance-quick-dialog"
        className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-[540px]"
      >
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <PaletteIcon className="size-4 text-primary" />
            {copy.quickDialogTitle}
          </DialogTitle>
          <DialogDescription>{copy.quickDialogDesc}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {copy.colorSchemeLabel}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {schemeOptions.map(({ id, label, icon: Icon }) => {
                const active = currentScheme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`quick-scheme-${id}`}
                    aria-pressed={active}
                    onClick={() => setTheme(id)}
                    className={cn(
                      "flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card/60 text-foreground hover:bg-muted",
                    )}
                  >
                    <Icon className="size-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {copy.paletteSectionTitle}
            </h3>
            <ThemePalettePicker value={palette} onChange={setPalette} compact />
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {copy.surfaceSectionTitle}
            </h3>
            <SurfaceBackgroundPicker
              surfaceBackground={surfaceBackground}
              backdropSoftness={backdropSoftness}
              onSurfaceBackgroundChange={setSurfaceBackground}
              onBackdropSoftnessChange={setBackdropSoftness}
              compact
            />
          </section>

          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {copy.wallpaperSectionTitle}
            </h3>
            <WallpaperGallery
              wallpaperId={wallpaperId}
              customWallpaper={customWallpaper}
              onSelectWallpaper={setWallpaperId}
              onSaveCustomWallpaper={saveCustomWallpaper}
              onClearCustomWallpaper={clearCustomWallpaper}
              compact
            />
          </section>
        </div>

        <div className="shrink-0 border-t border-border pt-3">
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={() => {
              setOpen(false);
              void navigate(
                preserveWorkbenchPresentation(
                  "/workspace/settings?section=appearance",
                  location.search,
                ),
              );
            }}
          >
            <span>{copy.openFullSettings}</span>
            <ArrowUpRightIcon className="size-3.5" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
