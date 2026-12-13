import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DownloadIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { exportOrgAuditBundle, getOrgAudit } from "@/core/organizations/api";
import { formatOrgActorLabel, type OrgCopy } from "@/core/organizations/copy";
import { selectClass } from "./member-controls";

const AUDIT_EVENT_LABELS: Record<string, string> = {
  org_create: "创建组织",
  org_update: "更新组织",
  org_delete: "删除组织",
  org_department_create: "创建部门",
  org_department_update: "更新部门",
  org_department_delete: "删除部门",
  org_channel_create: "创建频道",
  org_channel_update: "更新频道",
  org_channel_delete: "删除频道",
  org_member_add: "添加组织成员",
  org_member_remove: "移除组织成员",
  org_member_role_change: "变更成员角色",
  channel_member_add: "添加频道成员",
  channel_member_remove: "移除频道成员",
  channel_member_role_change: "变更频道成员角色",
  org_invite_create: "创建邀请",
  org_invite_revoke: "撤销邀请",
  org_invite_redeem: "接受邀请",
  org_blueprint_apply: "应用组织蓝图",
  org_ssh_create: "添加 SSH 主机",
  org_ssh_update: "更新 SSH 主机",
  org_ssh_delete: "删除 SSH 主机",
  org_ssh_test: "测试 SSH 连接",
  org_ssh_register_remote: "注册远程节点",
  org_drive_mount_create: "创建云盘挂载",
  org_drive_mount_delete: "删除云盘挂载",
  org_drive_mount_test: "测试云盘挂载",
  org_drive_mkdir: "新建云盘文件夹",
  org_drive_upload: "上传云盘文件",
  org_drive_edit: "编辑云盘文件",
  org_drive_delete: "删除云盘文件",
  org_drive_rename: "重命名云盘文件",
  org_drive_version_restore: "恢复文件版本",
  org_drive_trash_restore: "从回收站恢复",
  org_drive_trash_purge: "彻底清理回收站",
  org_drive_share_create: "创建云盘分享",
  org_drive_share_revoke: "撤销云盘分享",
  org_drive_share_download: "下载分享文件",
};

const AUDIT_EVENT_OPTIONS = ["", ...Object.keys(AUDIT_EVENT_LABELS)];

export function orgAuditEventLabel(eventType: string): string {
  return AUDIT_EVENT_LABELS[eventType] ?? eventType;
}

export function OrgAuditPanel({
  orgId,
  copy,
  manage = true,
}: {
  orgId: string;
  copy: OrgCopy;
  manage?: boolean;
}) {
  const [eventType, setEventType] = useState("");
  const [exporting, setExporting] = useState<"json" | "csv" | null>(null);
  const query = useQuery({
    queryKey: ["org-audit", orgId, eventType],
    queryFn: () => getOrgAudit(orgId, { limit: 60, eventType }),
    retry: false,
  });

  const intact = query.data?.integrity?.ok !== false;
  const events = query.data?.events ?? [];

  const handleExport = async (format: "json" | "csv") => {
    setExporting(format);
    try {
      const blob = await exportOrgAuditBundle(orgId, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `org-audit-${orgId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`已导出合规审计 (${format.toUpperCase()})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setExporting(null);
    }
  };

  return (
    <section
      aria-label={copy.auditLog}
      data-testid="org-audit-panel"
      className="space-y-3"
    >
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
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={copy.auditLog}
            className="h-8 max-w-full rounded-md border border-input bg-background px-2.5 py-0 text-xs leading-normal text-foreground disabled:opacity-50"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
          >
            {AUDIT_EVENT_OPTIONS.map((ev) => (
              <option key={ev || "all"} value={ev}>
                {ev ? orgAuditEventLabel(ev) : copy.allKind}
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
          {manage ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exporting !== null}
                onClick={() => void handleExport("json")}
              >
                <DownloadIcon className="mr-1 size-3.5" />
                {copy.auditExportJson}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exporting !== null}
                onClick={() => void handleExport("csv")}
              >
                <DownloadIcon className="mr-1 size-3.5" />
                {copy.auditExportCsv}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {query.isPending && <p role="status">{copy.loading}</p>}
      {query.data && events.length === 0 && (
        <p className="text-sm text-muted-foreground">{copy.none}</p>
      )}
      {events.length > 0 && (
        <ul className="max-h-[520px] divide-y overflow-y-auto rounded-xl border border-border bg-card">
          {events.map((ev, idx) => (
            <li
              key={ev.id || ev.event_id || `${ev.event_type}-${idx}`}
              className="flex flex-col gap-1.5 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <Badge
                    variant="secondary"
                    title={ev.event_type}
                    className="text-micro font-medium"
                  >
                    {orgAuditEventLabel(ev.event_type)}
                  </Badge>
                  <span className="font-medium">
                    {formatOrgActorLabel(ev.actor, "system")}
                  </span>
                  <span className="text-muted-foreground">→</span>
                  <span className="font-mono text-muted-foreground">
                    {formatOrgActorLabel(ev.target)}
                  </span>
                </div>
                <time className="shrink-0 font-mono text-micro text-muted-foreground">
                  {ev.applied_at || ev.timestamp || ""}
                </time>
              </div>
              {ev.detail && Object.keys(ev.detail).length > 0 && (
                <details className="text-micro text-muted-foreground">
                  <summary className="cursor-pointer select-none hover:text-foreground">
                    详情
                  </summary>
                  <pre className="mt-1.5 max-h-48 overflow-auto rounded-md border border-border/60 bg-muted/30 p-2 font-mono text-micro text-foreground/85">
                    {JSON.stringify(ev.detail, null, 2)}
                  </pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
