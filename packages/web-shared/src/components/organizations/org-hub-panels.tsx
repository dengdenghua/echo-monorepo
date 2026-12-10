import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2Icon,
  LinkIcon,
  MessageSquareIcon,
  SearchIcon,
  ShieldCheckIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InviteDialog } from "@/components/workspace/collab/invite-dialog";
import { TeamMembersDialog } from "@/components/workspace/collab/team-members-dialog";
import { listAgents } from "@/core/agents/api";
import {
  applyOrgBlueprint,
  createOrganization,
  listOrgBlueprints,
  redeemOrgInvite,
  type Organization,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import {
  createTeam,
  dispatchTeamUpdated,
  fetchTeams,
  readTeamParticipantIdForTeam,
  writePreferredTeam,
  type Team,
} from "@/core/teams";

/** Extract a raw invite token from either a full URL, hash route, or token string. */
export function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const queryIndex = trimmed.indexOf("?");
  if (queryIndex >= 0) {
    const params = new URLSearchParams(trimmed.slice(queryIndex + 1));
    const token = params.get("token") ?? params.get("org_invite");
    return token?.trim() ?? "";
  }

  try {
    const parsed = new URL(trimmed);
    const direct =
      parsed.searchParams.get("token")?.trim() ??
      parsed.searchParams.get("org_invite")?.trim();
    if (direct) return direct;
    const hashQuery = parsed.hash.indexOf("?");
    if (hashQuery >= 0) {
      const hParams = new URLSearchParams(parsed.hash.slice(hashQuery + 1));
      const fromHash = hParams.get("token") ?? hParams.get("org_invite");
      return fromHash?.trim() ?? "";
    }
    return "";
  } catch {
    if (/[/?#:\s]/.test(trimmed)) return "";
    return trimmed;
  }
}

export function OrgInvitesPanel({
  actor,
  copy,
}: {
  actor: string;
  copy: OrgCopy;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [inviteInput, setInviteInput] = useState("");
  const [linkError, setLinkError] = useState("");
  const [joinNotice, setJoinNotice] = useState("");
  const [inviteTarget, setInviteTarget] = useState<Team | null>(null);

  const teamsQuery = useQuery({
    queryKey: ["org-hub-teams", actor],
    queryFn: fetchTeams,
    retry: false,
  });

  const handleJoinSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const token = extractInviteToken(inviteInput);
    if (!token) {
      setLinkError(copy.invalidInviteLink);
      return;
    }
    setLinkError("");
    setJoinNotice("");
    if (token.startsWith("org_inv_")) {
      try {
        const res = await redeemOrgInvite(token);
        void queryClient.invalidateQueries({ queryKey: ["organizations"] });
        setJoinNotice(`${copy.joinedOrgSuccess}: ${res.organization.name}`);
        setInviteInput("");
      } catch (err) {
        setLinkError(err instanceof Error ? err.message : copy.failed);
      }
      return;
    }
    void navigate(`/workspace/team/join?token=${encodeURIComponent(token)}`);
  };

  const teams = teamsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-xl font-semibold">{copy.invites}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {copy.invitesDirectoryHint}
        </p>
      </header>

      <section
        aria-label={copy.joinByLinkTitle}
        className="workspace-panel space-y-3 rounded-xl border border-border p-5"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-amber-500/12 text-amber-700 dark:text-amber-300">
            <LinkIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{copy.joinByLinkTitle}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {copy.joinByLinkHint}
            </p>
          </div>
        </div>
        <form
          className="flex flex-wrap items-center gap-2.5"
          onSubmit={(e) => void handleJoinSubmit(e)}
        >
          <Input
            aria-label={copy.joinByLinkTitle}
            placeholder={copy.joinByLinkPlaceholder}
            value={inviteInput}
            onChange={(event) => {
              setInviteInput(event.target.value);
              if (linkError) setLinkError("");
            }}
            className="min-w-0 flex-1 basis-64"
          />
          <Button type="submit">{copy.joinNow}</Button>
        </form>
        {joinNotice && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">
            {joinNotice}
          </p>
        )}
        {linkError && (
          <p role="alert" className="text-xs text-destructive">
            {linkError}
          </p>
        )}
      </section>

      <section aria-label={copy.teams} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{copy.teams}</h3>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={teamsQuery.isFetching}
            onClick={() => void teamsQuery.refetch()}
          >
            {copy.refresh}
          </Button>
        </div>
        {teamsQuery.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            {copy.loading}
          </p>
        )}
        {teamsQuery.data && !teams.length && (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {copy.noTeamsYet}
          </p>
        )}
        {teams.length > 0 && (
          <ul className="divide-y rounded-xl border border-border bg-card">
            {teams.map((team) => (
              <li
                key={team.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {team.name}
                    </span>
                    <Badge variant="secondary" className="text-xs">
                      {team.is_project_group
                        ? copy.projectGroupBadge
                        : copy.collabTeamBadge}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {copy.memberCountLabel}:{" "}
                    {(team.participants?.filter((p) => p.status !== "removed")
                      .length ?? 0) + team.members.length}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setInviteTarget(team)}
                >
                  <UserPlusIcon className="mr-1.5 size-3.5" />
                  {copy.manageInvites}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {inviteTarget && (
        <InviteDialog
          open={Boolean(inviteTarget)}
          onOpenChange={(open) => {
            if (!open) setInviteTarget(null);
          }}
          roomId={inviteTarget.id}
          threadId={inviteTarget.thread_id}
        />
      )}
    </div>
  );
}

export function OrgCreateJoinPanel({
  actor,
  copy,
  onOrgCreated,
}: {
  actor: string;
  copy: OrgCopy;
  onOrgCreated: (org: Organization) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [orgName, setOrgName] = useState("");
  const [blueprintId, setBlueprintId] = useState("");
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgErr, setOrgErr] = useState("");

  const [teamName, setTeamName] = useState("");
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamErr, setTeamErr] = useState("");

  const [joinInput, setJoinInput] = useState("");
  const [joinErr, setJoinErr] = useState("");
  const [joinSuccess, setJoinSuccess] = useState("");

  const blueprintsQuery = useQuery({
    queryKey: ["org-hub-blueprints"],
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

  const agentsQuery = useQuery({
    queryKey: ["org-hub-agents"],
    queryFn: ({ signal }) => listAgents({ signal }),
    retry: false,
  });

  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);

  const toggleAgent = (agentName: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(agentName)
        ? prev.filter((id) => id !== agentName)
        : [...prev, agentName],
    );
  };

  const handleCreateOrg = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!orgName.trim() || !actor || orgBusy) return;
    setOrgBusy(true);
    setOrgErr("");
    try {
      const created = await createOrganization(orgName.trim(), actor);
      if (blueprintId) {
        await applyOrgBlueprint(created.id, blueprintId);
      }
      setOrgName("");
      setBlueprintId("");
      onOrgCreated(created);
    } catch (failure) {
      setOrgErr(failure instanceof Error ? failure.message : copy.failed);
    } finally {
      setOrgBusy(false);
    }
  };

  const handleCreateTeam = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!teamName.trim() || teamBusy) return;
    setTeamBusy(true);
    setTeamErr("");
    try {
      const picked = agents.filter((agent) =>
        selectedAgentIds.includes(agent.name),
      );
      const leaderId = picked[0]?.name ?? agents[0]?.name ?? null;
      const team = await createTeam({
        name: teamName.trim(),
        members: picked,
        leaderId,
      });
      writePreferredTeam(team);
      dispatchTeamUpdated(team);
      window.dispatchEvent(new Event("echo:teams-refresh"));
      setTeamName("");
      setSelectedAgentIds([]);
      const target = team.thread_id?.trim()
        ? `/workspace/realtime/${encodeURIComponent(team.thread_id.trim())}`
        : "/workspace/realtime/new";
      void navigate(target);
    } catch (failure) {
      setTeamErr(failure instanceof Error ? failure.message : copy.failed);
    } finally {
      setTeamBusy(false);
    }
  };

  const handleJoin = async (event: React.FormEvent) => {
    event.preventDefault();
    const token = extractInviteToken(joinInput);
    if (!token) {
      setJoinErr(copy.invalidInviteLink);
      return;
    }
    setJoinErr("");
    setJoinSuccess("");
    if (token.startsWith("org_inv_")) {
      try {
        const res = await redeemOrgInvite(token);
        void queryClient.invalidateQueries({ queryKey: ["organizations"] });
        setJoinSuccess(`${copy.joinedOrgSuccess}: ${res.organization.name}`);
        setJoinInput("");
        onOrgCreated(res.organization);
      } catch (err) {
        setJoinErr(err instanceof Error ? err.message : copy.failed);
      }
      return;
    }
    void navigate(`/workspace/team/join?token=${encodeURIComponent(token)}`);
  };

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-xl font-semibold">{copy.createOrJoin}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{copy.intro}</p>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <section
          aria-label={copy.create}
          className="workspace-panel space-y-4 rounded-xl border border-border p-5"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary">
              <Building2Icon className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold">{copy.create}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {copy.createOrgHint}
              </p>
            </div>
          </div>

          {actor ? (
            <form className="space-y-3" onSubmit={(e) => void handleCreateOrg(e)}>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">{copy.name}</span>
                <Input
                  required
                  maxLength={256}
                  value={orgName}
                  onChange={(event) => setOrgName(event.target.value)}
                />
              </label>
              {(blueprintsQuery.data?.length ?? 0) > 0 && (
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">{copy.blueprintLabel}</span>
                  <select
                    aria-label={copy.blueprintLabel}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={blueprintId}
                    onChange={(event) => setBlueprintId(event.target.value)}
                  >
                    <option value="">{copy.blankOrg}</option>
                    {(blueprintsQuery.data ?? []).map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.name} ({bp.department_count} {copy.deptCountLabel} · {bp.channel_count} {copy.channelCountLabel})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {orgErr && (
                <p role="alert" className="text-xs text-destructive">
                  {orgErr}
                </p>
              )}
              <Button disabled={!orgName.trim() || orgBusy}>
                {copy.create}
              </Button>
            </form>
          ) : (
            <div className="space-y-3 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
              <p>{copy.signedIn}</p>
              <Button asChild size="sm" variant="outline">
                <Link to="/login">{copy.signInAction}</Link>
              </Button>
            </div>
          )}
        </section>

        <section
          aria-label={copy.createTeamTitle}
          className="workspace-panel space-y-4 rounded-xl border border-border p-5"
        >
          <div className="flex items-start gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
              <UsersIcon className="size-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold">{copy.createTeamTitle}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {copy.createTeamHint}
              </p>
            </div>
          </div>

          <form className="space-y-3" onSubmit={(e) => void handleCreateTeam(e)}>
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">{copy.teamNameLabel}</span>
              <Input
                required
                placeholder={copy.teamNamePlaceholder}
                value={teamName}
                onChange={(event) => setTeamName(event.target.value)}
              />
            </label>

            {agents.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted-foreground">
                  {copy.selectAiMembers}
                </span>
                <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto py-0.5">
                  {agents.map((agent) => {
                    const selected = selectedAgentIds.includes(agent.name);
                    return (
                      <button
                        key={agent.name}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleAgent(agent.name)}
                        className={
                          selected
                            ? "rounded-md border border-primary bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                            : "rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                        }
                      >
                        {agent.display_name || agent.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {teamErr && (
              <p role="alert" className="text-xs text-destructive">
                {teamErr}
              </p>
            )}
            <Button disabled={!teamName.trim() || teamBusy}>
              {copy.createTeamAction}
            </Button>
          </form>
        </section>
      </div>

      <section
        aria-label={copy.joinByLinkTitle}
        className="workspace-panel space-y-3 rounded-xl border border-border p-5"
      >
        <h3 className="text-sm font-semibold">{copy.joinByLinkTitle}</h3>
        <form
          className="flex flex-wrap items-center gap-2.5"
          onSubmit={(e) => void handleJoin(e)}
        >
          <Input
            aria-label={copy.joinByLinkTitle}
            placeholder={copy.joinByLinkPlaceholder}
            value={joinInput}
            onChange={(event) => {
              setJoinInput(event.target.value);
              if (joinErr) setJoinErr("");
            }}
            className="min-w-0 flex-1 basis-64"
          />
          <Button type="submit" variant="outline">
            {copy.joinNow}
          </Button>
        </form>
        {joinSuccess && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">
            {joinSuccess}
          </p>
        )}
        {joinErr && (
          <p role="alert" className="text-xs text-destructive">
            {joinErr}
          </p>
        )}
      </section>
    </div>
  );
}

export function OrgTeamsDirectoryPanel({
  actor,
  copy,
}: {
  actor: string;
  copy: OrgCopy;
}) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [membersTeam, setMembersTeam] = useState<Team | null>(null);
  const [inviteTeam, setInviteTeam] = useState<Team | null>(null);

  const teamsQuery = useQuery({
    queryKey: ["org-hub-teams", actor],
    queryFn: fetchTeams,
    retry: false,
  });

  const filtered = useMemo(() => {
    const list = teamsQuery.data ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (team) =>
        team.name.toLowerCase().includes(q) ||
        team.members.some((m) =>
          (m.display_name || m.name).toLowerCase().includes(q),
        ),
    );
  }, [teamsQuery.data, search]);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{copy.teams}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {copy.teamsDirectoryHint}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={teamsQuery.isFetching}
          onClick={() => void teamsQuery.refetch()}
        >
          {copy.refresh}
        </Button>
      </header>

      <div className="relative max-w-sm">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label={copy.searchPlaceholder}
          placeholder={copy.searchPlaceholder}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="pl-9"
        />
      </div>

      {teamsQuery.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {copy.loading}
        </p>
      )}
      {teamsQuery.error && (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-destructive">{copy.failed}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void teamsQuery.refetch()}
          >
            {copy.retry}
          </Button>
        </div>
      )}
      {teamsQuery.data && !filtered.length && (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {copy.noTeamsYet}
        </p>
      )}
      {filtered.length > 0 && (
        <ul className="space-y-3">
          {filtered.map((team) => {
            const humans = (team.participants ?? []).filter(
              (p) => p.status !== "removed",
            );
            const target = team.thread_id?.trim()
              ? `/workspace/realtime/${encodeURIComponent(team.thread_id.trim())}`
              : "/workspace/realtime/new";
            return (
              <li
                key={team.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold">
                      {team.name}
                    </span>
                    <Badge variant="secondary" className="text-xs">
                      {team.is_project_group
                        ? copy.projectGroupBadge
                        : copy.collabTeamBadge}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>
                      {copy.human}: {humans.length}
                    </span>
                    <span>·</span>
                    <span>
                      {copy.agent}: {team.members.length}
                    </span>
                    {team.members.slice(0, 4).map((member) => (
                      <Badge
                        key={member.name}
                        variant="outline"
                        className="text-xs font-normal"
                      >
                        {member.display_name || member.name}
                      </Badge>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setMembersTeam(team)}
                  >
                    <ShieldCheckIcon className="mr-1.5 size-3.5" />
                    {copy.manageMembers}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setInviteTeam(team)}
                  >
                    <UserPlusIcon className="mr-1.5 size-3.5" />
                    {copy.manageInvites}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      writePreferredTeam(team);
                      dispatchTeamUpdated(team);
                      void navigate(target);
                    }}
                  >
                    <MessageSquareIcon className="mr-1.5 size-3.5" />
                    {copy.openChat}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {membersTeam && (
        <TeamMembersDialog
          open={Boolean(membersTeam)}
          onOpenChange={(open) => {
            if (!open) setMembersTeam(null);
          }}
          team={membersTeam}
          currentParticipantId={readTeamParticipantIdForTeam(membersTeam)}
          onTeamChange={(updated) => {
            setMembersTeam(updated);
            void teamsQuery.refetch();
          }}
        />
      )}

      {inviteTeam && (
        <InviteDialog
          open={Boolean(inviteTeam)}
          onOpenChange={(open) => {
            if (!open) setInviteTeam(null);
          }}
          roomId={inviteTeam.id}
          threadId={inviteTeam.thread_id}
        />
      )}
    </div>
  );
}
