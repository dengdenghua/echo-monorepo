/** Side rail, search bar, date/app-group drawer, and recent visits card extracted from ``browser-home.tsx``. */

import {
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  CirclePlusIcon,
  Clock3Icon,
  CompassIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import type {
  Dispatch,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
  SetStateAction,
} from "react";
import { X } from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import type { SearchEngine } from "../search-engines";
import {
  DESKTOP_SIDE_NAV,
  type BrowserDesktopApp,
  type DesktopAppGroupId,
  type DesktopPanelId,
} from "./catalog";
import { DesktopAppLogo, SearchEngineLogo } from "./logos";

export function DesktopSideRail({
  compactDesktop,
  mobileDesktop,
  activePanel,
  editMode,
  sideNavLabelMap,
  onFocusSearch,
  onOpenApp,
  onSelectPanel,
}: {
  compactDesktop: boolean;
  mobileDesktop: boolean;
  activePanel: DesktopPanelId;
  editMode: boolean;
  sideNavLabelMap: Record<string, string>;
  onFocusSearch: () => void;
  onOpenApp: (url: string) => void;
  onSelectPanel: (panel: DesktopPanelId) => void;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;

  return (
    <div
      data-testid="desktop-side-rail"
      className={cn(
        "absolute left-3 top-5 z-10 flex h-[calc(100%-2.5rem)] w-10 flex-col items-center rounded-2xl py-2.5 liquid-glass transition-[transform,opacity] duration-200 ease-out",
        !compactDesktop &&
          activePanel === "home" &&
          !editMode &&
          "-translate-x-[42px] opacity-65 after:pointer-events-none after:absolute after:right-1 after:top-1/2 after:h-10 after:w-1 after:-translate-y-1/2 after:rounded-full after:bg-foreground/30 after:content-[''] hover:translate-x-0 hover:opacity-100 hover:after:opacity-0 focus-within:translate-x-0 focus-within:opacity-100 focus-within:after:opacity-0",
        compactDesktop && "left-2 top-4 h-[calc(100%-2rem)]",
        mobileDesktop && "left-1.5 w-9",
      )}
    >
      <button
        type="button"
        onClick={onFocusSearch}
        className={cn(
          "grid size-8 place-items-center rounded-xl text-foreground/80 transition-colors hover:bg-white/12 hover:text-foreground",
          activePanel === "home" && "bg-white/15 text-primary",
        )}
        title={wt.navHome}
      >
        <BotIcon className="size-[18px]" />
      </button>
      <button
        type="button"
        onClick={() => onOpenApp("echo://workspace/community")}
        className="mt-1 grid size-8 place-items-center rounded-xl text-foreground/60 transition-colors hover:bg-white/12 hover:text-foreground"
        title={t.sidebar.navCommunity}
      >
        <CompassIcon className="size-[18px]" />
      </button>
      <div className="mt-4 flex flex-col gap-1">
        {DESKTOP_SIDE_NAV.map((item) => {
          const Icon = item.icon;
          const selected = activePanel === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPanel(item.id)}
              className={cn(
                "grid size-8 place-items-center rounded-xl text-foreground/60 transition-colors hover:bg-white/12 hover:text-foreground",
                selected && "bg-white/15 text-primary",
              )}
              title={sideNavLabelMap[item.id]}
            >
              <Icon className="size-[18px]" />
            </button>
          );
        })}
      </div>
      <div className="mt-auto flex flex-col gap-1">
        <button
          type="button"
          onClick={() => onSelectPanel("add")}
          className={cn(
            "grid size-8 place-items-center rounded-xl text-foreground/60 transition-colors hover:bg-white/12 hover:text-foreground",
            activePanel === "add" && "bg-white/15 text-primary",
          )}
          title={wt.addTitle}
        >
          <CirclePlusIcon className="size-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => onSelectPanel("settings")}
          className={cn(
            "grid size-8 place-items-center rounded-xl text-foreground/60 transition-colors hover:bg-white/12 hover:text-foreground",
            activePanel === "settings" && "bg-white/15 text-primary",
          )}
          title={wt.settingsTitle}
        >
          <SettingsIcon className="size-[18px]" />
        </button>
      </div>
    </div>
  );
}

export function DesktopSearchBox({
  enginePickerRef,
  searchInputRef,
  compactDesktop,
  tabletDesktop,
  mobileDesktop,
  enginePickerOpen,
  setEnginePickerOpen,
  selectedEngine,
  setSelectedEngine,
  selectedSearchEngine,
  engines,
  query,
  setQuery,
  onSearchKey,
}: {
  enginePickerRef: RefObject<HTMLDivElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  compactDesktop: boolean;
  tabletDesktop: boolean;
  mobileDesktop: boolean;
  enginePickerOpen: boolean;
  setEnginePickerOpen: Dispatch<SetStateAction<boolean>>;
  selectedEngine: number;
  setSelectedEngine: Dispatch<SetStateAction<number>>;
  selectedSearchEngine: SearchEngine;
  engines: SearchEngine[];
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  onSearchKey: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;
  const bt = t.browserHome;

  return (
    <div
      ref={enginePickerRef}
      className={cn(
        "relative mx-auto w-full max-w-[720px]",
        compactDesktop && "max-w-none",
        tabletDesktop && "max-w-[760px]",
      )}
    >
      <div
        className={cn(
          "flex h-12 items-center gap-2 rounded-2xl px-3 text-muted-foreground liquid-glass-subtle",
          mobileDesktop && "h-11 rounded-xl px-2.5",
        )}
      >
        <button
          type="button"
          onClick={() => setEnginePickerOpen((value) => !value)}
          aria-haspopup="menu"
          aria-expanded={enginePickerOpen}
          title={bt.switchSearchEngine}
          className={cn(
            "group flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 transition-colors hover:bg-foreground/5",
            mobileDesktop && "h-7 px-1",
          )}
        >
          <SearchEngineLogo engine={selectedSearchEngine} className="size-5" />
          <ChevronDownIcon
            className={cn(
              "size-3 text-muted-foreground transition-transform group-hover:text-muted-foreground",
              enginePickerOpen && "rotate-180 text-foreground",
            )}
          />
        </button>
        <div className="h-4 w-px bg-white/20" />
        <SearchIcon className="size-4 shrink-0 text-muted-foreground/80" />
        <input
          ref={searchInputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKey}
          placeholder={wt.searchPlaceholderFormat(
            selectedSearchEngine?.name ?? wt.searchEngineFallback,
          )}
          className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>

      {enginePickerOpen && (
        <div
          role="menu"
          className={cn(
            "absolute left-1 top-[calc(100%+8px)] z-30 w-52 rounded-2xl p-1.5 text-foreground liquid-glass",
          )}
        >
          {engines.map((engine, index) => {
            const isSelected = selectedEngine === index;
            return (
              <button
                key={engine.name}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={() => {
                  setSelectedEngine(index);
                  setEnginePickerOpen(false);
                  searchInputRef.current?.focus();
                }}
                className={cn(
                  "flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-sm font-medium transition-colors",
                  isSelected ? "bg-white/15 text-primary" : "hover:bg-white/10",
                )}
              >
                <SearchEngineLogo engine={engine} className="size-5" />
                <span className="min-w-0 flex-1 truncate">{engine.name}</span>
                {isSelected && <CheckIcon className="size-4" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DesktopDateAndAppGroups({
  compactDesktop,
  tabletDesktop,
  mobileDesktop,
  day,
  week,
  month,
  desktopAppGroups,
  openAppGroupId,
  setOpenAppGroupId,
  getAppName,
  getAppDesc,
  onOpenApp,
}: {
  compactDesktop: boolean;
  tabletDesktop: boolean;
  mobileDesktop: boolean;
  day: string;
  week: string | undefined;
  month: string;
  desktopAppGroups: Array<{
    id: DesktopAppGroupId;
    title: string;
    subtitle: string;
    apps: BrowserDesktopApp[];
  }>;
  openAppGroupId: DesktopAppGroupId | null;
  setOpenAppGroupId: Dispatch<SetStateAction<DesktopAppGroupId | null>>;
  getAppName: (name: string) => string;
  getAppDesc: (desc: string) => string;
  onOpenApp: (url: string) => void;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;
  const bt = t.browserHome;

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-7",
        compactDesktop && "gap-5",
        tabletDesktop && "justify-start",
      )}
    >
      <div className="text-center">
        <div
          className={cn(
            "flex overflow-hidden rounded-2xl text-foreground liquid-glass-subtle",
          )}
        >
          <div
            className={cn(
              "grid w-[72px] place-items-center border-r border-white/20 px-2.5 py-2 text-center",
              mobileDesktop && "w-16 px-2 py-2",
            )}
          >
            <div
              className={cn(
                "text-[28px] font-semibold text-foreground leading-none",
                mobileDesktop && "text-2xl",
              )}
            >
              {day}
            </div>
            <div className="mt-1 text-mini font-medium text-muted-foreground">
              {week}
            </div>
          </div>
          <div
            className={cn(
              "flex min-w-32 flex-col justify-center px-3.5 text-left",
              mobileDesktop && "min-w-28 px-3",
            )}
          >
            <div
              className={cn(
                "text-[14px] font-semibold leading-tight",
                mobileDesktop && "text-sm",
              )}
            >
              {month}
            </div>
            <div className="mt-0.5 text-mini text-muted-foreground">
              {wt.aiBrowserDesktop}
            </div>
          </div>
        </div>
      </div>

      <div className="relative">
        <div
          className={cn(
            "grid grid-cols-2 gap-2.5 p-0.5",
            mobileDesktop && "gap-2",
          )}
        >
          {desktopAppGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              onClick={() =>
                setOpenAppGroupId((current) =>
                  current === group.id ? null : group.id,
                )
              }
              className="group flex min-w-0 flex-col items-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-white/5 focus:outline-none focus:ring-2 focus:ring-primary/30"
              title={`${group.title} · ${group.subtitle}`}
            >
              <span
                className={cn(
                  "grid size-[68px] grid-cols-2 gap-1 rounded-3xl p-1.5 transition liquid-glass-icon",
                  mobileDesktop && "size-16",
                )}
              >
                {group.apps.slice(0, 4).map((app) => (
                  <DesktopAppLogo
                    key={app.url}
                    app={app}
                    className="size-full rounded-lg"
                    iconClassName="size-[80%]"
                  />
                ))}
              </span>
              <span className="w-24 truncate text-[12px] font-semibold text-foreground">
                {group.title}
              </span>
            </button>
          ))}
        </div>
        <div className="mt-1.5 text-center text-mini font-medium text-muted-foreground">
          {bt.commonCategories}
        </div>

        {desktopAppGroups.map((group) =>
          openAppGroupId === group.id ? (
            <div
              key={group.id}
              className={cn(
                "absolute left-1/2 top-[calc(100%+8px)] z-20 w-72 -translate-x-1/2 rounded-2xl p-2.5 text-foreground liquid-glass",
              )}
            >
              <div className="mb-1.5 flex items-center justify-between px-1">
                <div>
                  <div className="text-sm font-semibold">{group.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {group.subtitle}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenAppGroupId(null)}
                  className="grid size-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-foreground/5 hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {group.apps.map((app) => (
                  <button
                    key={app.url}
                    type="button"
                    onClick={() => {
                      setOpenAppGroupId(null);
                      onOpenApp(app.url);
                    }}
                    className="group flex items-center gap-2 rounded-lg p-2 text-left transition hover:bg-foreground/5"
                    title={`${getAppName(app.name)} · ${getAppDesc(app.description)}`}
                  >
                    <DesktopAppLogo app={app} className="size-8 rounded-lg" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {getAppName(app.name)}
                      </span>
                      <span className="block truncate text-mini text-muted-foreground">
                        {getAppDesc(app.description)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

export interface CompactLinkItem {
  url: string;
  title: string;
  favicon?: string;
  meta: string;
}

export function RecentVisitsSection({
  compactDesktop,
  mobileDesktop,
  recentPanelItems,
  renderCompactLink,
}: {
  compactDesktop: boolean;
  mobileDesktop: boolean;
  recentPanelItems: CompactLinkItem[];
  renderCompactLink: (item: CompactLinkItem) => React.ReactNode;
}) {
  const { t } = useI18n();
  const bt = t.browserHome;

  return (
    <section
      className={cn(
        "w-[340px] max-w-[calc(100vw-1rem)] self-end rounded-2xl p-3.5 text-foreground liquid-glass",
        compactDesktop && "w-full self-stretch",
        mobileDesktop && "p-3",
      )}
    >
      <div className="mb-2.5 flex items-center justify-between">
        <div>
          <div className="text-[13px] font-semibold text-foreground">
            {bt.recentVisits}
          </div>
          <div className="text-mini text-muted-foreground">
            {recentPanelItems.length > 0
              ? bt.recentVisitCount(recentPanelItems.length)
              : bt.noRecentVisits}
          </div>
        </div>
        <div
          className={cn(
            "grid size-7 place-items-center rounded-lg text-muted-foreground",
          )}
          title={bt.historyOnly}
        >
          <Clock3Icon className="size-[15px]" />
        </div>
      </div>
      {recentPanelItems.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {recentPanelItems.map(renderCompactLink)}
        </div>
      )}
      {recentPanelItems.length === 0 && (
        <div className="rounded-lg border border-border-subtle/60 px-3 py-4 text-center text-mini text-muted-foreground">
          {bt.noRecentVisits}
        </div>
      )}
    </section>
  );
}

export function renderCompactHistoryItem(
  item: CompactLinkItem,
  onOpen: (url: string) => void,
  fallbackIcon: string,
) {
  return (
    <button
      key={item.url}
      type="button"
      onClick={() => onOpen(item.url)}
      className="group flex min-w-0 items-center gap-2 rounded-xl p-1.5 text-left transition hover:bg-white/10"
      title={item.title}
    >
      <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg liquid-glass-icon">
        {item.favicon || fallbackIcon ? (
          <img
            src={item.favicon || fallbackIcon}
            alt=""
            className="size-[65%] object-contain"
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        ) : (
          <BookOpenIcon className="size-3.5 text-muted-foreground" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-mini font-semibold text-foreground">
          {item.title}
        </span>
        <span className="block truncate text-micro text-muted-foreground/80">
          {item.meta}
        </span>
      </span>
    </button>
  );
}
