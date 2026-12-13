import { useI18n } from "@/core/i18n/hooks";
import { SKILL_CATALOG_COPY } from "@/core/i18n/locales/skill-catalog";
import { CreateAssetButton } from "./create-asset-button";
import { skillDescription } from "@/core/utils/display-value";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  CloudIcon,
  InfoIcon,
  Loader2Icon,
  SearchIcon,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { serializeComposerDraft } from "@/core/threads/composer-capability-refs";
import { SkillIcon } from "./skill-icon";
import { AgentAvatar } from "@/components/workspace/agent-avatar";
import { SKILL_CATEGORIES } from "./skill-categories";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fetchCloudInstalled,
  streamInstallCloudSkill,
  manageCloudSkill,
  type CloudSkillInstallProgress,
  type CloudSkillItem,
  type UnifiedAsset,
} from "@/core/agents/agent-world-api";
import {
  ALL_SKILL_SOURCE_OPTIONS,
  ECHO_SKILL_SOURCE_OPTIONS,
  SKILL_INSTALL_FILTERS,
  skillDisplayName,
  authorLabel,
  entryCategories,
  isBuiltinSkillEntry,
  isUserInstalledSkillEntry,
  localSkillAliases,
  matchesSkillInstallFilter,
  normalizeSkillName,
  sourceLabel,
  type SkillEntry,
  type SkillInstallFilter,
} from "./cloud-skills-data";
import {
  SkillDetailDialog,
  SkillsCatalogInfoDialog,
} from "./cloud-skills-panel-parts";
import { useCloudSkillsCatalog } from "./use-cloud-skills-catalog";
import { safeHttpUrl } from "@/core/utils/safe-url";

const PAGE_SIZE = 40;
export function CloudSkillsPanel({
  searchQuery = "",
  onClearSearch,
  includeExternal = false,
}: {
  searchQuery?: string;
  onClearSearch?: () => void;
  includeExternal?: boolean;
}) {
  const { locale } = useI18n();
  const copy = SKILL_CATALOG_COPY[locale];
  const categoryNames: Record<string, string> = {
    "开发工具": copy.development,
    "设计创意": copy.design,
    "影视音频": copy.media,
    "营销电商": copy.marketing,
    "教育学习": copy.education,
    "其他技能": copy.other,
  };
  const navigate = useNavigate();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [infoOpen, setInfoOpen] = useState(false);
  const [installFilter, setInstallFilter] = useState<SkillInstallFilter>("all");
  const [tagFilter, setTagFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [managing, setManaging] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null);
  const [progress, setProgress] = useState<
    Record<string, CloudSkillInstallProgress>
  >({});
  const [detail, setDetail] = useState<SkillEntry | null>(null);
  const detailTriggerRef = useRef<HTMLButtonElement | null>(null);
  const {
    cloudSkills,
    curatedHiddenSkills,
    externalSkills,
    externalLoading,
    sourceStates,
    localSkills,
    installedNames,
    skillStates,
    skillUsers,
    loading,
    installedPending,
    installedError,
    cloudError,
    load,
    markInstalled,
  } = useCloudSkillsCatalog(searchQuery, { includeExternal });

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, sourceFilter, installFilter, tagFilter, roleFilter]);

  const hiddenSkillSet = useMemo(
    () =>
      includeExternal
        ? new Set<string>()
        : new Set(curatedHiddenSkills.map(normalizeSkillName)),
    [includeExternal, curatedHiddenSkills],
  );

  const entries = useMemo(() => {
    const localByAlias = new Map<string, UnifiedAsset>();
    for (const skill of localSkills) {
      for (const alias of localSkillAliases(skill))
        localByAlias.set(alias, skill);
    }

    const usedLocal = new Set<UnifiedAsset>();
    const remote = Array.from(
      new Map(
        [...cloudSkills, ...externalSkills].map((skill) => [skill.name, skill]),
      ).values(),
    );
    const merged: SkillEntry[] = remote.map((skill) => {
      const local =
        [skill.name, ...(skill.aliases ?? [])]
          .map((name) => localByAlias.get(normalizeSkillName(name)))
          .find(Boolean) ?? null;
      if (local) usedLocal.add(local);
      return {
        key: `cloud:${skill.name}`,
        name: skill.name,
        description: skillDescription(skill.description),
        version: skill.version,
        author: skill.author?.trim() || local?.author,
        source: skill.source?.trim() || local?.source,
        cloud: skill,
        local,
      };
    });
    for (const skill of localSkills) {
      if (usedLocal.has(skill)) continue;
      if (
        hiddenSkillSet.size > 0 &&
        localSkillAliases(skill).some((alias) => hiddenSkillSet.has(alias))
      ) {
        continue;
      }
      merged.push({
        key: `local:${skill.source}:${skill.id}`,
        name: skill.name_zh || skill.name || skill.id,
        description: skillDescription(skill.description),
        version: skill.version,
        author: skill.author,
        source: skill.source,
        cloud: null,
        local: skill,
      });
    }
    return merged;
  }, [cloudSkills, externalSkills, localSkills, hiddenSkillSet]);

  const runtimeId = (entry: SkillEntry) =>
    entry.local?.name ||
    [entry.name, ...(entry.cloud?.aliases ?? [])].find((name) =>
      installedNames.has(normalizeSkillName(name)),
    ) ||
    entry.name;
  const usersFor = (entry: SkillEntry) => skillUsers?.[runtimeId(entry)] ?? [];
  const isInstalled = (entry: SkillEntry) =>
    Boolean(entry.local) ||
    [entry.name, ...(entry.cloud?.aliases ?? [])].some((name) =>
      installedNames.has(normalizeSkillName(name)),
    );
  const displayName = (entry: SkillEntry) => skillDisplayName(entry, locale);
  const skillIconProps = (entry: SkillEntry) => ({
    id:
      entry.local?.name ||
      entry.local?.id ||
      entry.cloud?.original_name ||
      entry.name,
    name: entry.cloud?.display_name || entry.name,
    category: entry.local?.category,
    description: entry.description,
    tags: entry.cloud?.tags,
  });
  // Group discovery entries by the original skill name, never by translated
  // titles or broad capabilities. Keep each install identity and provenance.
  const groups = useMemo(() => {
    const byName = new Map<string, SkillEntry[]>();
    for (const entry of entries) {
      const name = entry.cloud?.external
        ? entry.cloud.original_name || entry.cloud.display_name || entry.name
        : entry.local?.name || entry.name;
      const key = name.trim().toLowerCase().replace(/[ _]+/g, "-");
      const variants = byName.get(key) ?? [];
      variants.push(entry);
      byName.set(key, variants);
    }
    return [...byName].map(([key, variants]) => ({ key, variants }));
  }, [entries]);
  const detailVariants = detail
    ? (groups.find((group) =>
        group.variants.some((entry) => entry.key === detail.key),
      )?.variants ?? [detail])
    : [];
  const availableCategories = new Set(entries.flatMap(entryCategories));
  const tags = SKILL_CATEGORIES.filter((category) =>
    availableCategories.has(category),
  );
  const stateFor = (entry: SkillEntry) => skillStates[runtimeId(entry)];
  const isBuiltinEntry = (entry: SkillEntry) =>
    isBuiltinSkillEntry(entry, stateFor(entry));
  const installedGroupCount = groups.filter((group) =>
    group.variants.some(isInstalled),
  ).length;
  const builtinGroupCount = groups.filter((group) =>
    group.variants.some(isBuiltinEntry),
  ).length;
  const userInstalledGroupCount = groups.filter((group) =>
    group.variants.some((entry) =>
      isUserInstalledSkillEntry(entry, isInstalled(entry), stateFor(entry)),
    ),
  ).length;
  const query = searchQuery.trim().toLowerCase();
  const matchesFilters = (entry: SkillEntry) =>
    (!sourceFilter ||
      (sourceFilter === "echo"
        ? !entry.cloud?.external && Boolean(entry.cloud)
        : sourceFilter === "local"
          ? isInstalled(entry)
          : sourceFilter === "skills.sh"
            ? Boolean(
                entry.cloud?.search_match === searchQuery.trim() && query,
              ) || entry.source === "skills.sh"
            : entry.source === sourceFilter)) &&
    matchesSkillInstallFilter(
      installFilter,
      isInstalled(entry),
      isBuiltinEntry(entry),
    ) &&
    (!roleFilter ||
      (skillUsers !== undefined &&
        isInstalled(entry) &&
        (roleFilter === "linked"
          ? usersFor(entry).length > 0
          : usersFor(entry).length === 0))) &&
    (!tagFilter || entryCategories(entry).includes(tagFilter)) &&
    (!query ||
      entry.cloud?.search_match === searchQuery.trim() ||
      [
        entry.name,
        displayName(entry),
        entry.description,
        entry.author,
        entry.source,
        authorLabel(entry.author, entry.source, locale),
        sourceLabel(entry.source, locale),
        ...usersFor(entry).map((user) => user.name),
        ...(entry.cloud?.tags ?? []),
        ...entryCategories(entry).flatMap((key) => [key, categoryNames[key]]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query));
  const filteredEntries = groups.flatMap((group) => {
    const matches = group.variants.filter(matchesFilters);
    if (!matches.length) return [];
    return [{ ...group, entry: matches.find(isInstalled) ?? matches[0]! }];
  });

  const handleUseSkill = (entry: SkillEntry) => {
    const id =
      entry.local?.name ||
      [entry.name, ...(entry.cloud?.aliases ?? [])].find((name) =>
        installedNames.has(normalizeSkillName(name)),
      ) ||
      entry.name;
    const prompt = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(id)
      ? serializeComposerDraft({ refs: [{ type: "skill", id }], body: "" })
      : copy.prompt(displayName(entry));
    void navigate(`/workspace/realtime/new?${new URLSearchParams({ prompt })}`);
  };

  const manage = async (
    entry: SkillEntry,
    action: "enable" | "disable" | "uninstall",
  ) => {
    setManaging(true);
    try {
      await manageCloudSkill(runtimeId(entry), action);
      setConfirmRemoval(null);
      if (action === "uninstall") {
        setProgress((current) => {
          const next = { ...current };
          delete next[normalizeSkillName(entry.name)];
          return next;
        });
        setDetail(null);
      }
      await load();
      toast.success(
        copy.skillAction(
          displayName(entry),
          action === "uninstall" ? copy.uninstalled : action === "disable" ? copy.disabled : copy.enabled,
        ),
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setManaging(false);
    }
  };

  const clearFilters = () => {
    setInstallFilter("all");
    setTagFilter("");
    setSourceFilter("");
    setRoleFilter("");
    onClearSearch?.();
  };

  const install = async (skill: CloudSkillItem) => {
    const key = normalizeSkillName(skill.name);
    setProgress((current) => ({
      ...current,
      [key]: { phase: "resolving", progress: 2, message: copy.startInstall },
    }));
    try {
      await streamInstallCloudSkill(skill.name, (event) => {
        setProgress((current) => ({ ...current, [key]: event }));
      });
      const status = await fetchCloudInstalled().catch(() => null);
      markInstalled(skill.name, status);
      toast.success(copy.skillAction(skill.name, copy.installed));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProgress((current) => ({
        ...current,
        [key]: { phase: "failed", progress: 100, message },
      }));
      toast.error(message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="sm:sticky top-0 z-20 -mx-1 space-y-3 border-b border-border/60 bg-background px-1 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-sm font-medium">{copy.catalog}</h3>
          <CreateAssetButton kind="skill" />
          <span className="text-xs text-muted-foreground">
            {copy.total(installedGroupCount, groups.length)}
          </span>
          {builtinGroupCount > 0 ? (
            <span data-testid="skills-installed-breakdown" className="text-xs text-muted-foreground">
              {copy.breakdown(`${copy.customShort} ${userInstalledGroupCount} · ${copy.builtin} ${builtinGroupCount}`)}
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={copy.catalogInfo}
            onClick={() => setInfoOpen(true)}
          >
            <InfoIcon className="size-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label={copy.statusFilter}>
            {SKILL_INSTALL_FILTERS.map(([mode]) => (
              <Button
                key={mode}
                size="sm"
                variant={installFilter === mode ? "secondary" : "ghost"}
                aria-pressed={installFilter === mode}
                onClick={() => setInstallFilter(mode)}
                className="h-11 px-2 text-xs sm:h-8"
              >
                {copy[mode]}
              </Button>
            ))}
          </div>
          <select
            aria-label={copy.sourceFilter}
            value={sourceFilter}
            onChange={(event) => {
              setSourceFilter(event.target.value);
              setTagFilter("");
            }}
            className="ml-auto h-11 max-w-full appearance-none sm:h-8 rounded-md border border-input bg-background pl-2.5 pr-7 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {(includeExternal
              ? ALL_SKILL_SOURCE_OPTIONS
              : ECHO_SKILL_SOURCE_OPTIONS
            ).map(([id, label]) => (
              <option key={id} value={id}>
                {id === "" ? copy.allSources : id === "echo" ? copy.builtinShort : id === "local" ? copy.local : id === "minimax-design" ? copy.minimax : label}
              </option>
            ))}
          </select>
          <select
            aria-label={copy.linkedFilter}
            value={roleFilter}
            disabled={skillUsers === undefined}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="h-11 max-w-full appearance-none sm:h-8 rounded-md border border-input bg-background pl-2.5 pr-7 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">{copy.allLinks}</option>
            <option value="linked">{copy.linked}</option>
            <option value="unlinked">{copy.unlinked}</option>
          </select>
          <span className="text-xs text-muted-foreground" role="status">
            {copy.results(filteredEntries.length)}
          </span>
          {externalLoading && (
            <Loader2Icon
              className="size-3.5 animate-spin text-muted-foreground"
              aria-label={copy.loadingRemote}
            />
          )}
        </div>
        {tags.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={copy.categories}
          >
            {["", ...tags].map((tag) => (
              <Button
                key={tag || "all-categories"}
                size="sm"
                variant={tagFilter === tag ? "secondary" : "ghost"}
                aria-pressed={tagFilter === tag}
                onClick={() => setTagFilter(tag)}
                className="h-11 px-2.5 text-xs shadow-none sm:h-8"
              >
                {tag ? categoryNames[tag] ?? tag : copy.allCategories}
              </Button>
            ))}
          </div>
        )}
      </div>
      {sourceFilter === "skills.sh" && query.length < 2 && (
        <p className="text-xs text-muted-foreground" role="status">
          {copy.searchCommunity}
        </p>
      )}
      {sourceStates?.some((item) =>
        ["unavailable", "stale"].includes(item.state),
      ) && (
        <p className="text-xs text-muted-foreground" role="status">
          {sourceStates
            .filter((item) => ["unavailable", "stale"].includes(item.state))
            .map(
              (item) =>
                `${sourceLabel(item.source, locale)}${copy.sourceSeparator}${item.state === "stale" ? copy.cached : copy.unavailable}`,
            )
            .join(" · ")}
        </p>
      )}

      {cloudError ? (
        <div className="rounded-lg border border-warning/25 bg-warning/5 px-3 py-2 text-xs text-muted-foreground">
          {copy.cloudError} {cloudError}
        </div>
      ) : null}
      {installedPending && !loading ? (
        <p role="status" className="text-xs text-muted-foreground">
          {copy.checking}
        </p>
      ) : installedError ? (
        <p role="status" className="text-xs text-muted-foreground">
          {copy.statusError}
        </p>
      ) : null}

      {loading && entries.length === 0 ? (
        <div className="grid gap-x-6 sm:grid-cols-2">
          {Array.from({ length: 10 }).map((_, index) => (
            <Skeleton key={index} className="my-2 h-16 rounded-md" />
          ))}
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted-foreground">
          <SearchIcon className="mx-auto mb-3 size-6" aria-hidden="true" />
          <p>
            {externalLoading
              ? copy.searching
              : installFilter === "custom" && !query && !tagFilter && !sourceFilter
                ? copy.noCustom
                : installFilter === "installed" && !query && !tagFilter && !sourceFilter
                  ? copy.noInstalled
                  : copy.noMatches}
          </p>
          <p className="mt-2 text-xs">
            {includeExternal
              ? copy.searchExternalHint
              : copy.searchHint}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-3"
            onClick={clearFilters}
          >
            {copy.viewAll}
          </Button>
        </div>
      ) : (
        <>
          <div
            className="grid gap-x-6 sm:grid-cols-2"
            role="list"
            aria-label={copy.list}
          >
            {filteredEntries
              .slice(0, visibleCount)
              .map(({ key, variants, entry }) => {
                const installed = isInstalled(entry);
                const cardSourceUrl = safeHttpUrl(entry.cloud?.source_url);
                const state = progress[normalizeSkillName(entry.name)];
                const installing =
                  state && !["completed", "failed"].includes(state.phase);
                return (
                  <div
                    key={key}
                    role="listitem"
                    className="min-w-0 border-b border-border/50 px-1 py-3 transition-colors hover:bg-muted/30"
                  >
                    <div className="flex items-center gap-2.5">
                      <SkillIcon {...skillIconProps(entry)} />
                      <button
                        type="button"
                        onClick={(event) => {
                          detailTriggerRef.current = event.currentTarget;
                          setDetail(entry);
                        }}
                        className="min-w-0 flex-1 cursor-pointer rounded-md text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {displayName(entry)}
                          </span>
                          {isBuiltinEntry(entry) && (
                            <Badge variant="secondary" className="h-4 px-1.5 text-micro font-normal">
                              {copy.builtinShort}
                            </Badge>
                          )}
                          {installed && (
                            <CheckIcon
                              className="size-3.5 shrink-0 text-success"
                              aria-label={copy.installed}
                            />
                          )}
                        </span>
                        <span
                          title={entry.description || undefined}
                          className="mt-0.5 block truncate text-xs leading-5 text-muted-foreground"
                        >
                          {entry.description}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {sourceLabel(entry.source, locale)}
                          {variants.length > 1
                            ? ` · ${copy.versions(variants.length)}`
                            : ""}
                        </span>
                      </button>
                      {entry.cloud?.catalog_only ? (
                        cardSourceUrl ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 shrink-0 sm:h-8 px-2 text-xs"
                            asChild
                          >
                            <a
                              href={cardSourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {copy.openPlatform}
                            </a>
                          </Button>
                        ) : null
                      ) : installed ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 shrink-0 sm:h-8 px-2.5 text-xs"
                          disabled={managing}
                          onClick={() =>
                            stateFor(entry)?.enabled === false
                              ? void manage(entry, "enable")
                              : handleUseSkill(entry)
                          }
                          aria-label={`${stateFor(entry)?.enabled === false ? copy.enable : copy.use} ${displayName(entry)}`}
                        >
                          {stateFor(entry)?.enabled === false
                            ? copy.disabledEnable
                            : copy.use}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 shrink-0 sm:h-8 gap-1 px-2.5 text-xs"
                          disabled={Boolean(installing) || installedPending}
                          onClick={() =>
                            variants.length > 1
                              ? setDetail(entry)
                              : entry.cloud && void install(entry.cloud)
                          }
                        >
                          {installing ? (
                            <Loader2Icon className="size-3.5 animate-spin" />
                          ) : (
                            <CloudIcon className="size-3.5" />
                          )}
                          {installing
                            ? `${state.progress}%`
                            : state?.phase === "failed"
                              ? copy.retry
                              : variants.length > 1
                                ? copy.chooseSource
                                : copy.install}
                        </Button>
                      )}
                      {installed &&
                        (stateFor(entry)?.can_toggle ||
                          stateFor(entry)?.can_uninstall) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-11 shrink-0 sm:h-8 px-2 text-xs text-muted-foreground"
                            aria-label={`${copy.manage} ${displayName(entry)}`}
                            onClick={() => {
                              setConfirmRemoval(null);
                              setDetail(entry);
                            }}
                          >
                            {copy.manage}
                          </Button>
                        )}
                    </div>
                    {installed && (
                      <div className="mt-1 flex min-w-0 justify-end pl-[50px]">
                        {skillUsers === undefined ? (
                          <span className="text-xs text-muted-foreground">
                            {copy.linksUnavailable}
                          </span>
                        ) : usersFor(entry).length ? (
                          <button
                            type="button"
                            className="flex max-w-full items-center rounded-md p-0.5 text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={`${copy.users(displayName(entry))}${usersFor(entry)
                              .slice(0, 4)
                              .map((user) => user.name)
                              .join("、")} ${usersFor(entry)
                              .slice(0, 4)
                              .map((user) => user.name.slice(0, 1))
                              .join("")}${
                              usersFor(entry).length > 4
                                ? ` +${usersFor(entry).length - 4}`
                                : ""
                            }`}
                            title={usersFor(entry)
                              .map((user) => user.name)
                              .join("、")}
                            onClick={() => {
                              setConfirmRemoval(null);
                              setDetail(entry);
                            }}
                          >
                            <span className="sr-only">
                              {usersFor(entry)
                                .slice(0, 4)
                                .map((user) => user.name)
                                .join("、")}
                            </span>
                            <span
                              className="flex -space-x-1.5"
                              aria-hidden="true"
                            >
                              {usersFor(entry)
                                .slice(0, 4)
                                .map((user) => (
                                  <span
                                    key={user.id}
                                    title={user.name}
                                    className="relative rounded-md ring-2 ring-background hover:z-10"
                                  >
                                    <AgentAvatar
                                      agent={{
                                        name: user.id,
                                        display_name: user.name,
                                        avatar_url: user.avatar_url,
                                        icon: user.icon,
                                      }}
                                      className="size-6"
                                    />
                                  </span>
                                ))}
                            </span>
                            {usersFor(entry).length > 4 && (
                              <span className="ml-1.5 tabular-nums">
                                +{usersFor(entry).length - 4}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {copy.unlinked}
                          </span>
                        )}
                      </div>
                    )}
                    {state && !installed && (
                      <div className="mt-2 pl-[50px]" role="status">
                        {state.phase !== "failed" && (
                          <div className="h-1 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full bg-primary transition-[width]"
                              style={{ width: `${state.progress}%` }}
                            />
                          </div>
                        )}
                        <p className="mt-1 break-words text-xs text-muted-foreground">
                          {state.message}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
          <div className="flex items-center justify-center gap-3 py-4">
            <span className="text-xs text-muted-foreground" role="status">
              {copy.shown} {Math.min(visibleCount, filteredEntries.length)} /{" "}
              {filteredEntries.length}
            </span>
            {visibleCount < filteredEntries.length && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              >
                {copy.more}
              </Button>
            )}
          </div>
        </>
      )}
      <SkillsCatalogInfoDialog
        open={infoOpen}
        onOpenChange={setInfoOpen}
        includeExternal={includeExternal}
        cloudSkillsCount={cloudSkills.length}
        externalSkillsCount={externalSkills.length}
        userInstalledGroupCount={userInstalledGroupCount}
        builtinGroupCount={builtinGroupCount}
      />
      <SkillDetailDialog
        detail={detail}
        setDetail={setDetail}
        detailVariants={detailVariants}
        detailTriggerRef={detailTriggerRef}
        skillUsers={skillUsers}
        progress={progress}
        managing={managing}
        confirmRemoval={confirmRemoval}
        setConfirmRemoval={setConfirmRemoval}
        runtimeId={runtimeId}
        usersFor={usersFor}
        isInstalled={isInstalled}
        displayName={displayName}
        skillIconProps={skillIconProps}
        stateFor={stateFor}
        onUseSkill={handleUseSkill}
        onManage={manage}
        onInstall={install}
      />
    </div>
  );
}
