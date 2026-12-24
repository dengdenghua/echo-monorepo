import { DownloadIcon, ShieldCheckIcon, TvIcon, UsersIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  exportPortableIdentity,
  fetchEchoIdentityMe,
  fetchMemoryDomains,
  updateFactPermissions,
  type EchoIdentityMeResponse,
  type MemoryDomainsSummary,
} from "@/core/memory/identity-consent-api";
import type { MemoryDomain, MemoryFact } from "@/core/memory/types";
import { cn } from "@/lib/utils";

const DOMAIN_LABELS: ReadonlyArray<{ id: MemoryDomain; label: string }> = [
  { id: "identity", label: "身份" },
  { id: "preference", label: "偏好" },
  { id: "relationship", label: "关系" },
  { id: "event", label: "事件" },
  { id: "project", label: "项目" },
  { id: "goal", label: "目标" },
];

const SPACE_KIND_LABELS: Record<string, string> = {
  personal: "个人空间",
  household: "家庭空间",
  organization: "组织",
  collaboration: "协作",
};

export function IdentityMemoryGovernanceCard({
  facts,
  onChanged,
  defaultExpanded = true,
}: {
  facts: MemoryFact[];
  onChanged?: () => void;
  defaultExpanded?: boolean;
}) {
  const [identity, setIdentity] = useState<EchoIdentityMeResponse | null>(null);
  const [domains, setDomains] = useState<MemoryDomainsSummary | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.all([fetchEchoIdentityMe(), fetchMemoryDomains()]).then(
      ([idRes, domRes]) => {
        if (!active) return;
        setIdentity(idRes);
        setDomains(domRes);
      },
    );
    return () => {
      active = false;
    };
  }, [facts.length]);

  const handleExportIdentity = async () => {
    const bundle = await exportPortableIdentity();
    if (!bundle) {
      toast.error("导出可移植身份失败");
      return;
    }
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "echo-identity.json";
    link.click();
    URL.revokeObjectURL(url);
    toast.success("已导出可移植身份 echo-identity.json");
  };

  const handleTogglePerm = async (
    fact: MemoryFact,
    field: "allow_ai_use" | "allow_family_view" | "allow_big_screen" | "revoked",
  ) => {
    const current = fact.permissions;
    const prevValue =
      field === "allow_ai_use"
        ? (current?.allow_ai_use ?? true)
        : field === "allow_family_view"
          ? (current?.allow_family_view ?? fact.visibility === "team")
          : field === "allow_big_screen"
            ? (current?.allow_big_screen ?? false)
            : (current?.revoked ?? false);
    const key = `${fact.id}:${field}`;
    setBusyKey(key);
    const ok = await updateFactPermissions(fact.id, { [field]: !prevValue });
    setBusyKey(null);
    if (!ok) {
      toast.error("更新授权失败");
      return;
    }
    toast.success("记忆授权已更新");
    const refreshed = await fetchMemoryDomains();
    if (refreshed) setDomains(refreshed);
    onChanged?.();
  };

  const activeFacts = facts.filter(
    (item) => String(item.status ?? "active") === "active",
  );
  const displayFacts = showAll ? activeFacts : activeFacts.slice(0, 5);

  if (!identity && !domains && activeFacts.length === 0) {
    return null;
  }

  return (
    <div
      className="space-y-4 rounded-lg border bg-card p-5"
      data-testid="identity-memory-governance-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon className="size-4 text-primary" />
            <h3 className="text-sm font-medium">
              Echo 身份与记忆三维授权
            </h3>
            {identity ? (
              <Badge variant="outline" className="text-micro font-normal">
                {identity.person.display_name} · {identity.person.person_id}
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            分别控制 AI 推理使用、家人可见、客厅大屏展示与随时撤销；身份独立于单一 NAS 账号。
          </p>
        </div>
        {identity ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void handleExportIdentity()}
            data-testid="btn-export-echo-identity"
          >
            <DownloadIcon className="mr-1.5 size-3.5" />
            导出可移植身份
          </Button>
        ) : null}
      </div>

      {identity && identity.spaces.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {identity.spaces.map((sp) => (
            <Badge
              key={sp.space_id}
              variant="secondary"
              className="text-micro font-normal"
            >
              {SPACE_KIND_LABELS[sp.kind] ?? sp.kind} · {sp.name}
            </Badge>
          ))}
          <span className="ml-1 text-micro text-muted-foreground">
            已绑定 {identity.bindings.length} 个设备/账号
          </span>
        </div>
      ) : null}

      {domains ? (
        <div className="flex flex-wrap gap-1.5" data-testid="memory-domain-chips">
          {DOMAIN_LABELS.map((dom) => (
            <span
              key={dom.id}
              className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 text-micro text-foreground"
            >
              {dom.label} ({domains.domains[dom.id]})
            </span>
          ))}
          {domains.revoked_count > 0 ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-micro text-amber-700 dark:text-amber-300">
              已撤销 ({domains.revoked_count})
            </span>
          ) : null}
        </div>
      ) : null}

      {activeFacts.length > 0 ? (
        <div className="space-y-2 border-t pt-3">
          {!expanded ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setExpanded(true)}
            >
              管理单条记忆三维授权（{activeFacts.length}）
            </Button>
          ) : (
            <>
              {displayFacts.map((fact) => {
                const perms = fact.permissions;
                const aiOn = perms?.allow_ai_use ?? true;
                const familyOn = perms?.allow_family_view ?? fact.visibility === "team";
                const bigScreenOn = perms?.allow_big_screen ?? false;
                const revoked = perms?.revoked ?? false;
                return (
                  <div
                    key={fact.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "truncate text-xs font-medium",
                          revoked && "line-through text-muted-foreground",
                        )}
                      >
                        {fact.content}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        disabled={busyKey === `${fact.id}:allow_ai_use`}
                        aria-pressed={aiOn}
                        onClick={() => void handleTogglePerm(fact, "allow_ai_use")}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-micro transition-colors",
                          aiOn
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border/60 text-muted-foreground",
                        )}
                      >
                        AI 推理
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `${fact.id}:allow_family_view`}
                        aria-pressed={familyOn}
                        onClick={() => void handleTogglePerm(fact, "allow_family_view")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro transition-colors",
                          familyOn
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-border/60 text-muted-foreground",
                        )}
                      >
                        <UsersIcon className="size-3" />
                        家人可见
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `${fact.id}:allow_big_screen`}
                        aria-pressed={bigScreenOn}
                        onClick={() => void handleTogglePerm(fact, "allow_big_screen")}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro transition-colors",
                          bigScreenOn
                            ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                            : "border-border/60 text-muted-foreground",
                        )}
                      >
                        <TvIcon className="size-3" />
                        客厅大屏
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `${fact.id}:revoked`}
                        aria-pressed={revoked}
                        onClick={() => void handleTogglePerm(fact, "revoked")}
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-micro transition-colors",
                          revoked
                            ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "border-border/60 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {revoked ? "已撤销" : "撤销"}
                      </button>
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center gap-2">
                {activeFacts.length > 5 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                    onClick={() => setShowAll((prev) => !prev)}
                  >
                    {showAll ? "收起部分记忆" : `展开全部 ${activeFacts.length} 条记忆授权`}
                  </Button>
                ) : null}
                {!defaultExpanded ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-xs text-muted-foreground"
                    onClick={() => setExpanded(false)}
                  >
                    收起授权面板
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
