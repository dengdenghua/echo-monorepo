import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getOrgAudit } from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { selectClass } from "./member-controls";

const AUDIT_EVENT_OPTIONS = [
  "",
  "org_create",
  "org_update",
  "org_member_add",
  "org_member_role_change",
  "org_member_remove",
  "org_department_create",
  "org_department_update",
  "org_department_delete",
  "org_channel_create",
  "org_channel_update",
  "org_channel_delete",
  "channel_member_add",
  "channel_member_role_change",
  "channel_member_remove",
  "org_invite_create",
  "org_invite_redeem",
  "org_invite_revoke",
  "org_blueprint_apply",
  "org_ssh_create",
  "org_ssh_update",
  "org_ssh_delete",
  "org_ssh_test",
  "org_ssh_register_remote",
  "org_drive_mount_create",
  "org_drive_mount_delete",
  "org_drive_mount_test",
  "org_drive_mkdir",
  "org_drive_upload",
  "org_drive_delete",
];

export function OrgAuditPanel({
  orgId,
  copy,
}: {
  orgId: string;
  copy: OrgCopy;
}) {
  const [eventType, setEventType] = useState("");
  const query = useQuery({
    queryKey: ["org-audit", orgId, eventType],
    queryFn: () => getOrgAudit(orgId, { limit: 60, eventType }),
    retry: false,
  });

  const intact = query.data?.integrity?.ok !== false;
  const events = query.data?.events ?? [];

  return (
    <section aria-label={copy.auditLog} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{copy.auditLog}</h2>
          {query.data && (
            <Badge
              variant={intact ? "outline" : "destructive"}
              className="gap-1 text-xs"
            >
              {intact ? (
                <ShieldCheckIcon className="size-3.5 text-emerald-600" />
              ) : (
                <ShieldAlertIcon className="size-3.5" />
              )}
              {intact ? copy.hmacVerified : copy.hmacFailed}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label={copy.auditLog}
            className={selectClass}
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
          >
            {AUDIT_EVENT_OPTIONS.map((ev) => (
              <option key={ev || "all"} value={ev}>
                {ev || copy.allKind}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {copy.refresh}
          </Button>
        </div>
      </div>

      {query.isPending && <p role="status">{copy.loading}</p>}
      {query.data && events.length === 0 && (
        <p className="text-sm text-muted-foreground">{copy.none}</p>
      )}
      {events.length > 0 && (
        <ul className="divide-y rounded-xl border border-border bg-card">
          {events.map((ev) => (
            <li
              key={ev.event_id}
              className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {ev.event_type}
                  </Badge>
                  <span className="font-medium">{ev.actor || "system"}</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="font-mono text-muted-foreground">{ev.target}</span>
                </div>
                {ev.detail && Object.keys(ev.detail).length > 0 && (
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(ev.detail)}
                  </p>
                )}
              </div>
              <time className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {ev.timestamp}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
