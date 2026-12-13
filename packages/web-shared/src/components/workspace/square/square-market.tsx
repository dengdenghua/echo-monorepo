import {
  CheckCircle2Icon,
  DownloadIcon,
  ExternalLinkIcon,
  LayoutGridIcon,
  Loader2Icon,
  PuzzleIcon,
  SearchIcon,
  SmartphoneIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import { useNavigate } from "react-router-dom";

import { skillDescription } from "@/core/utils/display-value";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { CloudPluginItem } from "@/core/agents/agent-world-api";
import type { SquareCopy } from "@/core/i18n/locales/square";
import { cn } from "@/lib/utils";

import {
  excerpt,
  fitsDesktop,
  formatCount,
  localizeMarketCategory,
  marketCategories,
  normalizeAssetKey,
  readCachedMarket,
  rebrandSquareText,
  writeCachedMarket,
} from "./square-data";
import {
  fetchSquareCloudPlugins,
  fetchSquareInstalledStatus,
  fetchSquareMarket,
  installSquarePlugin,
  installSquareSkill,
} from "./square-host";
import { SquareMarkdown } from "./square-markdown";
import {
  SquareEmpty,
  SquareLoading,
  SquareOffline,
  SquarePill,
} from "./square-states";
import type {
  SquareMarketItem,
  SquareMarketKindKey,
  SquareMarketSortKey,
} from "./square-types";

const KINDS: ReadonlyArray<{
  key: SquareMarketKindKey;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { key: "skill", icon: ZapIcon },
  { key: "plugin", icon: PuzzleIcon },
  { key: "app", icon: LayoutGridIcon },
];

/** Only the Square's app shelf can sort; the skill and plugin registry lists in one order. */
const APP_SORTS: readonly SquareMarketSortKey[] = [
  "downloads",
  "latest",
  "trending",
];

const HUB_TABS: Record<Exclude<SquareMarketKindKey, "app">, string> = {
  skill: "/workspace/agents?surface=chat&tab=skills",
  plugin: "/workspace/agents?surface=chat&tab=plugins",
};

type MarketState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; items: SquareMarketItem[] };

/**
 * 广场 · 市场: skills, plugins & apps with localized categories, local installed state,
 * 1-click skill/plugin install, and AI Copilot adaptation actions.
 */
export function SquareMarket({
  copy,
  locale,
  reloadKey,
  kind: controlledKind,
  onKindChange,
  externalQuery,
  onAskAssistant,
}: {
  copy: SquareCopy;
  locale: string;
  reloadKey: number;
  kind?: SquareMarketKindKey;
  onKindChange?: (next: SquareMarketKindKey) => void;
  externalQuery?: string;
  onAskAssistant?: (prompt: string) => void;
}) {
  const [internalKind, setInternalKind] =
    useState<SquareMarketKindKey>("skill");
  const kind = controlledKind ?? internalKind;
  const setKind = onKindChange ?? setInternalKind;

  const [sort, setSort] = useState<SquareMarketSortKey>("latest");
  const [category, setCategory] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<MarketState>({ status: "loading" });
  const [selected, setSelected] = useState<SquareMarketItem | null>(null);
  const [installedSkills, setInstalledSkills] = useState<Set<string>>(
    () => new Set(),
  );
  const [installedPlugins, setInstalledPlugins] = useState<Set<string>>(
    () => new Set(),
  );
  const [cloudPlugins, setCloudPlugins] = useState<readonly CloudPluginItem[]>(
    [],
  );

  useEffect(() => {
    let active = true;
    void Promise.all([
      Promise.resolve(fetchSquareInstalledStatus()).catch(() => null),
      Promise.resolve(fetchSquareCloudPlugins()).catch(() => null),
    ]).then(([installed, pluginsResp]) => {
      if (!active) return;
      if (installed) {
        const nextSkills = new Set<string>();
        for (const name of installed.skills ?? []) {
          const key = normalizeAssetKey(name);
          if (key) nextSkills.add(key);
        }
        for (const local of installed.local_skills ?? []) {
          const key = normalizeAssetKey(local.name || local.id);
          if (key) nextSkills.add(key);
        }
        setInstalledSkills(nextSkills);

        const nextPlugins = new Set<string>();
        for (const name of installed.plugins ?? []) {
          const key = normalizeAssetKey(name);
          if (key) nextPlugins.add(key);
        }
        setInstalledPlugins(nextPlugins);
      }
      if (pluginsResp && Array.isArray(pluginsResp.items)) {
        setCloudPlugins(pluginsResp.items);
      }
    });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    const effectiveSort = kind === "app" ? sort : "latest";
    const cachedRaw = readCachedMarket(kind, effectiveSort);
    const cachedItems = cachedRaw
      ? kind === "app"
        ? cachedRaw
        : cachedRaw.filter(fitsDesktop)
      : null;
    setState(
      cachedItems
        ? { status: "ready", items: cachedItems }
        : { status: "loading" },
    );
    fetchSquareMarket(kind, effectiveSort, controller.signal)
      .then((market) => {
        if (controller.signal.aborted) return;
        writeCachedMarket(kind, effectiveSort, market.items);
        const items =
          kind === "app" ? market.items : market.items.filter(fitsDesktop);
        setState({ status: "ready", items });
      })
      .catch(() => {
        if (!controller.signal.aborted && !cachedItems) {
          setState({ status: "failed" });
        }
      });
    return () => controller.abort();
  }, [kind, sort, attempt, reloadKey]);

  useEffect(() => {
    setSelected(null);
    setSort("latest");
    setCategory(null);
  }, [kind]);

  const cloudPluginMap = useMemo(() => {
    const map = new Map<string, CloudPluginItem>();
    for (const item of cloudPlugins) {
      for (const candidate of [
        item.plugin,
        item.id,
        item.name,
        item.name_zh,
      ]) {
        const key = candidate ? normalizeAssetKey(candidate) : "";
        if (key && !map.has(key)) map.set(key, item);
      }
    }
    return map;
  }, [cloudPlugins]);

  const isItemInstalled = (
    item: SquareMarketItem,
    itemKind: SquareMarketKindKey,
  ) => {
    if (itemKind === "app") return false;
    const keys = [
      normalizeAssetKey(item.slug),
      normalizeAssetKey(item.name),
      normalizeAssetKey(item.id),
    ].filter(Boolean);
    const targetSet =
      itemKind === "skill" ? installedSkills : installedPlugins;
    return keys.some((key) => targetSet.has(key));
  };

  const resolveCloudPlugin = (
    item: SquareMarketItem,
  ): CloudPluginItem | null => {
    for (const candidate of [item.slug, item.name, item.id]) {
      const match = cloudPluginMap.get(normalizeAssetKey(candidate));
      if (match) return match;
    }
    return null;
  };

  const items = useMemo(
    () => (state.status === "ready" ? state.items : []),
    [state],
  );
  const categories = useMemo(() => marketCategories(items), [items]);
  const activeQuery = externalQuery !== undefined ? externalQuery : filter;
  const needle = activeQuery.trim().toLowerCase();
  const shown = items.filter((item) => {
    if (category !== null && item.category !== category) return false;
    if (!needle) return true;
    const localizedCat = localizeMarketCategory(item.category, copy);
    return (
      item.name.toLowerCase().includes(needle) ||
      item.slug.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      item.category.toLowerCase().includes(needle) ||
      localizedCat.toLowerCase().includes(needle)
    );
  });

  const switchKind = (next: SquareMarketKindKey) => {
    setKind(next);
    setSelected(null);
    setSort("latest");
    setCategory(null);
    if (externalQuery === undefined) setFilter("");
  };

  const handleMarkedInstalled = (
    item: SquareMarketItem,
    installedKind: "skill" | "plugin",
    resolvedPlugin?: string,
  ) => {
    const keys = [
      normalizeAssetKey(item.slug),
      normalizeAssetKey(item.name),
      normalizeAssetKey(item.id),
      resolvedPlugin ? normalizeAssetKey(resolvedPlugin) : "",
    ].filter(Boolean);
    if (installedKind === "skill") {
      setInstalledSkills((prev) => {
        const next = new Set(prev);
        for (const key of keys) next.add(key);
        return next;
      });
    } else {
      setInstalledPlugins((prev) => {
        const next = new Set(prev);
        for (const key of keys) next.add(key);
        return next;
      });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        role="tablist"
        aria-label={copy.sections.market}
        className="flex flex-wrap items-center gap-1.5"
      >
        {KINDS.map(({ key, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={kind === key}
            onClick={() => switchKind(key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-sm transition-colors duration-150",
              kind === key
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon aria-hidden="true" strokeWidth={1.5} className="size-4" />
            {copy.market.kinds[key]}
          </button>
        ))}
        {externalQuery === undefined && (
          <label className="relative ml-auto w-full sm:w-56">
            <span className="sr-only">{copy.market.filterPlaceholder}</span>
            <SearchIcon
              aria-hidden="true"
              strokeWidth={1.5}
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={copy.market.filterPlaceholder}
              className="w-full rounded-sm border border-border-default bg-background py-1.5 pl-8 pr-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-core/60 [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
        )}
      </div>

      {kind === "app" && (
        <div className="flex flex-wrap items-center gap-3">
          {APP_SORTS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={sort === key}
              onClick={() => setSort(key)}
              className={cn(
                "text-xs transition-colors duration-150",
                sort === key
                  ? "font-medium text-foreground underline decoration-core decoration-2 underline-offset-4"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {copy.market.sorts[key]}
            </button>
          ))}
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground sm:ml-auto">
            <SmartphoneIcon
              aria-hidden="true"
              strokeWidth={1.5}
              className="size-3.5 shrink-0"
            />
            {copy.market.phoneAppsNote}
          </span>
        </div>
      )}

      {categories.length > 0 && (
        <div className="relative">
          <div
            data-testid="square-market-categories"
            className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5 pr-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <SquarePill
              active={category === null}
              onClick={() => setCategory(null)}
            >
              {copy.market.all}
            </SquarePill>
            {categories.map((name) => (
              <SquarePill
                key={name}
                active={category === name}
                onClick={() => setCategory(name)}
              >
                {localizeMarketCategory(name, copy)}
              </SquarePill>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent"
          />
        </div>
      )}

      {state.status === "loading" && <SquareLoading label={copy.loading} />}
      {state.status === "failed" && (
        <SquareOffline
          title={copy.market.loadFailed}
          description={copy.market.loadFailedDesc}
          retryLabel={copy.retry}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      )}
      {state.status === "ready" &&
        (shown.length === 0 ? (
          <SquareEmpty>{copy.market.empty}</SquareEmpty>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2.5">
            {shown.map((item) => (
              <li key={item.id}>
                <MarketCard
                  item={item}
                  kind={kind}
                  copy={copy}
                  locale={locale}
                  installed={isItemInstalled(item, kind)}
                  onOpen={setSelected}
                />
              </li>
            ))}
          </ul>
        ))}

      <MarketDetail
        key={selected ? `${kind}:${selected.id}` : "closed"}
        item={selected}
        kind={kind}
        copy={copy}
        locale={locale}
        installed={selected ? isItemInstalled(selected, kind) : false}
        matchedCloudPlugin={
          selected && kind === "plugin" ? resolveCloudPlugin(selected) : null
        }
        onMarkedInstalled={handleMarkedInstalled}
        onAskAssistant={onAskAssistant}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

function kindIcon(kind: SquareMarketKindKey) {
  return KINDS.find((entry) => entry.key === kind)?.icon ?? ZapIcon;
}

const AVATAR_TONES = [
  "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
  "bg-teal-500/12 text-teal-700 dark:text-teal-300",
  "bg-orange-500/12 text-orange-700 dark:text-orange-300",
] as const;

function marketItemTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function marketItemInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const first = trimmed.slice(0, 1);
  return /[a-z]/i.test(first) ? first.toUpperCase() : first;
}

function MarketItemAvatar({
  item,
  kind,
}: {
  item: SquareMarketItem;
  kind: SquareMarketKindKey;
}) {
  const Icon = kindIcon(kind);
  const displayName = rebrandSquareText(item.name || item.slug);
  if (kind === "plugin" || kind === "app") {
    return (
      <span
        aria-hidden="true"
        data-testid={`market-avatar-${item.id}`}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-sm text-sm font-semibold",
          marketItemTone(item.id || displayName),
        )}
      >
        {marketItemInitial(displayName)}
      </span>
    );
  }
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-muted">
      <Icon
        aria-hidden="true"
        strokeWidth={1.5}
        className="size-4 text-foreground"
      />
    </span>
  );
}

function MarketCard({
  item,
  kind,
  copy,
  locale,
  installed,
  onOpen,
}: {
  item: SquareMarketItem;
  kind: SquareMarketKindKey;
  copy: SquareCopy;
  locale: string;
  installed: boolean;
  onOpen: (item: SquareMarketItem) => void;
}) {
  const displayName = rebrandSquareText(item.name || item.slug);
  const localizedCategory = localizeMarketCategory(item.category, copy);
  const rawDesc =
    kind === "skill" &&
    (!item.description?.trim() || /^[|>][-+]?(?:\s*\n|$)/.test(item.description.trim()))
      ? skillDescription(item.description)
      : item.description
          .trim()
          .replace(/^[|>][-+]?\s*\n\s*/, "");
  const cleanDescription = excerpt(rebrandSquareText(rawDesc));
  const meta = [localizedCategory].filter(Boolean);

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      className="flex h-full w-full items-start gap-3 rounded-lg border border-border-subtle bg-card p-3 text-left transition-colors duration-150 hover:border-border-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core/60"
    >
      <MarketItemAvatar item={item} kind={kind} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
          {installed && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-xs bg-emerald-500/12 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2Icon
                aria-hidden="true"
                strokeWidth={1.7}
                className="size-3"
              />
              {copy.market.installed}
            </span>
          )}
        </span>
        {cleanDescription && (
          <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {cleanDescription}
          </span>
        )}
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {meta.map((part) => (
            <span key={part} className="truncate">
              {part}
            </span>
          ))}
          {item.downloads > 0 && (
            <span
              className="inline-flex items-center gap-1 font-mono tabular-nums"
              aria-label={copy.market.downloads(item.downloads)}
            >
              <DownloadIcon
                aria-hidden="true"
                strokeWidth={1.5}
                className="size-3"
              />
              {formatCount(item.downloads, locale)}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

function MarketDetail({
  item,
  kind,
  copy,
  locale,
  installed,
  matchedCloudPlugin,
  onMarkedInstalled,
  onAskAssistant,
  onClose,
}: {
  item: SquareMarketItem | null;
  kind: SquareMarketKindKey;
  copy: SquareCopy;
  locale: string;
  installed: boolean;
  matchedCloudPlugin: CloudPluginItem | null;
  onMarkedInstalled: (
    item: SquareMarketItem,
    kind: "skill" | "plugin",
    resolvedPlugin?: string,
  ) => void;
  onAskAssistant?: (prompt: string) => void;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [installing, setInstalling] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const displayName = item ? rebrandSquareText(item.name || item.slug) : "";
  const localizedCategory = item
    ? localizeMarketCategory(item.category, copy)
    : "";

  const rows: Array<[string, string]> = item
    ? [
        [copy.market.details.type, copy.market.kinds[kind]],
        [copy.market.details.category, localizedCategory],
        [copy.market.details.version, item.version],
        [copy.market.details.author, rebrandSquareText(item.author)],
        [
          copy.market.details.platforms,
          item.platforms
            .map((name) => copy.market.platformNames[name] ?? name)
            .join(" · "),
        ],
        [
          copy.market.details.downloads,
          item.downloads > 0 ? formatCount(item.downloads, locale) : "",
        ],
      ]
    : [];

  const handleInstall = async () => {
    if (!item || installing || installed) return;
    setInstalling(true);
    setFeedback(null);
    try {
      if (kind === "skill") {
        await installSquareSkill(item.slug || item.name);
        onMarkedInstalled(item, "skill");
      } else if (kind === "plugin" && matchedCloudPlugin) {
        await installSquarePlugin(matchedCloudPlugin.id);
        onMarkedInstalled(item, "plugin", matchedCloudPlugin.plugin);
      }
      setFeedback({
        tone: "success",
        text: copy.market.installSuccess(displayName),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setFeedback({
        tone: "error",
        text: copy.market.installFailed(reason),
      });
    } finally {
      setInstalling(false);
    }
  };

  const canDirectInstall =
    kind === "skill" || (kind === "plugin" && matchedCloudPlugin !== null);

  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        {item && (
          <div className="flex min-h-full flex-col">
            <SheetHeader className="flex-row items-center gap-3 border-b border-border-subtle px-5 py-4 pr-14">
              <MarketItemAvatar item={item} kind={kind} />
              <div className="min-w-0 flex-1">
                <SheetTitle className="truncate text-sm">
                  {displayName}
                </SheetTitle>
                <SheetDescription className="truncate font-mono text-xs">
                  {item.id}
                </SheetDescription>
              </div>
            </SheetHeader>
            <div className="space-y-4 overflow-y-auto px-5 py-4">
              {item.description && (
                <SquareMarkdown content={rebrandSquareText(item.description)} />
              )}
              <dl className="divide-y divide-border-subtle rounded-md border border-border-subtle">
                {rows
                  .filter(([, value]) => value)
                  .map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-4 px-3 py-2"
                    >
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="truncate text-xs text-foreground">
                        {value}
                      </dd>
                    </div>
                  ))}
              </dl>

              {feedback && (
                <p
                  role="status"
                  className={cn(
                    "rounded-sm border px-3 py-2 text-xs",
                    feedback.tone === "success"
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-destructive/30 bg-destructive/10 text-destructive",
                  )}
                >
                  {feedback.text}
                </p>
              )}

              {kind === "app" ? (
                <div className="space-y-3">
                  <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                    <SmartphoneIcon
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className="mt-0.5 size-3.5 shrink-0"
                    />
                    {copy.market.phoneInstallNote}
                  </p>
                  {onAskAssistant && (
                    <button
                      type="button"
                      onClick={() => {
                        onAskAssistant(
                          copy.market.aiBuildAppPrompt(
                            displayName,
                            item.description,
                          ),
                        );
                        onClose();
                      }}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary/90"
                    >
                      <SparklesIcon
                        aria-hidden="true"
                        strokeWidth={1.6}
                        className="size-4 shrink-0"
                      />
                      {copy.market.aiBuildApp}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {installed ? (
                    <div className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2Icon
                        aria-hidden="true"
                        strokeWidth={1.6}
                        className="size-4"
                      />
                      {copy.market.installed}
                    </div>
                  ) : (
                    canDirectInstall && (
                      <button
                        type="button"
                        disabled={installing}
                        onClick={() => void handleInstall()}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary/90 disabled:opacity-60"
                      >
                        {installing ? (
                          <Loader2Icon
                            aria-hidden="true"
                            strokeWidth={1.6}
                            className="size-4 animate-spin"
                          />
                        ) : (
                          <DownloadIcon
                            aria-hidden="true"
                            strokeWidth={1.6}
                            className="size-4"
                          />
                        )}
                        {installing
                          ? copy.market.installing
                          : copy.market.install(copy.market.kinds[kind])}
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      void navigate(HUB_TABS[kind]);
                    }}
                    className={cn(
                      "inline-flex w-full items-center justify-center gap-1.5 rounded-sm px-3 py-2 text-sm font-medium transition-colors duration-150",
                      installed || canDirectInstall
                        ? "border border-border-default text-foreground hover:bg-muted"
                        : "bg-primary text-primary-foreground hover:bg-primary/90",
                    )}
                  >
                    <ExternalLinkIcon
                      aria-hidden="true"
                      strokeWidth={1.5}
                      className="size-3.5"
                    />
                    {copy.market.openInHub(copy.market.kinds[kind])}
                  </button>

                  {onAskAssistant && (
                    <button
                      type="button"
                      onClick={() => {
                        onAskAssistant(
                          copy.market.aiEvaluatePrompt(
                            copy.market.kinds[kind],
                            displayName,
                            item.description,
                          ),
                        );
                        onClose();
                      }}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-sm border border-border-default px-3 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted"
                    >
                      <SparklesIcon
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className="size-3.5"
                      />
                      {copy.market.aiEvaluateItem}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
