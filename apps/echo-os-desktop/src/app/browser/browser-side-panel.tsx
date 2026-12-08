import { useBrowserStore } from "@/components/browser/browser-store";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";
import {
  ClockIcon,
  CopyIcon,
  GlobeIcon,
  MenuIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { isWindows } from "./use-browser-shell-effects";

export function BrowserSidePanel({
  open,
  pinned,
  onMouseEnter,
  onMouseLeave,
}: {
  open: boolean;
  pinned: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  const { t } = useI18n();
  const {
    state,
    activeTab,
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    history,
    bookmarks,
  } = useBrowserStore();
  const [query, setQuery] = useState("");
  const [copiedField, setCopiedField] = useState<"url" | "title" | null>(null);
  const [panelMode, setPanelMode] = useState<"tabs" | "history" | "bookmarks">(
    "tabs",
  );
  const filteredTabs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return state.tabs;
    return state.tabs.filter((tab) =>
      `${tab.title} ${tab.url}`.toLowerCase().includes(needle),
    );
  }, [query, state.tabs]);
  const filteredHistory = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const items = history.slice(0, 30);
    if (!needle) return items;
    return items.filter((item) =>
      `${item.title} ${item.url}`.toLowerCase().includes(needle),
    );
  }, [history, query]);
  const filteredClosedTabs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const items = state.closedTabs.slice(0, 10);
    if (!needle) return items;
    return items.filter((item) =>
      `${item.title} ${item.url}`.toLowerCase().includes(needle),
    );
  }, [query, state.closedTabs]);
  const filteredBookmarks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return bookmarks;
    return bookmarks.filter((item) =>
      `${item.title} ${item.url}`.toLowerCase().includes(needle),
    );
  }, [bookmarks, query]);
  const panelCounts = {
    tabs: state.tabs.length,
    history: history.length + state.closedTabs.length,
    bookmarks: bookmarks.length,
  };
  const visibleItems =
    panelMode === "tabs"
      ? filteredTabs.length
      : panelMode === "history"
        ? filteredHistory.length + filteredClosedTabs.length
        : filteredBookmarks.length;
  const emptyLabel =
    query.trim().length > 0
      ? t.browser.empty.noMatch
      : panelMode === "tabs"
        ? t.browser.empty.noTabs
        : panelMode === "history"
          ? t.browser.empty.noRecent
          : t.browser.empty.noFavorites;
  const activeTabLabel =
    activeTab?.title || activeTab?.url || t.browser.defaultTabTitle;
  const activeTabUrl = activeTab?.url ?? "";
  const canCopyActiveUrl =
    activeTabUrl.length > 0 && !activeTabUrl.startsWith("echo:");

  const copyText = useCallback(async (text: string, field: "url" | "title") => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1200);
    } catch (e) {
      swallow(e);
    }
  }, []);

  const closeOtherTabs = useCallback(() => {
    if (!activeTab) return;
    state.tabs
      .filter((tab) => tab.id !== activeTab.id)
      .forEach((tab) => closeTab(tab.id));
  }, [activeTab, closeTab, state.tabs]);

  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        "absolute right-3 top-[6.75rem] z-[40] hidden h-[calc(100%-7.5rem)] w-[280px] flex-col rounded-2xl bg-popover px-3 py-3 text-popover-foreground shadow-lg transition-[opacity,transform] duration-fast md:flex",
        open ? "pointer-events-auto" : "pointer-events-none",
      )}
      style={{
        opacity: open ? 1 : 0,
        transform: open ? "translateY(0)" : "translateY(-8px)",
      }}
    >
      <div
        className="flex h-11 w-full items-center gap-2 rounded-xl px-1"
        style={
          {
            WebkitAppRegion: "no-drag",
          } as React.CSSProperties
        }
      >
        <div className="grid size-7 place-items-center bg-muted text-foreground">
          <MenuIcon className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{t.browser.pageTitle}</div>
          <div className="text-mini text-muted-foreground">
            {t.browser.pageSubtitle(pinned)}
          </div>
        </div>
      </div>

      <div className="mt-4 flex h-9 items-center gap-2 rounded-full bg-muted px-3 text-xs text-muted-foreground">
        <SearchIcon className="size-4 shrink-0" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t.browser.searchPlaceholder}
          aria-label={t.browser.searchPlaceholder}
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
        />
      </div>

      {activeTab && (
        <div className="mt-3 rounded-2xl bg-card p-2.5">
          <div className="flex items-start gap-2">
            {activeTab.favicon ? (
              <img
                src={activeTab.favicon}
                alt=""
                className="mt-0.5 size-4 shrink-0 rounded-sm"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            ) : (
              <GlobeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-foreground">
                {activeTabLabel}
              </div>
              <div className="mt-0.5 truncate text-mini text-muted-foreground">
                {activeTabUrl}
              </div>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!canCopyActiveUrl}
              onClick={() => copyText(activeTabUrl, "url")}
              className="flex h-8 items-center justify-center gap-1.5 rounded-lg bg-muted/60 px-2 text-mini font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <CopyIcon className="size-3.5" />
              {copiedField === "url"
                ? t.browser.copy.copied
                : t.browser.copy.link}
            </button>
            <button
              type="button"
              onClick={() => copyText(activeTabLabel, "title")}
              className="flex h-8 items-center justify-center gap-1.5 rounded-lg bg-muted/60 px-2 text-mini font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <CopyIcon className="size-3.5" />
              {copiedField === "title"
                ? t.browser.copy.copied
                : t.browser.copy.title}
            </button>
            <button
              type="button"
              onClick={() => openTab(activeTabUrl)}
              className="flex h-8 items-center justify-center gap-1.5 rounded-lg bg-muted/60 px-2 text-mini font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <PlusIcon className="size-3.5" />
              {t.browser.copy.tabMenuItem}
            </button>
            <button
              type="button"
              disabled={state.tabs.length <= 1}
              onClick={closeOtherTabs}
              className="flex h-8 items-center justify-center gap-1.5 rounded-lg bg-muted/60 px-2 text-mini font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <XIcon className="size-3.5" />
              {t.browser.menu.closeOtherTabs}
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 grid grid-cols-3 rounded-xl bg-muted p-1 text-mini font-medium text-muted-foreground">
        {[
          { id: "tabs", label: t.browser.tabs.label, icon: MenuIcon },
          { id: "history", label: t.browser.tabs.recent, icon: ClockIcon },
          { id: "bookmarks", label: t.browser.tabs.favorites, icon: StarIcon },
        ].map((item) => {
          const Icon = item.icon;
          const active = panelMode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                setPanelMode(item.id as "tabs" | "history" | "bookmarks")
              }
              className={cn(
                "flex h-8 items-center justify-center gap-1 rounded-lg transition-colors",
                active
                  ? "bg-background text-foreground shadow-[var(--shadow-xs)]"
                  : "hover:bg-background/60 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              <span>{item.label}</span>
              <span className="text-micro text-muted-foreground">
                {panelCounts[item.id as keyof typeof panelCounts]}
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => openTab()}
        className="mt-3 flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-foreground transition-colors hover:bg-background/70"
      >
        <PlusIcon className="size-4" />
        {t.browser.newTab}
      </button>

      <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
        {panelMode === "tabs" &&
          filteredTabs.map((tab) => {
            const active = tab.id === state.activeId;
            return (
              <div
                key={tab.id}
                role="button"
                tabIndex={0}
                onClick={() => activateTab(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    activateTab(tab.id);
                  }
                }}
                className={cn(
                  "group flex h-10 cursor-pointer items-center gap-2 rounded-xl px-2.5 text-sm transition-colors",
                  active
                    ? "bg-background text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border-default"
                    : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                )}
                title={tab.title || tab.url}
              >
                {tab.favicon ? (
                  <img
                    src={tab.favicon}
                    alt=""
                    className="size-4 shrink-0 rounded-sm"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                ) : (
                  <GlobeIcon className="size-4 shrink-0 opacity-70" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {tab.title || tab.url}
                </span>
                {tab.device !== "desktop" && (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-micro uppercase text-muted-foreground">
                    {tab.device}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-foreground/10 hover:text-foreground group-hover:opacity-100 data-[active=true]:opacity-100"
                  data-active={active}
                  title={t.browser.closeTab}
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            );
          })}
        {panelMode === "history" && filteredClosedTabs.length > 0 && (
          <div className="mb-2 rounded-xl bg-muted/45 p-1.5">
            <div className="flex items-center justify-between px-1.5 pb-1 text-micro font-semibold text-muted-foreground">
              <span>最近关闭</span>
              <span>{isWindows() ? "Ctrl+Shift+T" : "⌘⇧T"}</span>
            </div>
            {filteredClosedTabs.map((item) => (
              <button
                key={`closed-${item.id}-${item.closedAt}`}
                type="button"
                onClick={() => restoreClosedTab(item.id)}
                className="flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-background/70"
                title={`恢复 ${item.title || item.url}`}
              >
                <RefreshCwIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {item.title || item.url}
                  </span>
                  <span className="block truncate text-micro text-muted-foreground">
                    {item.url}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        {panelMode === "history" &&
          filteredHistory.map((item) => (
            <button
              key={`${item.url}-${item.visitedAt}`}
              type="button"
              onClick={() => openTab(item.url)}
              className="group flex h-11 w-full items-center gap-2 rounded-xl px-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
              title={item.title || item.url}
            >
              {item.favicon ? (
                <img
                  src={item.favicon}
                  alt=""
                  className="size-4 shrink-0 rounded-sm"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <ClockIcon className="size-4 shrink-0 opacity-70" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">
                  {item.title || item.url}
                </span>
                <span className="block truncate text-mini">{item.url}</span>
              </span>
            </button>
          ))}
        {panelMode === "bookmarks" &&
          filteredBookmarks.map((item) => (
            <button
              key={item.url}
              type="button"
              onClick={() => openTab(item.url)}
              className="group flex h-11 w-full items-center gap-2 rounded-xl px-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-background/60 hover:text-foreground"
              title={item.title || item.url}
            >
              {item.favicon ? (
                <img
                  src={item.favicon}
                  alt=""
                  className="size-4 shrink-0 rounded-sm"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <StarIcon className="size-4 shrink-0 text-warning" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">
                  {item.title || item.url}
                </span>
                <span className="block truncate text-mini">{item.url}</span>
              </span>
            </button>
          ))}
        {visibleItems === 0 && (
          <div className="px-3 py-8 text-center text-xs text-muted-foreground">
            {emptyLabel}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => openTab()}
        className="mt-3 flex h-10 items-center justify-center gap-2 rounded-xl bg-muted text-sm font-medium text-foreground"
      >
        <PlusIcon className="size-4" />
        {t.browser.newTabPage}
      </button>
    </div>
  );
}
