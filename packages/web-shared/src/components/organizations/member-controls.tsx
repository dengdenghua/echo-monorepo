import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BotIcon, UserIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listAgents } from "@/core/agents/api";
import {
  isOrgRole,
  type ChannelMember,
  type OrgDepartment,
  type OrgMember,
  type OrgRole,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { formatOrgActorLabel } from "@/core/organizations/copy";
import { membershipPermissions } from "@/core/organizations/permissions";
import type { OrgAction } from "./use-org-action";

const roles: OrgRole[] = ["owner", "admin", "member", "viewer"];
export const selectClass =
  "h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50";

export function RoleOptions({
  copy,
  owner,
  lastOwner = false,
}: {
  copy: OrgCopy;
  owner: boolean;
  lastOwner?: boolean;
}) {
  return roles.map((role) => (
    <option
      key={role}
      value={role}
      disabled={(role === "owner" && !owner) || (lastOwner && role !== "owner")}
    >
      {copy[role]}
    </option>
  ));
}

export function MembershipList({
  entries,
  details,
  departments = [],
  actor,
  eligible,
  copy,
  action,
  save,
  remove,
}: {
  entries: ChannelMember[];
  details?: readonly OrgMember[];
  departments?: readonly OrgDepartment[];
  actor: string;
  eligible: boolean;
  copy: OrgCopy;
  action: OrgAction;
  save: (entry: ChannelMember) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}) {
  const permissions = membershipPermissions(entries, actor, eligible);
  return (
    <ul className="divide-y rounded-xl border border-border bg-card">
      {entries.map((entry) => {
        const meta = details?.find((item) => item.member_id === entry.member_id);
        const deptName = meta?.department_id
          ? departments.find((d) => d.id === meta.department_id)?.name
          : undefined;
        const isAgent = meta?.kind === "agent";
        return (
          <li
            key={entry.member_id}
            className="flex flex-wrap items-center gap-3 p-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className={
                  isAgent
                    ? "grid size-8 shrink-0 place-items-center rounded-lg bg-violet-500/12 text-violet-700 dark:text-violet-300"
                    : "grid size-8 shrink-0 place-items-center rounded-lg bg-sky-500/12 text-sky-700 dark:text-sky-300"
                }
              >
                {isAgent ? (
                  <BotIcon className="size-4" />
                ) : (
                  <UserIcon className="size-4" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {meta?.display_name &&
                    meta.display_name !== entry.member_id && (
                      <span className="truncate text-sm font-medium">
                        {formatOrgActorLabel(meta.display_name)}
                      </span>
                    )}
                  <span className="break-all text-sm text-foreground">
                    {formatOrgActorLabel(entry.member_id)}
                  </span>
                  {meta && (
                    <Badge variant="outline" className="text-xs font-normal">
                      {meta.kind === "human" ? copy.human : copy.agent}
                    </Badge>
                  )}
                  {deptName && (
                    <Badge variant="secondary" className="text-xs font-normal">
                      {deptName}
                    </Badge>
                  )}
                  {meta?.title && (
                    <Badge variant="secondary" className="text-xs font-normal">
                      {meta.title}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <select
              aria-label={`${copy.role}: ${entry.member_id}`}
              className={selectClass}
              value={entry.role}
              disabled={action.busy || !permissions.canEdit(entry)}
              onChange={(event) => {
                const next = event.target.value;
                if (
                  !isOrgRole(next) ||
                  next === entry.role ||
                  !permissions.canSave(entry, next)
                )
                  return;
                action.request({
                  title: copy.confirmRole,
                  description: `${entry.member_id}: ${copy[entry.role]} → ${copy[next]}`,
                  destructive: false,
                  run: () => save({ ...entry, role: next }),
                });
              }}
            >
              <RoleOptions
                copy={copy}
                owner={permissions.owner}
                lastOwner={permissions.lastOwner(entry)}
              />
            </select>
            {permissions.canEdit(entry) && (
              <Button
                variant="outline"
                size="sm"
                disabled={action.busy || permissions.lastOwner(entry)}
                aria-label={`${copy.remove}: ${entry.member_id}`}
                onClick={() =>
                  action.request({
                    title: copy.confirmMember,
                    confirmLabel: copy.remove,
                    description: entry.member_id,
                    run: () => remove(entry.member_id),
                  })
                }
              >
                {copy.remove}
              </Button>
            )}
            {permissions.lastOwner(entry) && (
              <span className="w-full text-xs text-muted-foreground">
                {copy.lastOwner}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function OrgMemberForm({
  orgMembers,
  departments = [],
  actor,
  copy,
  action,
  save,
}: {
  orgMembers: OrgMember[];
  departments?: readonly OrgDepartment[];
  actor: string;
  copy: OrgCopy;
  action: OrgAction;
  save: (entry: OrgMember) => Promise<unknown>;
}) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"human" | "agent">("human");
  const [role, setRole] = useState<OrgRole>("member");
  const [departmentId, setDepartmentId] = useState("");
  const [title, setTitle] = useState("");
  const agentsQuery = useQuery({
    queryKey: ["org-agent-picker"],
    queryFn: async () => {
      try {
        return await listAgents();
      } catch {
        return [];
      }
    },
    enabled: kind === "agent",
    retry: false,
    staleTime: 30_000,
  });
  const permissions = membershipPermissions(orgMembers, actor);
  const existing = orgMembers.find((member) => member.member_id === id.trim());
  const allowed =
    permissions.manage &&
    (role !== "owner" || permissions.owner) &&
    (!existing || permissions.canSave(existing, role));
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/20 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!id.trim() || !allowed || action.busy) return;
        const entry: OrgMember = {
          member_id: id.trim(),
          display_name: name.trim(),
          kind,
          role,
          department_id: departmentId || null,
          title: title.trim(),
        };
        if (existing)
          action.request({
            title: copy.confirmRole,
            description: `${entry.member_id}: ${copy[existing.role]} → ${copy[role]}`,
            destructive: false,
            run: () => save(entry),
          });
        else
          void action.run(async () => {
            await save(entry);
            setId("");
            setName("");
            setTitle("");
          });
      }}
    >
      {kind === "agent" && (agentsQuery.data?.length ?? 0) > 0 && (
        <label className="grid w-full gap-1 text-sm">
          <span className="font-medium">{copy.selectAiEmployee}</span>
          <select
            aria-label={copy.selectAiEmployee}
            className={selectClass}
            value={id}
            onChange={(event) => {
              const pickedId = event.target.value;
              setId(pickedId);
              const found = (agentsQuery.data ?? []).find(
                (a) => a.name === pickedId,
              );
              if (found) {
                setName(found.display_name || found.name);
                if (!title && found.description) {
                  setTitle(found.description.slice(0, 24));
                }
              }
            }}
          >
            <option value="">{copy.selectAiEmployee}…</option>
            {(agentsQuery.data ?? []).map((agent) => (
              <option key={agent.name} value={agent.name}>
                {agent.display_name || agent.name} ({agent.name})
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="min-w-0 flex-1 basis-40 space-y-1 text-sm">
        <span className="block font-medium">{copy.memberId}</span>
        <Input required value={id} onChange={(e) => setId(e.target.value)} />
      </label>
      <label className="min-w-0 flex-1 basis-40 space-y-1 text-sm">
        <span className="block font-medium">{copy.displayName}</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {departments.length > 0 && (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{copy.department}</span>
          <select
            aria-label={copy.department}
            className={selectClass}
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
          >
            <option value="">{copy.unassigned}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="min-w-0 flex-1 basis-32 space-y-1 text-sm">
        <span className="block font-medium">{copy.jobTitle}</span>
        <Input
          aria-label={copy.jobTitle}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{copy.kind}</span>
        <select
          className={selectClass}
          value={kind}
          onChange={(e) => {
            if (e.target.value === "human" || e.target.value === "agent")
              setKind(e.target.value);
          }}
        >
          <option value="human">{copy.human}</option>
          <option value="agent">{copy.agent}</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{copy.role}</span>
        <select
          className={selectClass}
          value={role}
          onChange={(e) => {
            if (isOrgRole(e.target.value)) setRole(e.target.value);
          }}
        >
          <RoleOptions copy={copy} owner={permissions.owner} />
        </select>
      </label>
      <Button disabled={!allowed || !id.trim() || action.busy}>
        {copy.addMember}
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        {copy.identityHint}
      </p>
    </form>
  );
}
