import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FolderOpenIcon, HashIcon, MessageSquareIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listAgents } from "@/core/agents/api";
import {
  createOrgChannel,
  deleteOrgChannel,
  listChannelMembers,
  removeChannelMember,
  saveChannelMember,
  syncDepartmentToChannel,
  updateOrgChannel,
  isOrgRole,
  type OrgChannel,
  type OrgDepartment,
  type OrgMember,
  type OrgRole,
} from "@/core/organizations/api";
import { formatOrgActorLabel, type OrgCopy } from "@/core/organizations/copy";
import { membershipPermissions } from "@/core/organizations/permissions";
import {
  createTeam,
  dispatchTeamUpdated,
  writePreferredTeam,
} from "@/core/teams";
import { DepartmentOptions, departmentPath } from "./department-panel";
import { MembershipList, RoleOptions, selectClass } from "./member-controls";
import { orgError, useOrgAction, type OrgAction } from "./use-org-action";

function ChannelAccess({
  channel,
  actor,
  orgMembers,
  departments,
  copy,
  reload,
}: {
  channel: OrgChannel;
  actor: string;
  orgMembers: OrgMember[];
  departments: OrgDepartment[];
  copy: OrgCopy;
  reload: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["org-channel-members", actor, channel.id],
    queryFn: ({ signal }) => listChannelMembers(channel.id, signal),
    retry: false,
  });
  const action = useOrgAction(copy, async () => {
    await query.refetch();
    await reload();
  });
  const [id, setId] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [editName, setEditName] = useState(channel.name);
  const [editDept, setEditDept] = useState(channel.department_id ?? "");
  const [syncDeptId, setSyncDeptId] = useState(channel.department_id ?? "");
  const [launching, setLaunching] = useState(false);

  const entries = query.data ?? [];
  const eligible =
    !!actor && orgMembers.some((entry) => entry.member_id === actor);
  const permissions = membershipPermissions(entries, actor, eligible);
  const existing = entries.find((entry) => entry.member_id === id);
  const allowed =
    permissions.manage &&
    !!id &&
    orgMembers.some((entry) => entry.member_id === id) &&
    (role !== "owner" || permissions.owner) &&
    (!existing || permissions.canSave(existing, role));

  const handleLaunchCollab = async () => {
    if (launching) return;
    setLaunching(true);
    try {
      const channelMemberIds = new Set(entries.map((e) => e.member_id));
      const candidateAgentIds = orgMembers
        .filter(
          (m) =>
            m.kind === "agent" &&
            (channelMemberIds.size === 0 || channelMemberIds.has(m.member_id)),
        )
        .map((m) => m.member_id);
      const allAgents = await listAgents().catch(() => []);
      const picked = allAgents.filter((a) => candidateAgentIds.includes(a.name));
      const team = await createTeam({
        name: channel.name,
        members: picked,
        leaderId: picked[0]?.name ?? null,
      });
      writePreferredTeam(team);
      dispatchTeamUpdated(team);
      window.dispatchEvent(new Event("echo:teams-refresh"));
      const target = team.thread_id?.trim()
        ? `/workspace/realtime/${encodeURIComponent(team.thread_id.trim())}`
        : "/workspace/realtime/new";
      void navigate(target);
    } finally {
      setLaunching(false);
    }
  };

  return (
    <section
      aria-label={`${copy.access}: ${channel.name}`}
      className="space-y-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {copy.access}: {channel.name}
        </h3>
        <Button
          size="sm"
          variant="outline"
          disabled={launching}
          onClick={() => void handleLaunchCollab()}
        >
          <MessageSquareIcon className="size-3.5" aria-hidden="true" />
          {copy.launchCollabRoom}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{copy.accessHint}</p>
      {query.isPending && <p role="status">{copy.loading}</p>}
      {query.error && (
        <p role="alert">
          {orgError(query.error, copy)}{" "}
          <Button variant="outline" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        </p>
      )}
      {query.data && !query.error && (
        <MembershipList
          entries={entries}
          details={orgMembers}
          actor={actor}
          eligible={eligible}
          copy={copy}
          action={action}
          save={(entry) => saveChannelMember(channel.id, entry)}
          remove={(memberId) => removeChannelMember(channel.id, memberId)}
        />
      )}
      {permissions.manage && !query.error && (
        <>
          <form
            className="flex flex-wrap items-end gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!editName.trim() || action.busy) return;
              void action.run(() =>
                updateOrgChannel(channel.id, {
                  name: editName.trim(),
                  department_id: editDept || null,
                }),
              );
            }}
          >
            <Input
              aria-label={`${copy.edit}: ${channel.name}`}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="h-8 min-w-0 flex-1 basis-36 text-xs"
            />
            <select
              aria-label={`${copy.department}: ${channel.name}`}
              className={selectClass}
              value={editDept}
              onChange={(e) => setEditDept(e.target.value)}
            >
              <DepartmentOptions departments={departments} copy={copy} />
            </select>
            <Button size="sm" variant="outline" disabled={action.busy || !editName.trim()}>
              {copy.save}
            </Button>
          </form>

          {departments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5">
              <select
                aria-label={`${copy.syncDeptAccess}: ${channel.name}`}
                className={selectClass}
                value={syncDeptId}
                onChange={(e) => setSyncDeptId(e.target.value)}
              >
                <option value="">{copy.department}…</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={action.busy || !syncDeptId}
                onClick={() =>
                  syncDeptId &&
                  void action.run(() => syncDepartmentToChannel(channel.id, syncDeptId))
                }
              >
                {copy.syncDeptAccess}
              </Button>
            </div>
          )}

          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!allowed || action.busy) return;
              action.request({
                title: copy.confirmRole,
                description: `${channel.name} · ${id}: ${copy[role]}`,
                destructive: false,
                run: () =>
                  saveChannelMember(channel.id, { member_id: id, role }),
              });
            }}
          >
            <label className="grid min-w-0 gap-1 text-sm">
              <span className="font-medium">{copy.memberId}</span>
              <select
                required
                className={selectClass}
                value={id}
                onChange={(event) => setId(event.target.value)}
              >
                <option value="">{copy.memberId}</option>
                {orgMembers.map((entry) => (
                  <option key={entry.member_id} value={entry.member_id}>
                    {formatOrgActorLabel(entry.display_name || entry.member_id)} (
                    {formatOrgActorLabel(entry.member_id)})
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">{copy.role}</span>
              <select
                className={selectClass}
                value={role}
                onChange={(event) => {
                  if (isOrgRole(event.target.value))
                    setRole(event.target.value);
                }}
              >
                <RoleOptions copy={copy} owner={permissions.owner} />
              </select>
            </label>
            <Button disabled={action.busy || !allowed}>{copy.save}</Button>
          </form>
          <Button
            variant="outline"
            size="sm"
            className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={action.busy}
            onClick={() =>
              action.request({
                title: copy.confirmChannel,
                description: `${channel.name}. ${copy.channelCascade}`,
                run: () => deleteOrgChannel(channel.id),
              })
            }
          >
            {copy.delete}
          </Button>
        </>
      )}
      {action.error && (
        <p role="alert" className="text-destructive">
          {action.error}
        </p>
      )}
      {action.dialog}
    </section>
  );
}

export function ChannelPanel({
  orgId,
  channels,
  departments,
  orgMembers,
  actor,
  manage,
  copy,
  action,
  reload,
  onOpenChannelFiles,
}: {
  orgId: string;
  channels: OrgChannel[];
  departments: OrgDepartment[];
  orgMembers: OrgMember[];
  actor: string;
  manage: boolean;
  copy: OrgCopy;
  action: OrgAction;
  reload: () => Promise<unknown>;
  onOpenChannelFiles?: (channelId: string) => void;
}) {
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const departmentId = departments.some((entry) => entry.id === department)
    ? department
    : "";
  const [selected, setSelected] = useState("");
  const channel = channels.find((entry) => entry.id === selected);
  return (
    <section className="space-y-3" aria-label={copy.channels}>
      <h2 className="text-lg font-semibold">{copy.channels}</h2>
      {!channels.length && (
        <p className="text-sm text-muted-foreground">{copy.none}</p>
      )}
      <div
        className={
          channel
            ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]"
            : undefined
        }
      >
        {channels.length > 0 && (
          <ul className="space-y-2">
            {channels.map((entry) => {
              const parent = departments.find(
                (item) => item.id === entry.department_id,
              );
              return (
                <li key={entry.id} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={selected === entry.id}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left text-sm transition-colors hover:bg-muted aria-pressed:border-primary/40 aria-pressed:bg-muted"
                    onClick={() => setSelected(entry.id)}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <HashIcon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium">
                        {entry.name}
                      </span>
                      <span className="block break-words text-xs text-muted-foreground">
                        {parent ? departmentPath(parent, departments) : copy.root}{" "}
                        · {entry.id}
                      </span>
                    </span>
                  </button>
                  {onOpenChannelFiles ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenChannelFiles(entry.id)}
                      className="h-9 shrink-0 px-2.5 text-xs"
                    >
                      <FolderOpenIcon className="mr-1 size-3.5" />
                      {copy.channelFiles}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {channel && (
          <ChannelAccess
            key={`${actor}:${channel.id}`}
            channel={channel}
            actor={actor}
            orgMembers={orgMembers}
            departments={departments}
            copy={copy}
            reload={reload}
          />
        )}
      </div>
      {manage && (
        <form
          className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/20 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim() || action.busy) return;
            void action.run(async () => {
              await createOrgChannel(orgId, name.trim(), departmentId || null);
              setName("");
            });
          }}
        >
          <label className="min-w-0 flex-1 basis-48 space-y-1 text-sm">
            <span className="block font-medium">{copy.name}</span>
            <Input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1 text-sm">
            <span className="font-medium">{copy.departments}</span>
            <select
              className={selectClass}
              value={departmentId}
              onChange={(event) => setDepartment(event.target.value)}
            >
              <DepartmentOptions departments={departments} copy={copy} />
            </select>
          </label>
          <Button disabled={action.busy || !name.trim()}>
            {copy.addChannel}
          </Button>
        </form>
      )}
    </section>
  );
}
