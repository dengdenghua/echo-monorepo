import { LoaderCircleIcon, ShieldAlertIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { provisionProjectRoles, type RoleProvision } from "@/core/agents/project-recruitment";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { PendingApproval } from "@/core/realtime/items";
import { addPermissionRule } from "@/core/settings/permissions-api";
import { useI18n } from "@/core/i18n/hooks";
import { approvalCardCopy } from "@/core/i18n/locales/approval-card";
import { workspaceDialogsCopy } from "@/core/i18n/locales/workspace-dialogs";
import { cn } from "@/lib/utils";

import {
  WEB_READ_TOOL_NAMES,
  WEB_SEARCH_TOOL_NAMES,
  canonicalToolName,
} from "./tool-name-groups";

const SHELL_APPROVAL_TOOLS = new Set([
  "bash",
  "shell",
  "exec_shell",
  "shell_command",
  "run_command",
]);
const WRITE_APPROVAL_TOOLS = new Set([
  "write_file",
  "write_text_file",
  "create_file",
]);
const EDIT_APPROVAL_TOOLS = new Set([
  "apply_patch",
  "edit",
  "edit_file",
  "edit_text_file",
  "str_replace",
]);

export type ApprovalRiskTier = "read" | "local_write" | "high_risk";

export function classifyApprovalRisk(
  tool: string | undefined,
  method: PendingApproval["method"],
  argsPreview?: string,
  unconfined?: boolean,
): ApprovalRiskTier {
  if (unconfined) return "high_risk";
  const normalized = canonicalToolName(tool ?? "");
  if (
    WEB_READ_TOOL_NAMES.has(normalized) ||
    WEB_SEARCH_TOOL_NAMES.has(normalized) ||
    normalized === "list_org_agents" ||
    normalized === "list_delegation_routing_rules"
  ) {
    return "read";
  }
  if (normalized === "set_delegation_routing_rule") {
    return "local_write";
  }
  if (
    normalized === "update_org_agent" ||
    normalized === "create_or_clone_org_agent" ||
    normalized === "toggle_org_agent"
  ) {
    return "high_risk";
  }
  if (
    normalized === "read_file" ||
    normalized === "list_dir" ||
    normalized === "glob" ||
    normalized === "grep"
  ) {
    return "read";
  }
  if (WRITE_APPROVAL_TOOLS.has(normalized) || EDIT_APPROVAL_TOOLS.has(normalized)) {
    return "local_write";
  }
  if (
    SHELL_APPROVAL_TOOLS.has(normalized) ||
    method.includes("commandExecution") ||
    /(send|mail|pay|delete|remove|drop|rm\b|browser|click|submit)/i.test(
      `${normalized} ${argsPreview ?? ""}`,
    )
  ) {
    return "high_risk";
  }
  return "local_write";
}

export function approvalToolLabel(
  tool: string | undefined,
  method: PendingApproval["method"],
  t: ReturnType<typeof useI18n>["t"],
  argsPreview?: string,
): string {
  const labels = t.toolApproval.tools;
  const normalized = canonicalToolName(tool ?? "");
  if (SHELL_APPROVAL_TOOLS.has(normalized)) return labels.bash;
  if (WRITE_APPROVAL_TOOLS.has(normalized)) return labels.write_file;
  if (EDIT_APPROVAL_TOOLS.has(normalized)) return labels.str_replace;
  if (WEB_READ_TOOL_NAMES.has(normalized)) return labels.web_read;
  if (WEB_SEARCH_TOOL_NAMES.has(normalized)) return labels.web_search;
  const orgMgmtLabels: Record<string, string> = {
    list_org_agents: "查看组织角色",
    list_delegation_routing_rules: "查看派工路由",
    set_delegation_routing_rule: "配置派工路由",
    update_org_agent: "管理角色配置",
    create_or_clone_org_agent: "创建或克隆角色",
    toggle_org_agent: "启停角色",
  };
  if (normalized in orgMgmtLabels) return orgMgmtLabels[normalized]!;
  const knownTool = (labels as Record<string, string>)[normalized];
  if (knownTool) return knownTool;
  // The runtime sends every Echo tool approval over the command-execution
  // channel, so the method alone does not mean a shell command. Only call it
  // one when there is no tool name or the arguments actually carry a command.
  if (method.includes("commandExecution")) {
    if (!normalized || /["']command["']\s*:/.test(argsPreview ?? "")) {
      return labels.bash;
    }
  } else if (method.includes("fileChange")) {
    return labels.str_replace;
  }
  return t.messageGrouping.runAction;
}

function parsedArgs(preview: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(preview);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : null;
  } catch {
    return null;
  }
}

function quotedField(preview: string, field: string): string | null {
  const match = new RegExp(
    `["']${field}["']\\s*:\\s*["']([^"']+)["']`,
    "i",
  ).exec(preview);
  return match?.[1]?.trim() || null;
}

/** What the card shows under its title: the command, the file, the URL —
 *  never the raw JSON arguments. A file write leads with the file name and
 *  adds its size and first line; the full path stays in ``title``. */
export function approvalArgsSummary(
  params: { tool?: string; argsPreview?: string; detail?: string; command?: string },
  method: PendingApproval["method"],
  lineCount: (count: number) => string,
): { text: string; title: string } {
  const preview = params.argsPreview?.trim();
  if (!preview) {
    const detail = params.command?.trim() || params.detail?.trim() || "";
    return { text: detail, title: detail };
  }
  const tool = canonicalToolName(params.tool ?? "");
  const writes = WRITE_APPROVAL_TOOLS.has(tool) || EDIT_APPROVAL_TOOLS.has(tool);
  const fields = writes
    ? ["path", "file_path", "filepath", "filename"]
    : SHELL_APPROVAL_TOOLS.has(tool) || method.includes("commandExecution")
      ? ["command", "cmd", "path", "url", "query"]
      : ["path", "file_path", "url", "query", "command"];
  const args = parsedArgs(preview);
  for (const field of fields) {
    const value = args ? args[field] : quotedField(preview, field);
    if (typeof value !== "string" || !value.trim()) continue;
    const content = args?.content;
    const target = value.trim();
    if (writes) {
      const name = target.split(/[\\/]/).pop() || target;
      const lines =
        typeof content === "string" && content
          ? content.replace(/\n$/, "").split("\n")
          : [];
      const first = lines.find((line) => line.trim())?.trim() ?? "";
      const text = [name, lines.length ? lineCount(lines.length) : "", first]
        .filter(Boolean)
        .join(" · ");
      return { text, title: [target, first].filter(Boolean).join("\n") };
    }
    return { text: target, title: target };
  }
  // Tool adapters may send a Python-style preview; keep it rather than
  // inventing a command or path.
  return { text: preview, title: preview };
}

export function RealtimeApprovalPrompt({
  approvals,
  resolveApproval,
  className,
  anchorPrefix,
}: {
  approvals: PendingApproval[];
  resolveApproval: (requestId: string | number, accept: boolean, preparedRoles?: Record<string, string>) => void;
  className?: string;
  anchorPrefix?: string;
}) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const dialogCopy = workspaceDialogsCopy(locale).approvalDialog;
  const cardCopy = approvalCardCopy(locale);
  const [busy, setBusy] = useState<string | number | null>(null);
  const inFlight = useRef(false);
  const liveApprovals = useRef(approvals);
  liveApprovals.current = approvals;
  const [error, setError] = useState<{ id: string | number; message: string } | null>(null);
  const approve = async (approval: PendingApproval, roles?: RoleProvision[]) => {
    if (inFlight.current) return;
    if (!roles?.length) { resolveApproval(approval.requestId, true); return; }
    inFlight.current = true;
    setBusy(approval.requestId);
    setError(null);
    try {
      const prepared = await provisionProjectRoles(roles, () => liveApprovals.current.some(item => item.requestId === approval.requestId));
      resolveApproval(approval.requestId, true, prepared);
    } catch (e) {
      setError({ id: approval.requestId, message: e instanceof Error ? e.message : String(e) });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };
  const alwaysAllowTool = async (approval: PendingApproval, toolName: string) => {
    if (inFlight.current) return;
    const normalized = canonicalToolName(toolName);
    if (!normalized) return;
    inFlight.current = true;
    setBusy(approval.requestId);
    setError(null);
    try {
      await addPermissionRule({
        effect: "allow",
        tool: normalized,
        args_contains: "",
        reason: isZh ? "通过审批卡「始终允许此类」授权" : "Always allowed from approval prompt",
      });
      toast.success(
        isZh ? `已记住：始终允许「${normalized}」` : `Always allow enabled for ${normalized}`,
      );
      resolveApproval(approval.requestId, true);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError({ id: approval.requestId, message });
      toast.error(message);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };
  if (approvals.length === 0) return null;

  return (
    <div
      className={cn(
        "mx-1 max-h-44 space-y-1.5 overflow-y-auto overscroll-contain",
        className,
      )}
    >
      {approvals.map((approval) => {
        const params = approval.params as {
          tool?: string;
          argsPreview?: string;
          detail?: string;
          unconfined?: boolean;
          roleProvisions?: RoleProvision[];
          staffingReview?: { role: string; name: string; source: string; responsibilities: string; phases: number[] }[];
        };
        const toolLabel = approvalToolLabel(
          params.tool,
          approval.method,
          t,
          params.argsPreview,
        );
        const summary = approvalArgsSummary(
          params,
          approval.method,
          cardCopy.lineCount,
        );
        const label = `${toolLabel} · ${t.toolApproval.requiresApproval}`;
        const cardId = `${anchorPrefix ?? "approval"}-${approval.requestId}`;
        const labelId = `${cardId}-label`;
        if (params.tool?.startsWith("project_")) {
          // Queue project dialogs rather than stacking multiple modal overlays.
          if (approvals.find(item => String(item.params.tool ?? "").startsWith("project_")) !== approval) return null;
          const roles = params.tool === "project_initiation" ? params.roleProvisions : undefined;
          return (
            <Dialog key={String(approval.requestId)} open>
              <DialogContent id={cardId} tabIndex={-1} showCloseButton={false} className="flex max-h-[85dvh] flex-col sm:max-w-2xl" onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
                <DialogTitle>{label}</DialogTitle>
                <DialogDescription>{params.tool === "project_acceptance"
                  ? dialogCopy.acceptanceDesc
                  : params.tool === "project_budget"
                    ? dialogCopy.budgetDesc
                    : dialogCopy.defaultDesc}</DialogDescription>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                  {!!params.staffingReview?.length && <ul className="space-y-2">
                    {params.staffingReview.map((role, index) => <li key={index} className="rounded-lg border p-3 text-sm">
                      <div className="flex items-center justify-between gap-2"><strong>{role.name} · {role.role}</strong><span className="rounded bg-muted px-2 py-0.5 text-xs">{dialogCopy.roleSources[role.source] ?? role.source}</span></div>
                      <p className="mt-1 text-muted-foreground">{role.responsibilities}</p>
                      <p className="mt-1 text-xs">{dialogCopy.stages}：{role.phases.join(", ")}</p>
                    </li>)}
                  </ul>}
                  <section aria-labelledby={labelId}><h3 id={labelId} className="sr-only">{label}</h3><p className="whitespace-pre-wrap text-sm leading-6">{summary.text}</p></section>
                </div>
                {error?.id === approval.requestId && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
                <div className="flex shrink-0 justify-end gap-2 border-t pt-3">
                  <Button variant="outline" disabled={busy !== null} onClick={() => resolveApproval(approval.requestId, false)}>{t.toolApproval.reject}</Button>
                  <Button disabled={busy !== null} aria-busy={busy === approval.requestId} onClick={() => void approve(approval, roles)}>
                    {busy === approval.requestId && <LoaderCircleIcon className="size-4 animate-spin" />}
                    {busy === approval.requestId ? dialogCopy.preparingRoles : t.toolApproval.approve}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          );
        }
        const riskTier = classifyApprovalRisk(
          params.tool,
          approval.method,
          params.argsPreview,
          params.unconfined,
        );
        const riskLabel =
          riskTier === "high_risk"
            ? isZh
              ? "高风险"
              : "High risk"
            : riskTier === "read"
              ? isZh
                ? "只读"
                : "Read-only"
              : isZh
                ? "本地变更"
                : "Local change";
        const canAlwaysAllow = Boolean(canonicalToolName(params.tool ?? ""));
        return (
          <section
            key={String(approval.requestId)}
            id={cardId}
            tabIndex={-1}
            aria-labelledby={labelId}
            className="group/approval grid min-h-14 grid-cols-1 items-center gap-2 rounded-xl border border-warning/20 bg-background/95 px-3 py-2 shadow-sm focus:ring-2 focus:ring-inset focus:ring-warning sm:grid-cols-[minmax(0,1fr)_auto]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <ShieldAlertIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-warning"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p
                    id={labelId}
                    className="truncate text-[13px] font-medium leading-5 text-foreground"
                  >
                    {label}
                  </p>
                  <Badge
                    variant={riskTier === "high_risk" ? "destructive" : "outline"}
                    className={cn(
                      "h-4 shrink-0 px-1.5 text-[10px] font-medium",
                      riskTier === "high_risk" &&
                        "border-warning/40 bg-warning/15 text-warning hover:bg-warning/15",
                    )}
                  >
                    {riskLabel}
                  </Badge>
                </div>
                {summary.text ? (
                  <code
                    className={cn("block text-mini leading-4 text-muted-foreground",
                      "truncate font-mono group-focus-within/approval:whitespace-pre-wrap group-focus-within/approval:break-all")}
                    title={summary.title}
                  >
                    {summary.text}
                  </code>
                ) : null}
                {params.unconfined ? (
                  <p className="text-xs leading-4 text-warning">
                    {cardCopy.unconfined}
                  </p>
                ) : null}
                {error?.id === approval.requestId ? <p role="alert" className="text-xs text-destructive">{error.message}</p> : null}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => resolveApproval(approval.requestId, false)}
                disabled={busy !== null}
                className="text-muted-foreground hover:text-foreground"
              >
                {t.toolApproval.reject}
              </Button>
              {canAlwaysAllow ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void alwaysAllowTool(approval, params.tool!)}
                  disabled={busy !== null}
                  aria-busy={busy === approval.requestId}
                  className="text-xs"
                >
                  {isZh ? "始终允许此类" : "Always allow"}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                onClick={() => void approve(approval, params.tool === "project_initiation" ? params.roleProvisions : undefined)}
                disabled={busy !== null}
                aria-busy={busy === approval.requestId}
              >
                {busy === approval.requestId ? <LoaderCircleIcon className="size-3 animate-spin" /> : null}
                {t.toolApproval.approve}
              </Button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
