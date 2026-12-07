import { useState } from "react";
import { BotIcon, UserIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  isOrgRole,
  type ChannelMember,
  type OrgMember,
  type OrgRole,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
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
  actor,
  eligible,
  copy,
  action,
  save,
  remove,
}: {
  entries: ChannelMember[];
  details?: readonly OrgMember[];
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
                        {meta.display_name}
                      </span>
                    )}
                  <span className="break-all text-sm text-foreground">
                    {entry.member_id}
                  </span>
                  {meta && (
                    <Badge variant="outline" className="text-xs font-normal">
                      {meta.kind === "human" ? copy.human : copy.agent}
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
  actor,
  copy,
  action,
  save,
}: {
  orgMembers: OrgMember[];
  actor: string;
  copy: OrgCopy;
  action: OrgAction;
  save: (entry: OrgMember) => Promise<unknown>;
}) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"human" | "agent">("human");
  const [role, setRole] = useState<OrgRole>("member");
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
          });
      }}
    >
      <label className="min-w-0 flex-1 basis-40 space-y-1 text-sm">
        <span className="block font-medium">{copy.memberId}</span>
        <Input required value={id} onChange={(e) => setId(e.target.value)} />
      </label>
      <label className="min-w-0 flex-1 basis-40 space-y-1 text-sm">
        <span className="block font-medium">{copy.displayName}</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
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
