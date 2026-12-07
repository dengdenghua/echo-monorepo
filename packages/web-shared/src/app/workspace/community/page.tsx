/**
 * 广场 (the Square): native workspace surface sharing the phone's feed & market,
 * integrated with local bookmarks, unified search, 1-click skill/plugin installation,
 * and Workbench AI Copilot capabilities.
 */

import { RotateCwIcon, SearchIcon, XIcon } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import {
  isPostSaved,
  readSavedPosts,
  toggleSavedPost,
} from "@/components/workspace/square/square-data";
import { SquareInspiration } from "@/components/workspace/square/square-inspiration";
import { SquareMarket } from "@/components/workspace/square/square-market";
import { SquarePostDetail } from "@/components/workspace/square/square-post-detail";
import { SquareProfile } from "@/components/workspace/square/square-profile";
import type { SquarePost } from "@/components/workspace/square/square-types";
import {
  useSquareAgentCapabilities,
  type SquareFeedSort,
} from "@/components/workspace/square/use-square-agent-capabilities";
import { useWorkbenchShellActions } from "@/components/workspace/workbench/workbench-shell-context";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";
import {
  squareCopy,
  type SquareContentKindFilter,
  type SquareMarketKindKey,
  type SquareTopicKey,
} from "@/core/i18n/locales/square";
import { cn } from "@/lib/utils";

type SquareView = "inspiration" | "market";

export default function SquarePage() {
  const { locale } = useI18n();
  const copy = squareCopy(locale);
  const { openAssistant } = useWorkbenchShellActions();
  const [searchParams, setSearchParams] = useSearchParams();
  const view: SquareView =
    searchParams.get("view") === "market" ? "market" : "inspiration";
  const profileId = searchParams.get("profile");
  const profileName = searchParams.get("name") ?? "";

  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [activePost, setActivePost] = useState<SquarePost | null>(null);
  const [savedPosts, setSavedPosts] = useState<SquarePost[]>(() =>
    readSavedPosts(),
  );
  const [topic, setTopic] = useState<SquareTopicKey>("recommend");
  const [sort, setSort] = useState<SquareFeedSort>("latest");
  const [kindFilter, setKindFilter] = useState<SquareContentKindFilter>("all");
  const [marketKind, setMarketKind] = useState<SquareMarketKindKey>("skill");
  const [visiblePosts, setVisiblePosts] = useState<readonly SquarePost[]>([]);

  const handleToggleSave = useCallback((post: SquarePost) => {
    setSavedPosts(toggleSavedPost(post));
  }, []);

  const switchView = useCallback(
    (next: SquareView, nextMarketKind?: SquareMarketKindKey) => {
      setActivePost(null);
      if (nextMarketKind) setMarketKind(nextMarketKind);
      setSearchParams(next === "market" ? { view: "market" } : {}, {
        replace: true,
      });
    },
    [setSearchParams],
  );

  const applySearch = useCallback((nextQuery: string) => {
    setDraft(nextQuery);
    setQuery(nextQuery);
  }, []);

  const triggerRefresh = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  useSquareAgentCapabilities({
    view,
    marketKind,
    query: view === "market" ? draft : query,
    topic,
    sort,
    kindFilter,
    visiblePosts,
    savedPosts,
    switchView,
    applySearch,
    setTopic,
    setSort,
    setKindFilter,
    openPost: setActivePost,
    toggleSave: handleToggleSave,
    triggerRefresh,
  });

  const openAuthor = useCallback(
    (post: SquarePost) => {
      if (!post.author_id) return;
      setActivePost(null);
      setSearchParams(
        { profile: post.author_id, name: post.author },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const closeProfile = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    setQuery(draft.trim());
  };

  const clearSearch = () => {
    setDraft("");
    setQuery("");
  };

  const handleSwitchToMarket = useCallback(
    (nextMarketKind: SquareMarketKindKey, initialFilter?: string) => {
      if (initialFilter !== undefined) {
        setDraft(initialFilter);
        setQuery(initialFilter);
      }
      switchView("market", nextMarketKind);
    },
    [switchView],
  );

  return (
    <WorkspaceContainer>
      <WorkspaceBody className="p-0">
        <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-4 p-4">
          <h1 className="sr-only">{copy.appName}</h1>
          {profileId ? (
            <SquareProfile
              key={profileId}
              userId={profileId}
              fallbackName={profileName}
              copy={copy}
              locale={locale}
              savedPosts={savedPosts}
              onToggleSave={handleToggleSave}
              onBack={closeProfile}
              onOpenPost={setActivePost}
            />
          ) : (
            <>
              <header className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-border-subtle">
                <div
                  role="tablist"
                  aria-label={copy.appName}
                  className="flex gap-6"
                >
                  {(["inspiration", "market"] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={view === key}
                      onClick={() => switchView(key)}
                      className={cn(
                        "relative pb-2 text-base transition-colors duration-150",
                        view === key
                          ? "font-semibold text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {copy.sections[key]}
                      {view === key && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-core"
                        />
                      )}
                    </button>
                  ))}
                </div>
                <div className="mb-2 ml-auto flex w-full items-center gap-2 sm:w-auto">
                  <form
                    role="search"
                    onSubmit={submitSearch}
                    className="relative min-w-0 flex-1 sm:w-64 sm:flex-none"
                  >
                    <label className="sr-only" htmlFor="square-search">
                      {copy.searchLabel}
                    </label>
                    <SearchIcon
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      id="square-search"
                      type="search"
                      value={draft}
                      onChange={(event) => {
                        const value = event.target.value;
                        setDraft(value);
                        if (!value && query) setQuery("");
                      }}
                      placeholder={copy.searchPlaceholder}
                      maxLength={64}
                      className="w-full rounded-sm border border-border-default bg-background py-1.5 pl-8 pr-8 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-core/60 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {(draft || query) && (
                      <button
                        type="button"
                        onClick={clearSearch}
                        aria-label={copy.clearSearch}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-xs p-1 text-muted-foreground hover:text-foreground"
                      >
                        <XIcon
                          aria-hidden="true"
                          strokeWidth={1.5}
                          className="size-3.5"
                        />
                      </button>
                    )}
                  </form>
                  <button
                    type="button"
                    onClick={triggerRefresh}
                    aria-label={copy.refresh}
                    title={copy.refresh}
                    className="shrink-0 rounded-sm border border-border-default p-2 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
                  >
                    <RotateCwIcon
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className="size-3.5"
                    />
                  </button>
                </div>
              </header>

              {view === "market" ? (
                <SquareMarket
                  copy={copy}
                  locale={locale}
                  reloadKey={reloadKey}
                  kind={marketKind}
                  onKindChange={setMarketKind}
                  externalQuery={draft}
                  onAskAssistant={openAssistant}
                />
              ) : (
                <SquareInspiration
                  copy={copy}
                  locale={locale}
                  query={query}
                  reloadKey={reloadKey}
                  topic={topic}
                  onTopicChange={setTopic}
                  sort={sort}
                  onSortChange={setSort}
                  kindFilter={kindFilter}
                  onKindFilterChange={setKindFilter}
                  savedPosts={savedPosts}
                  onToggleSave={handleToggleSave}
                  onVisiblePostsChange={setVisiblePosts}
                  onOpenPost={setActivePost}
                  onOpenAuthor={openAuthor}
                  onSwitchToMarket={handleSwitchToMarket}
                />
              )}
            </>
          )}
        </div>

        <SquarePostDetail
          post={activePost}
          copy={copy}
          locale={locale}
          saved={activePost ? isPostSaved(savedPosts, activePost.id) : false}
          onClose={() => setActivePost(null)}
          onOpenAuthor={openAuthor}
          onToggleSave={handleToggleSave}
          onAskAssistant={openAssistant}
        />
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
