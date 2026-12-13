import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PencilIcon, SearchIcon, SparklesIcon, XIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  applyOrgBlueprint,
  deleteOrganization,
  getOrgDetails,
  listOrgBlueprints,
  removeOrgMember,
  saveOrgMember,
  updateOrganization,
  type Organization,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { membershipPermissions } from "@/core/organizations/permissions";
import { ChannelPanel } from "./channel-panel";
import { DepartmentPanel } from "./department-panel";
import { MembershipList, OrgMemberForm } from "./member-controls";
import { OrgAuditPanel } from "./org-audit-panel";
import type { OrgSection } from "./org-directory-sidebar";
import { OrgDrivePanel } from "./org-drive-panel";
import { OrgInvitesManager } from "./org-invites-manager";
import { orgError, useOrgAction } from "./use-org-action";

export function OrganizationDetail({
  organization,
  actor,
  copy,
  section = "all",
  onSectionChange,
  reloadOrganizations,
}: {
  organization: Organization;
  actor: string;
  copy: OrgCopy;
  section?: OrgSection;
  onSectionChange?: (next: OrgSection) => void;
  reloadOrganizations: () => Promise<unknown>;
}) {
  const query = useQuery({
    queryKey: ["organization-details", actor, organization.id],
    queryFn: ({ signal }) => getOrgDetails(organization.id, signal),
    retry: false,
  });
  const [memberSearch, setMemberSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "human" | "agent">(
    "all",
  );
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [nextOrgName, setNextOrgName] = useState(organization.name);
  const [driveChannelId, setDriveChannelId] = useState("");

  const blueprintsQuery = useQuery({
    queryKey: ["org-blueprints"],
    queryFn: async () => {
      try {
        const res = await listOrgBlueprints();
        return res.blueprints;
      } catch {
        return [];
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const reload = async () => {
    await query.refetch();
    await reloadOrganizations();
  };
  const action = useOrgAction(copy, reload);
  const members = useMemo(() => query.data?.members ?? [], [query.data?.members]);
  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return members.filter((entry) => {
      if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
      if (departmentFilter && entry.department_id !== departmentFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.member_id.toLowerCase().includes(q) ||
        entry.display_name.toLowerCase().includes(q) ||
        (entry.title ?? "").toLowerCase().includes(q)
      );
    });
  }, [departmentFilter, kindFilter, memberSearch, members]);

  if (query.isPending) return <p role="status">{copy.loading}</p>;
  if (query.error || !query.data)
    return (
      <div role="alert" className="space-y-2">
        <p>{orgError(query.error, copy)}</p>
        <Button onClick={() => void reload()}>{copy.retry}</Button>
      </div>
    );

  const { departments, channels } = query.data;
  const permissions = membershipPermissions(members, actor);
  const initial = organization.name.trim().slice(0, 1).toUpperCase() || "O";
  const showMembers = section === "all" || section === "members";
  const showDepartments = section === "all" || section === "departments";
  const showChannels = section === "all" || section === "channels";
  const showDrive = section === "drive";
  const showInvites = section === "invites";
  const showAudit = section === "audit";

  const tabs: Array<{ id: OrgSection; label: string }> = [
    { id: "all", label: copy.overview },
    { id: "departments", label: copy.orgStructure },
    { id: "members", label: copy.members },
    { id: "channels", label: copy.channels },
    { id: "drive", label: copy.orgDrive },
    { id: "invites", label: copy.orgInvites },
    { id: "audit", label: copy.auditLog },
  ];

  return (
    <article
      className="min-w-0 flex-1 space-y-6"
      aria-label={organization.name}
    >
      <header className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/12 text-sm font-semibold text-foreground dark:border-border dark:bg-muted dark:text-foreground">
            {initial}
          </span>
          <div className="min-w-[180px] flex-1">
            <h2 className="min-w-0 break-words text-xl font-semibold">
              {organization.name}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <Badge variant="secondary" className="text-xs font-normal">
                {copy.memberCountLabel}: {members.length}
              </Badge>
              <Badge variant="secondary" className="text-xs font-normal">
                {copy.deptCountLabel}: {departments.length}
              </Badge>
              <Badge variant="secondary" className="text-xs font-normal">
                {copy.channelCountLabel}: {channels.length}
              </Badge>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              disabled={action.busy || query.isFetching}
              onClick={() => void reload()}
            >
              {copy.refresh}
            </Button>
            {permissions.manage && (
              <Button
                variant="outline"
                size="sm"
                aria-label={copy.renameOrg}
                disabled={action.busy}
                onClick={() => {
                  setNextOrgName(organization.name);
                  setRenaming((v) => !v);
                }}
              >
                <PencilIcon className="size-3.5" aria-hidden="true" />
                {copy.edit}
              </Button>
            )}
            {permissions.owner && (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={action.busy}
                onClick={() =>
                  action.request({
                    title: copy.confirmOrg,
                    description: `${organization.name}. ${copy.orgCascade}`,
                    run: () => deleteOrganization(organization.id),
                  })
                }
              >
                {copy.delete}
              </Button>
            )}
          </div>
        </div>

        {onSectionChange && (
          <div className="flex flex-wrap items-center gap-1 border-t border-border pt-3">
            {renaming && permissions.manage && (
              <form
                className="mb-2 flex w-full flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!nextOrgName.trim() || action.busy) return;
                  void action.run(async () => {
                    await updateOrganization(organization.id, nextOrgName.trim());
                    setRenaming(false);
                  });
                }}
              >
                <Input
                  aria-label={copy.renameOrg}
                  value={nextOrgName}
                  onChange={(e) => setNextOrgName(e.target.value)}
                  className="h-8 max-w-xs text-xs"
                />
                <Button size="sm" disabled={action.busy || !nextOrgName.trim()}>
                  {copy.save}
                </Button>
              </form>
            )}
            {tabs.map((tab) => {
              const active = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSectionChange(tab.id)}
                  className={
                    active
                      ? "rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground"
                      : "rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  }
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {!permissions.manage && (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          {copy.readOnly}
        </p>
      )}
      {action.error && (
        <p role="alert" className="text-destructive">
          {action.error}
        </p>
      )}

      {showMembers && (
        <section aria-label={copy.members} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">{copy.members}</h2>
              <p className="text-xs text-muted-foreground">
                {copy.membersDirectoryHint}
              </p>
            </div>
            {members.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(["all", "human", "agent"] as const).map((kind) => {
                  const label =
                    kind === "all"
                      ? copy.allKind
                      : kind === "human"
                        ? copy.human
                        : copy.agent;
                  const active = kindFilter === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setKindFilter(kind)}
                      className={
                        active
                          ? "rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-foreground"
                          : "rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted/60"
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {members.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative max-w-xs flex-1">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label={copy.searchPlaceholder}
                  placeholder={copy.searchPlaceholder}
                  value={memberSearch}
                  onChange={(event) => setMemberSearch(event.target.value)}
                  className="h-8 pl-8 text-xs"
                />
              </div>
              {departmentFilter && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 gap-1 text-xs"
                  onClick={() => setDepartmentFilter("")}
                >
                  {departments.find((d) => d.id === departmentFilter)?.name ??
                    departmentFilter}
                  <XIcon className="size-3" />
                </Button>
              )}
            </div>
          )}

          <MembershipList
            entries={filteredMembers}
            details={members}
            departments={departments}
            actor={actor}
            eligible={!!actor}
            copy={copy}
            action={action}
            save={(entry) => {
              const member = members.find(
                (item) => item.member_id === entry.member_id,
              );
              return member
                ? saveOrgMember(organization.id, { ...member, role: entry.role })
                : Promise.reject(new Error(copy.conflict));
            }}
            remove={(id) => removeOrgMember(organization.id, id)}
          />
          {permissions.manage && (
            <OrgMemberForm
              orgMembers={members}
              departments={departments}
              actor={actor}
              copy={copy}
              action={action}
              save={(entry) => saveOrgMember(organization.id, entry)}
            />
          )}
        </section>
      )}

      {showDepartments &&
        permissions.manage &&
        departments.length === 0 &&
        (blueprintsQuery.data?.length ?? 0) > 0 && (
          <section
            aria-label={copy.blueprintLabel}
            className="space-y-2 rounded-xl border border-dashed border-border bg-muted/20 p-4"
          >
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <SparklesIcon className="size-4 text-primary" />
              {copy.blueprintLabel}
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {(blueprintsQuery.data ?? []).map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(() =>
                      applyOrgBlueprint(organization.id, bp.id),
                    )
                  }
                  className="space-y-1 rounded-lg border border-border bg-card p-3 text-left text-xs transition-colors hover:bg-muted"
                >
                  <div className="font-semibold">{bp.name}</div>
                  <p className="line-clamp-2 text-micro text-muted-foreground">
                    {bp.description}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

      {showDepartments && (
        <DepartmentPanel
          orgId={organization.id}
          departments={departments}
          channels={channels}
          members={members}
          manage={permissions.manage}
          copy={copy}
          action={action}
          onFilterByDepartment={(deptId) => {
            setDepartmentFilter(deptId);
            onSectionChange?.("members");
          }}
        />
      )}

      {showChannels && (
        <ChannelPanel
          orgId={organization.id}
          channels={channels}
          departments={departments}
          orgMembers={members}
          actor={actor}
          manage={permissions.manage}
          copy={copy}
          action={action}
          reload={reload}
          onOpenChannelFiles={(channelId) => {
            setDriveChannelId(channelId);
            onSectionChange?.("drive");
          }}
        />
      )}

      {showDrive && (
        <OrgDrivePanel
          orgId={organization.id}
          departments={departments}
          channels={channels}
          manage={permissions.manage}
          copy={copy}
          action={action}
          initialChannelId={driveChannelId}
        />
      )}

      {showInvites && (
        <OrgInvitesManager
          orgId={organization.id}
          departments={departments}
          owner={permissions.owner}
          manage={permissions.manage}
          copy={copy}
          action={action}
        />
      )}

      {showAudit && (
        <OrgAuditPanel
          orgId={organization.id}
          copy={copy}
          manage={permissions.manage}
        />
      )}

      {action.dialog}
    </article>
  );
}
