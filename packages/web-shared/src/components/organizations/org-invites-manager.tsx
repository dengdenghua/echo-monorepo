import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CopyIcon, LinkIcon, Trash2Icon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createOrgInvite,
  isOrgRole,
  listOrgInvites,
  revokeOrgInvite,
  type OrgDepartment,
  type OrgRole,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { RoleOptions, selectClass } from "./member-controls";
import type { OrgAction } from "./use-org-action";

export function OrgInvitesManager({
  orgId,
  departments,
  owner,
  manage,
  copy,
  action,
}: {
  orgId: string;
  departments: OrgDepartment[];
  owner: boolean;
  manage: boolean;
  copy: OrgCopy;
  action: OrgAction;
}) {
  const [role, setRole] = useState<OrgRole>("member");
  const [departmentId, setDepartmentId] = useState("");
  const [maxUses, setMaxUses] = useState("5");
  const [copiedToken, setCopiedToken] = useState("");

  const query = useQuery({
    queryKey: ["org-invites", orgId],
    queryFn: () => listOrgInvites(orgId),
    enabled: manage,
    retry: false,
  });

  if (!manage) {
    return (
      <section aria-label={copy.orgInvites} className="space-y-2">
        <h2 className="text-lg font-semibold">{copy.orgInvites}</h2>
        <p className="text-sm text-muted-foreground">{copy.readOnly}</p>
      </section>
    );
  }

  const invites = query.data?.invites ?? [];

  const handleCopy = (token: string) => {
    void navigator.clipboard?.writeText(token).catch(() => {});
    setCopiedToken(token);
  };

  return (
    <section aria-label={copy.orgInvites} className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LinkIcon className="size-4 text-primary" />
          <h2 className="text-lg font-semibold">{copy.orgInvites}</h2>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {copy.refresh}
        </Button>
      </div>

      <form
        className="flex flex-wrap items-end gap-2.5 rounded-xl border border-border bg-muted/20 p-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (action.busy) return;
          void action.run(async () => {
            await createOrgInvite(orgId, {
              role,
              department_id: departmentId || null,
              max_uses: Math.max(1, Number(maxUses) || 5),
              ttl_hours: 72,
            });
            await query.refetch();
          });
        }}
      >
        <label className="grid gap-1 text-xs">
          <span className="font-medium">{copy.role}</span>
          <select
            aria-label={`${copy.orgInvites} ${copy.role}`}
            className={selectClass}
            value={role}
            onChange={(e) => {
              if (isOrgRole(e.target.value)) setRole(e.target.value);
            }}
          >
            <RoleOptions copy={copy} owner={owner} />
          </select>
        </label>
        {departments.length > 0 && (
          <label className="grid gap-1 text-xs">
            <span className="font-medium">{copy.department}</span>
            <select
              aria-label={`${copy.orgInvites} ${copy.department}`}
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
        <label className="grid w-20 gap-1 text-xs">
          <span className="font-medium">次数上限</span>
          <Input
            type="number"
            min={1}
            max={500}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            className="h-9 text-xs"
          />
        </label>
        <Button size="sm" disabled={action.busy}>
          {copy.createInviteToken}
        </Button>
      </form>

      {invites.length === 0 ? (
        <p className="text-sm text-muted-foreground">{copy.none}</p>
      ) : (
        <ul className="divide-y rounded-xl border border-border bg-card">
          {invites.map((inv) => {
            const deptName = inv.department_id
              ? departments.find((d) => d.id === inv.department_id)?.name
              : undefined;
            return (
              <li
                key={inv.token}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                      {inv.token}
                    </code>
                    <Badge variant="outline" className="text-[10px]">
                      {copy[inv.role]}
                    </Badge>
                    {deptName && (
                      <Badge variant="secondary" className="text-[10px]">
                        {deptName}
                      </Badge>
                    )}
                    <Badge variant={inv.revoked ? "destructive" : "secondary"} className="text-[10px]">
                      {inv.revoked ? copy.revoke : `${inv.uses}/${inv.max_uses}`}
                    </Badge>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleCopy(inv.token)}
                  >
                    <CopyIcon className="size-3" />
                    {copiedToken === inv.token ? "✓" : "Token"}
                  </Button>
                  {!inv.revoked && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`${copy.revoke}: ${inv.token}`}
                      onClick={() =>
                        void action.run(async () => {
                          await revokeOrgInvite(orgId, inv.token);
                          await query.refetch();
                        })
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                      {copy.revoke}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
