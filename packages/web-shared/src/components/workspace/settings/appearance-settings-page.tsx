import { MonitorSmartphoneIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import {
  useCallback,
  useMemo,
  useRef,
  type ComponentType,
  type PointerEvent,
  type SVGProps,
} from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { CompanionSettingsCard } from "@/components/companion/companion-settings-card";
import { MobileCompanionCard } from "./mobile-companion-card";
import { RemoteAccessWizard } from "./remote-access-wizard";
import { SurfaceBackgroundPicker } from "@/components/workspace/appearance/surface-background-picker";
import { ThemePalettePicker } from "@/components/workspace/appearance/theme-palette-picker";
import { WallpaperGallery } from "@/components/workspace/appearance/wallpaper-gallery";
import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { companionCopy } from "@/core/i18n/locales/companion";
import { isLocale, type Locale } from "@/core/i18n/locale";
import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";
import {
  useAppearance,
  type CornerScale,
  type Density,
  type Palette,
} from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";

import { SettingsSection } from "./settings-section";

const LANGUAGE_OPTIONS = [
  { value: "en-US", label: "English" },
  { value: "zh-CN", label: "简体中文" },
  { value: "ja-JP", label: "日本語" },
  { value: "ko-KR", label: "한국어" },
] satisfies { value: Locale; label: string }[];

export default function AppearanceSettingsPage() {
  const { t, locale, changeLocale } = useI18n();
  const themeCopy = getAppearanceThemeCopy(locale);
  const petCopy = companionCopy(locale);
  const generalCopy = settingsPagesCopy(locale).general;
  const { theme, setTheme, systemTheme } = useTheme();
  const currentTheme = (theme ?? "system") as "system" | "light" | "dark";
  const {
    cornerScale,
    density,
    palette,
    surfaceBackground,
    backdropSoftness,
    wallpaperId,
    customWallpaper,
    setCornerScale,
    setDensity,
    setPalette,
    setSurfaceBackground,
    setBackdropSoftness,
    setWallpaperId,
    saveCustomWallpaper,
    clearCustomWallpaper,
  } = useAppearance();

  const themeOptions = useMemo(
    () => [
      {
        id: "system",
        label: t.settings.appearance.system,
        description: t.settings.appearance.systemDescription,
        icon: MonitorSmartphoneIcon,
      },
      {
        id: "light",
        label: t.settings.appearance.light,
        description: t.settings.appearance.lightDescription,
        icon: SunIcon,
      },
      {
        id: "dark",
        label: t.settings.appearance.dark,
        description: t.settings.appearance.darkDescription,
        icon: MoonIcon,
      },
    ],
    [
      t.settings.appearance.dark,
      t.settings.appearance.darkDescription,
      t.settings.appearance.light,
      t.settings.appearance.lightDescription,
      t.settings.appearance.system,
      t.settings.appearance.systemDescription,
    ],
  );

  return (
    <section aria-labelledby="settings-general-title" className="space-y-6">
      <header className="space-y-1.5">
        <h2
          id="settings-general-title"
          className="text-lg font-semibold tracking-tight"
        >
          {t.settings.sections.general}
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          {generalCopy.description}
        </p>
      </header>

      <SettingsSection
        title={t.settings.appearance.themeTitle}
        description={t.settings.appearance.themeDescription}
      >
        <div className="grid grid-cols-3 gap-2">
          {themeOptions.map((option) => (
            <ThemePreviewCard
              key={option.id}
              icon={option.icon}
              label={option.label}
              description={option.description}
              active={currentTheme === option.id}
              mode={option.id as "system" | "light" | "dark"}
              palette={palette}
              systemTheme={systemTheme}
              onSelect={(value) => setTheme(value)}
            />
          ))}
        </div>
      </SettingsSection>

      <Separator className="my-1" />

      <SettingsSection
        title={themeCopy.paletteSectionTitle}
        description={themeCopy.paletteSectionDesc}
      >
        <ThemePalettePicker value={palette} onChange={setPalette} />
      </SettingsSection>

      <Separator className="my-1" />

      <SettingsSection
        title={themeCopy.surfaceSectionTitle}
        description={themeCopy.surfaceSectionDesc}
      >
        <div className="space-y-4">
          <SurfaceBackgroundPicker
            surfaceBackground={surfaceBackground}
            backdropSoftness={backdropSoftness}
            onSurfaceBackgroundChange={setSurfaceBackground}
            onBackdropSoftnessChange={setBackdropSoftness}
          />
          <div className="space-y-2 pt-1">
            <h3 className="text-xs font-medium text-muted-foreground">
              {themeCopy.wallpaperSectionTitle}
            </h3>
            <WallpaperGallery
              wallpaperId={wallpaperId}
              customWallpaper={customWallpaper}
              onSelectWallpaper={setWallpaperId}
              onSaveCustomWallpaper={saveCustomWallpaper}
              onClearCustomWallpaper={clearCustomWallpaper}
            />
          </div>
        </div>
      </SettingsSection>

      <Separator className="my-1" />

      <SettingsSection
        title={petCopy.settingsTitle}
        description={petCopy.settingsDesc}
      >
        <div className="space-y-4">
          <CompanionSettingsCard hideHeader />
          <MobileCompanionCard />
          <RemoteAccessWizard />
        </div>
      </SettingsSection>

      <Separator className="my-1" />

      {/* Language remains a general application preference. Conversation
          density now has its own destination in Settings. */}
      <div className="divide-y">
        <SettingRow
          title={t.settings.appearance.languageTitle}
          description={t.settings.appearance.languageDescription}
        >
          <Select
            value={locale}
            onValueChange={(value) => {
              if (isLocale(value)) {
                changeLocale(value);
              }
            }}
          >
            <SelectTrigger
              aria-label={t.settings.appearance.languageTitle}
              className="w-full sm:w-[200px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGE_OPTIONS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </div>

      <Separator />

      {/* Stack both step sliders in one column so 5-step labels never cramp. */}
      <div className="grid grid-cols-1 gap-6">
        <SettingsSection
          title={t.settings.appearance.cornerRadiusTitle}
          description={t.settings.appearance.cornerRadiusDescription}
        >
          <AppearanceStepSlider<CornerScale>
            label={t.settings.appearance.cornerRadiusTitle}
            value={cornerScale}
            onChange={setCornerScale}
            showHeader={false}
            options={[
              {
                value: 0.5,
                label: t.settings.appearance.cornerCrisp,
                preview: "0.25rem",
              },
              {
                value: 0.75,
                label: t.settings.appearance.cornerSoft,
                preview: "0.375rem",
              },
              {
                value: 1,
                label: t.settings.appearance.cornerDefault,
                preview: "0.5rem",
              },
              {
                value: 1.25,
                label: t.settings.appearance.cornerRound,
                preview: "0.625rem",
              },
              {
                value: 1.5,
                label: t.settings.appearance.cornerPill,
                preview: "0.75rem",
              },
            ]}
          />
        </SettingsSection>

        <SettingsSection
          title={t.settings.appearance.uiDensityTitle}
          description={t.settings.appearance.uiDensityDescription}
        >
          <AppearanceStepSlider<Density>
            label={t.settings.appearance.uiDensityTitle}
            value={density}
            onChange={setDensity}
            showHeader={false}
            options={[
              {
                value: "relaxed",
                label: t.settings.appearance.densityRelaxed,
                preview: "16px",
              },
              {
                value: "comfortable",
                label: t.settings.appearance.densityComfortable,
                preview: "15px",
              },
              {
                value: "compact",
                label: t.settings.appearance.densityCompact,
                preview: "14px",
              },
              {
                value: "dense",
                label: t.settings.appearance.densityDense,
                preview: "13px",
              },
              {
                value: "ultradense",
                label: t.settings.appearance.densityUltraDense,
                preview: "12.5px",
              },
            ]}
          />
        </SettingsSection>
      </div>
    </section>
  );
}

/** One-line setting: label + description on the left, control on the right. */
function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-medium">{title}</div>
        <p className="text-ui-caption leading-snug text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

type AppearanceStepValue = string | number;

type AppearanceStepOption<TValue extends AppearanceStepValue> = {
  value: TValue;
  label: string;
  description?: string;
  preview?: string;
};

function AppearanceStepSlider<TValue extends AppearanceStepValue>({
  label,
  onChange,
  options,
  showHeader = true,
  value,
}: {
  label: string;
  onChange: (value: TValue) => void;
  options: AppearanceStepOption<TValue>[];
  showHeader?: boolean;
  value: TValue;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const fallbackOption: AppearanceStepOption<TValue> = {
    value,
    label,
    description: "",
  };
  const active = options[activeIndex] ?? options[0] ?? fallbackOption;
  const activeDetail = active.description ?? active.preview ?? "";
  const progress =
    options.length > 1 ? (activeIndex / (options.length - 1)) * 100 : 0;
  const trackRef = useRef<HTMLDivElement>(null);
  const updateFromIndex = useCallback(
    (index: number) => {
      const next = options[index];
      if (next) onChange(next.value);
    },
    [onChange, options],
  );
  const updateFromInputValue = (rawValue: string) => {
    updateFromIndex(Number(rawValue));
  };
  const updateFromPointer = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const track = trackRef.current;
      if (!track || options.length < 1) return;

      const rect = track.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - rect.left) / rect.width),
      );
      updateFromIndex(Math.round(ratio * (options.length - 1)));
    },
    [options, updateFromIndex],
  );

  return (
    <div className="rounded-lg border bg-muted/20 px-4 py-3">
      {showHeader ? (
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <div className="text-sm font-medium">{label}</div>
            {activeDetail ? (
              <div className="mt-1 text-ui-caption text-muted-foreground">
                {activeDetail}
              </div>
            ) : null}
          </div>
          <div className="rounded-full border bg-background/75 px-2.5 py-1 text-ui-caption font-medium shadow-[var(--shadow-xs)]">
            <span>{active.label}</span>
            {active.preview ? (
              <span className="ml-1 text-muted-foreground">
                {active.preview}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
      <div
        className="relative px-1"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          updateFromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) updateFromPointer(event);
        }}
        ref={trackRef}
      >
        <input
          aria-label={label}
          className="octo-appearance-step-slider"
          aria-valuetext={[active.label, activeDetail]
            .filter(Boolean)
            .join(": ")}
          max={options.length - 1}
          min={0}
          onChange={(event) => updateFromInputValue(event.currentTarget.value)}
          onInput={(event) => updateFromInputValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Home") {
              event.preventDefault();
              updateFromIndex(0);
            }
            if (event.key === "End") {
              event.preventDefault();
              updateFromIndex(options.length - 1);
            }
            if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
              event.preventDefault();
              updateFromIndex(Math.max(0, activeIndex - 1));
            }
            if (event.key === "ArrowRight" || event.key === "ArrowUp") {
              event.preventDefault();
              updateFromIndex(Math.min(options.length - 1, activeIndex + 1));
            }
          }}
          step={1}
          style={{
            background: `linear-gradient(90deg, color-mix(in oklab, var(--primary) 72%, white 18%) 0 ${progress}%, color-mix(in oklab, var(--muted) 72%, transparent) ${progress}% 100%)`,
          }}
          type="range"
          value={activeIndex}
        />
        <div className="pointer-events-none absolute inset-x-1 top-1/2 flex -translate-y-1/2 justify-between">
          {options.map((option, index) => (
            <span
              aria-hidden="true"
              className={cn(
                "size-2.5 rounded-full border border-background shadow-[var(--shadow-xs)]",
                index <= activeIndex ? "bg-primary" : "bg-muted-foreground/30",
              )}
              key={option.value}
            />
          ))}
        </div>
      </div>
      <div
        className="mt-2 grid gap-1 text-ui-caption"
        style={{
          gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
        }}
      >
        {options.map((option, index) => (
          <button
            aria-pressed={index === activeIndex}
            className={cn(
              "min-w-0 rounded-md px-1 py-1 text-center leading-none transition-colors",
              index === activeIndex
                ? "bg-primary/12 text-primary"
                : "text-muted-foreground hover:bg-muted/55 hover:text-foreground",
            )}
            key={option.value}
            onClick={() => updateFromIndex(index)}
            type="button"
          >
            <span className="block truncate">{option.label}</span>
            {option.preview ? (
              <span className="mt-0.5 block truncate text-ui-caption font-normal text-muted-foreground">
                {option.preview}
              </span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

function ThemePreviewCard({
  icon: Icon,
  label,
  description,
  active,
  mode,
  palette,
  systemTheme,
  onSelect,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  description: string;
  active: boolean;
  mode: "system" | "light" | "dark";
  palette: Palette;
  systemTheme?: string;
  onSelect: (mode: "system" | "light" | "dark") => void;
}) {
  const previewMode =
    mode === "system" ? (systemTheme === "dark" ? "dark" : "light") : mode;
  // The miniature renders in the ECHO theme + active palette it previews.
  const previewTheme = previewMode === "dark" ? "graphite" : "snow";
  const activeDotClass = "bg-primary";
  return (
    <button
      type="button"
      onClick={() => onSelect(mode)}
      aria-pressed={active}
      className={cn(
        "group flex h-full min-w-0 flex-col gap-3 rounded-xl border border-transparent p-2 text-left transition-colors sm:p-3",
        active
          ? "border-primary/35 bg-primary/5"
          : "hover:border-border/70 hover:bg-muted/40",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 sm:items-start sm:gap-3">
        <div className="hidden py-0.5 text-muted-foreground sm:block">
          <Icon className="size-4" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="truncate text-ui-caption font-semibold leading-none sm:text-sm">
            {label}
          </div>
          <p className="hidden text-ui-caption leading-snug text-muted-foreground sm:block">
            {description}
          </p>
        </div>
      </div>
      <div
        data-echo-theme={previewTheme}
        data-theme={palette !== "echo" ? palette : undefined}
        className="relative aspect-[4/3] overflow-hidden rounded-md border border-border bg-background text-ui-caption text-foreground transition-colors sm:aspect-auto sm:rounded-lg"
      >
        <div className="flex items-center gap-1 border-b border-border bg-sidebar px-1.5 py-1.5 sm:gap-2 sm:px-3 sm:py-2">
          <div className={cn("h-2 w-2 rounded-full", activeDotClass)} />
          <div className="h-2 w-10 rounded-md bg-current/20" />
          <div className="h-2 w-6 rounded-md bg-current/15" />
        </div>
        <div className="grid h-full grid-cols-[18px_minmax(0,1fr)] sm:grid-cols-[32px_minmax(0,1fr)]">
          <div className="flex min-h-12 flex-col gap-1 border-r border-border bg-sidebar px-1 py-1.5 sm:min-h-[72px] sm:gap-1.5 sm:px-2 sm:py-2">
            <div
              className={cn("size-2 rounded-full sm:size-3", activeDotClass)}
            />
            <div className="h-2 w-4 rounded-full bg-current/18" />
            <div className="h-2 w-4 rounded-full bg-current/14" />
            <div className="mt-auto h-2 w-4 rounded-full bg-current/12" />
          </div>
          <div className="grid grid-cols-1 gap-1 bg-background p-1.5 sm:grid-cols-[1fr_76px] sm:gap-2 sm:px-2.5 sm:py-2.5">
            <div className="space-y-2">
              <div className="h-2.5 w-3/4 rounded-md bg-current/15" />
              <div className="h-2.5 w-1/2 rounded-md bg-current/10" />
              <div className="h-6 rounded-md border border-border bg-card sm:h-9 sm:rounded-lg" />
            </div>
            <div className="hidden space-y-2 sm:block">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-current/10" />
                <div className="space-y-2">
                  <div className="h-2 w-10 rounded-md bg-current/15" />
                  <div className="h-2 w-7 rounded-md bg-current/10" />
                </div>
              </div>
              <div className="flex flex-col gap-1 rounded-lg border border-dashed border-border p-2">
                <div className="h-2 w-3/5 rounded-md bg-current/15" />
                <div className="h-2 w-2/5 rounded-md bg-current/10" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </button>
  );
}
