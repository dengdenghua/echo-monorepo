/** Catalog summary and skill detail dialogs extracted from ``CloudSkillsPanel``. */

import { useI18n } from "@/core/i18n/hooks";
import { SKILL_CATALOG_COPY } from "@/core/i18n/locales/skill-catalog";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { AgentAvatar } from "@/components/workspace/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  CloudInstalledStatus,
  CloudSkillInstallProgress,
  CloudSkillItem,
} from "@/core/agents/agent-world-api";
import { safeHttpUrl } from "@/core/utils/safe-url";

import {
  authorLabel,
  normalizeSkillName,
  sourceLabel,
  type SkillEntry,
} from "./cloud-skills-data";
import { SkillIcon } from "./skill-icon";

export function SkillsCatalogInfoDialog({
  open,
  onOpenChange,
  includeExternal,
  cloudSkillsCount,
  externalSkillsCount,
  userInstalledGroupCount,
  builtinGroupCount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  includeExternal: boolean;
  cloudSkillsCount: number;
  externalSkillsCount: number;
  userInstalledGroupCount: number;
  builtinGroupCount: number;
}) {
  const { locale } = useI18n();
  const copy = SKILL_CATALOG_COPY[locale];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.catalogInfo}</DialogTitle>
          <DialogDescription>
            {copy.summary}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <dt className="text-muted-foreground">{copy.echoCatalog}</dt>
          <dd>{cloudSkillsCount}</dd>
          {includeExternal && (
            <>
              <dt className="text-muted-foreground">{copy.remoteLoaded}</dt>
              <dd>{externalSkillsCount}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{copy.custom}</dt>
          <dd>{userInstalledGroupCount}</dd>
          <dt className="text-muted-foreground">{copy.builtin}</dt>
          <dd>{builtinGroupCount}</dd>
        </dl>
        <p className="text-sm leading-6 text-muted-foreground">
          {includeExternal
            ? copy.externalInfo
            : copy.localInfo}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {copy.ok}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SkillDetailDialog({
  detail,
  setDetail,
  detailVariants,
  detailTriggerRef,
  skillUsers,
  progress,
  managing,
  confirmRemoval,
  setConfirmRemoval,
  runtimeId,
  usersFor,
  isInstalled,
  displayName,
  skillIconProps,
  stateFor,
  onUseSkill,
  onManage,
  onInstall,
}: {
  detail: SkillEntry | null;
  setDetail: Dispatch<SetStateAction<SkillEntry | null>>;
  detailVariants: SkillEntry[];
  detailTriggerRef: MutableRefObject<HTMLButtonElement | null>;
  skillUsers: CloudInstalledStatus["skill_users"];
  progress: Record<string, CloudSkillInstallProgress>;
  managing: boolean;
  confirmRemoval: string | null;
  setConfirmRemoval: Dispatch<SetStateAction<string | null>>;
  runtimeId: (entry: SkillEntry) => string;
  usersFor: (
    entry: SkillEntry,
  ) => NonNullable<CloudInstalledStatus["skill_users"]>[string];
  isInstalled: (entry: SkillEntry) => boolean;
  displayName: (entry: SkillEntry) => string;
  skillIconProps: (entry: SkillEntry) => {
    id: string;
    name: string;
    category: string | undefined;
    description: string;
    tags: string[] | undefined;
  };
  stateFor: (
    entry: SkillEntry,
  ) => NonNullable<CloudInstalledStatus["skill_states"]>[string] | undefined;
  onUseSkill: (entry: SkillEntry) => void;
  onManage: (
    entry: SkillEntry,
    action: "enable" | "disable" | "uninstall",
  ) => Promise<void>;
  onInstall: (skill: CloudSkillItem) => Promise<void>;
}) {
  const { locale } = useI18n();
  const copy = SKILL_CATALOG_COPY[locale];
  const detailSourceUrl = safeHttpUrl(detail?.cloud?.source_url);
  const activeProgress = detail
    ? progress[normalizeSkillName(detail.name)]
    : undefined;

  return (
    <Dialog
      open={Boolean(detail)}
      onOpenChange={(open) => !open && setDetail(null)}
    >
      <DialogContent
        closeLabel={copy.closeDetails}
        className="flex flex-col overflow-y-clip"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          detailTriggerRef.current?.focus();
        }}
      >
        <DialogHeader className="shrink-0 pr-8 text-left">
          <DialogTitle className="flex items-center gap-3 break-words">
            {detail && (
              <>
                <SkillIcon {...skillIconProps(detail)} />
                <span>{displayName(detail)}</span>
              </>
            )}
          </DialogTitle>
          <DialogDescription>{copy.aboutSkill}</DialogDescription>
        </DialogHeader>
        {detail && (
          <div className="min-h-0 overflow-y-auto overscroll-contain space-y-4 text-sm">
            {detailVariants.length > 1 && (
              <div className="space-y-2">
                <label
                  htmlFor="skill-source-version"
                  className="block text-xs text-muted-foreground"
                >
                  {copy.variants}
                </label>
                <select
                  id="skill-source-version"
                  value={detail.key}
                  onChange={(event) =>
                    setDetail(
                      detailVariants.find(
                        (entry) => entry.key === event.target.value,
                      ) ?? detail,
                    )
                  }
                  className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-2.5 pr-7 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {detailVariants.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {sourceLabel(entry.source, locale)}
                      {entry.cloud?.repository
                        ? ` · ${entry.cloud.repository}`
                        : ""}{" "}
                      · {entry.version || copy.missingVersion} ·{" "}
                      {isInstalled(entry) ? copy.installed : copy.notInstalled}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {copy.variantsHint}
                </p>
              </div>
            )}
            <p className="whitespace-pre-wrap break-words leading-6">
              {detail.description}
            </p>
            {isInstalled(detail) && (
              <section className="space-y-2" aria-label={copy.assignedRoles}>
                <h3 className="text-sm font-medium">
                  {copy.assignedRoles}
                  {skillUsers !== undefined
                    ? ` · ${usersFor(detail).length}`
                    : ""}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {copy.assignedHint}
                </p>
                {skillUsers === undefined ? (
                  <p className="text-sm text-muted-foreground">
                    {copy.linksUnavailable}
                  </p>
                ) : usersFor(detail).length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {usersFor(detail).map((user) => (
                      <Badge
                        key={user.id}
                        variant="secondary"
                        title={user.id}
                      >
                        <AgentAvatar
                          agent={{
                            name: user.id,
                            display_name: user.name,
                            avatar_url: user.avatar_url,
                            icon: user.icon,
                          }}
                          className="mr-1 size-5"
                        />
                        {user.name}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">{copy.unlinked}</p>
                )}
              </section>
            )}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg bg-muted/50 p-4">
              <dt className="text-muted-foreground">{copy.id}</dt>
              <dd className="break-words">{detail.name}</dd>
              <dt className="text-muted-foreground">{copy.source}</dt>
              <dd className="break-words">{sourceLabel(detail.source, locale)}</dd>
              <dt className="text-muted-foreground">{copy.author}</dt>
              <dd className="break-words">
                {authorLabel(detail.author, detail.source, locale)}
              </dd>
              <dt className="text-muted-foreground">{copy.version}</dt>
              <dd>{detail.version || copy.missing}</dd>
              {detail.cloud?.source_url && (
                <>
                  <dt className="text-muted-foreground">
                    {detail.cloud.source === "minimax-design" ||
                    detail.cloud.catalog_only
                      ? copy.platform
                      : copy.repository}
                  </dt>
                  <dd className="break-all">
                    {detailSourceUrl ? (
                      <a
                        href={detailSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        {detail.cloud.repository || copy.viewSource}
                      </a>
                    ) : (
                      <span>{detail.cloud.repository || copy.viewSource}</span>
                    )}
                  </dd>
                </>
              )}
              {detail.cloud?.license && (
                <>
                  <dt className="text-muted-foreground">{copy.license}</dt>
                  <dd>{detail.cloud.license}</dd>
                </>
              )}
              {detail.cloud?.compatibility && (
                <>
                  <dt className="text-muted-foreground">{copy.dependencies}</dt>
                  <dd>{detail.cloud.compatibility}</dd>
                </>
              )}
              <dt className="text-muted-foreground">{copy.status}</dt>
              <dd>
                {detail.cloud?.catalog_only
                  ? copy.usePlatform
                  : isInstalled(detail)
                    ? copy.installed
                    : copy.notInstalled}
              </dd>
            </dl>
            {!!detail.cloud?.tags?.length && (
              <div className="flex flex-wrap gap-2">
                {detail.cloud.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
            <p className="text-xs leading-5 text-muted-foreground">
              {stateFor(detail)?.enabled === false
                ? copy.disabledHint
                : copy.missingDetail}
            </p>
            {confirmRemoval === runtimeId(detail) && (
              <p className="text-sm text-destructive">
                {copy.removeHint}
              </p>
            )}
          </div>
        )}
        {detail && (
          <DialogFooter className="shrink-0 border-t pt-3">
            <Button variant="outline" onClick={() => setDetail(null)}>
              {copy.close}
            </Button>
            {detail.cloud?.catalog_only && detailSourceUrl && (
              <Button asChild>
                <a
                  href={detailSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {copy.openPlatform}
                </a>
              </Button>
            )}
            {isInstalled(detail) && stateFor(detail)?.can_toggle && (
              <Button
                variant="outline"
                disabled={managing}
                onClick={() =>
                  void onManage(
                    detail,
                    stateFor(detail)?.enabled === false
                      ? "enable"
                      : "disable",
                  )
                }
              >
                {stateFor(detail)?.enabled === false ? copy.reenable : copy.disableSkill}
              </Button>
            )}
            {isInstalled(detail) && stateFor(detail)?.can_uninstall && (
              <Button
                variant="destructive"
                disabled={managing}
                onClick={() =>
                  confirmRemoval === runtimeId(detail)
                    ? void onManage(detail, "uninstall")
                    : setConfirmRemoval(runtimeId(detail))
                }
              >
                {confirmRemoval === runtimeId(detail) ? copy.confirmRemove : copy.uninstallSkill}
              </Button>
            )}
            {!detail.cloud?.catalog_only &&
              isInstalled(detail) &&
              stateFor(detail)?.enabled !== false && (
                <Button onClick={() => onUseSkill(detail)}>{copy.useSkill}</Button>
              )}
            {!isInstalled(detail) &&
              detail.cloud &&
              !detail.cloud.catalog_only && (
                <Button
                  disabled={Boolean(
                    activeProgress &&
                    !["completed", "failed"].includes(activeProgress.phase),
                  )}
                  onClick={() => detail.cloud && void onInstall(detail.cloud)}
                >
                  {copy.installSkill}
                </Button>
              )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
