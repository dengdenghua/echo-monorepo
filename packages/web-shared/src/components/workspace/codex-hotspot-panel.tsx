import { CheckIcon, ChevronDownIcon, CopyIcon, TerminalIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  hotspotModelConfig,
  hotspotOpenCodeConfig,
  hotspotSshTunnelCommand,
} from "@/core/agents/hotspot-config";
import { useI18n } from "@/core/i18n/hooks";

import {
  CodexHotspotUsage,
  type HotspotMember,
  type HotspotUsageEntry,
} from "./codex-hotspot-usage";
import { hotspotAdminRequest } from "./settings/hotspot-api";
import { hotspotSharingCopy } from "./settings/hotspot-copy";

type Status = {
  enabled: boolean;
  port?: number;
  members: HotspotMember[];
  usage?: HotspotUsageEntry[];
};

type Invitation = {
  id: string;
  token: string;
  task_url: string;
  base_url: string;
};

export function CodexHotspotPanel({
  onRoleRegistered,
}: {
  onRoleRegistered?: () => void;
}) {
  const { locale } = useI18n();
  const copy = hotspotSharingCopy(locale).host;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [hours, setHours] = useState(8);
  const [limit, setLimit] = useState(100);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [taskEngine, setTaskEngine] = useState("codex");
  const [model, setModel] = useState("gpt-5.5");
  const [modelEdited, setModelEdited] = useState(false);
  const [guestPort, setGuestPort] = useState(18322);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const hostPort = status?.port ?? 8322;

  const refresh = useCallback(async () => {
    try {
      setStatus(await hotspotAdminRequest<Status>("status"));
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.readStatusFailed);
    }
  }, [copy.readStatusFailed]);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [open, refresh]);

  useEffect(() => {
    if (!open || !status?.enabled) return;
    let alive = true;
    void hotspotAdminRequest<{ models?: unknown }>("models")
      .then((res) => {
        if (!alive || !Array.isArray(res?.models)) return;
        const models = res.models.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        );
        setAvailableModels(models);
        const firstModel = models[0];
        if (!modelEdited && firstModel) {
          setModel(firstModel);
        }
      })
      .catch(() => {
        // Model discovery is best-effort enhancement; older servers omit this endpoint.
      });
    return () => {
      alive = false;
    };
  }, [open, status?.enabled, modelEdited]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.actionFailed);
    } finally {
      setBusy(false);
    }
  };

  const copyPayload = async (key: string, build: () => string) => {
    setError("");
    try {
      const text = build();
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(copy.copied);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.actionFailed);
    }
  };

  const toggleAllowedModel = (modelId: string) => {
    setSelectedModels((prev) =>
      prev.includes(modelId)
        ? prev.filter((item) => item !== modelId)
        : [...prev, modelId],
    );
  };

  const sshCommand =
    guestPort >= 1 && guestPort <= 65535 && Number.isInteger(guestPort)
      ? hotspotSshTunnelCommand(guestPort, hostPort)
      : "";

  return (
    <section className="px-4 py-3.5 text-xs">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 font-medium"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="inline-flex items-center gap-2">
          <span>{copy.toggleTitle}</span>
          {status && (
            <Badge
              variant={status.enabled ? "secondary" : "outline"}
              className="h-5 px-1.5 text-[11px] font-normal"
            >
              {status.enabled ? copy.statusActive(hostPort) : copy.statusInactive}
            </Badge>
          )}
        </span>
        <span className="inline-flex items-center gap-1 font-normal text-muted-foreground">
          {open ? copy.collapse : copy.manage}
          <ChevronDownIcon
            aria-hidden="true"
            className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-muted-foreground">{copy.intro}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={status?.enabled ? "outline" : "default"}
              size="sm"
              disabled={busy || !status}
              onClick={() =>
                void run(async () => {
                  await hotspotAdminRequest("enabled", "POST", {
                    enabled: !status?.enabled,
                    task_engine: taskEngine,
                  });
                })
              }
            >
              {status?.enabled ? copy.turnOff : copy.turnOn}
            </Button>
            {status?.enabled && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await hotspotAdminRequest("local-role", "POST", {
                      task_engine: taskEngine,
                    });
                    onRoleRegistered?.();
                  })
                }
              >
                {copy.addLocalRole(taskEngine === "opencode" ? "OpenCode" : "Codex")}
              </Button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <label className="block">
            {copy.remoteEngineLabel}
            <select
              value={taskEngine}
              onChange={(e) => setTaskEngine(e.target.value)}
              className="ml-2 rounded-md border border-border-default bg-background px-2 py-1 text-xs"
            >
              <option value="codex">Codex</option>
              <option value="opencode">OpenCode</option>
            </select>
          </label>
          {taskEngine === "opencode" && (
            <p className="text-muted-foreground">{copy.opencodeHint}</p>
          )}
          {status?.enabled && (
            <form
              className="space-y-2.5 rounded-lg border border-border-default bg-background/50 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const payload: Record<string, unknown> = {
                    label,
                    hours,
                    max_requests: limit,
                    task_engine: taskEngine,
                  };
                  if (selectedModels.length > 0) {
                    payload.allowed_models = selectedModels;
                  }
                  setInvitation(
                    await hotspotAdminRequest<Invitation>("members", "POST", payload),
                  );
                });
              }}
            >
              <label className="block">
                {copy.colleagueNameLabel}
                <Input
                  required
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="mt-1 h-8 text-xs"
                />
              </label>
              <div className="flex flex-wrap gap-3">
                <label>
                  {copy.hoursLabel}
                  <Input
                    type="number"
                    min={1}
                    max={168}
                    value={hours}
                    onChange={(e) => setHours(Number(e.target.value))}
                    className="mt-1 h-8 w-24 text-xs"
                  />
                </label>
                <label>
                  {copy.limitLabel}
                  <Input
                    type="number"
                    min={1}
                    max={10000}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    className="mt-1 h-8 w-28 text-xs"
                  />
                </label>
              </div>
              {availableModels.length > 0 && (
                <details className="rounded border border-border-default/70 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    {copy.allowedModelsSummary(selectedModels.length)}
                  </summary>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {copy.allowedModelsHint}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {availableModels.map((item) => (
                      <label key={item} className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={selectedModels.includes(item)}
                          onChange={() => toggleAllowedModel(item)}
                        />
                        <span>{item}</span>
                      </label>
                    ))}
                  </div>
                </details>
              )}
              <p className="text-muted-foreground">{copy.quotaHint}</p>
              <Button disabled={busy || !label.trim()} type="submit" size="sm">
                {copy.createInvite}
              </Button>
            </form>
          )}
          {invitation && (
            <div className="space-y-2.5 rounded-lg border border-border-default bg-background/60 p-3">
              <p className="font-medium text-foreground">{copy.invitationTitle}</p>
              <label className="block">
                {copy.tokenFieldLabel}
                <Input
                  readOnly
                  type="password"
                  value={invitation.token}
                  className="mt-1 h-8 text-xs"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    void copyPayload("credentials", () =>
                      JSON.stringify(invitation, null, 2),
                    )
                  }
                >
                  {copiedKey === "credentials" ? (
                    <CheckIcon className="size-3" aria-hidden="true" />
                  ) : (
                    <CopyIcon className="size-3" aria-hidden="true" />
                  )}
                  {copiedKey === "credentials" ? copy.copied : copy.copyCredentials}
                </Button>
              </div>
              <p className="break-all text-muted-foreground">
                {copy.taskUrlPrefix}
                {invitation.task_url}
              </p>
              <p className="break-all text-muted-foreground">
                {copy.baseUrlPrefix}
                {invitation.base_url}（Responses）
              </p>
              <p className="text-muted-foreground">{copy.tunnelHint(hostPort)}</p>
              {sshCommand && (
                <div className="space-y-1.5 rounded border border-border-default/70 bg-muted/30 p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <TerminalIcon className="size-3" aria-hidden="true" />
                      {copy.sshCommandLabel}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() =>
                        void copyPayload("ssh", () =>
                          hotspotSshTunnelCommand(guestPort, hostPort),
                        )
                      }
                    >
                      {copiedKey === "ssh" ? copy.copied : copy.copySshCommand}
                    </Button>
                  </div>
                  <code className="block break-all font-mono text-[11px] text-muted-foreground">
                    {sshCommand}
                  </code>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <label className="block">
                  {copy.guestPortLabel}
                  <Input
                    type="number"
                    min={1}
                    max={65535}
                    value={guestPort}
                    onChange={(event) => setGuestPort(Number(event.target.value))}
                    className="mt-1 h-8 w-28 text-xs"
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    void copyPayload("codex", () => hotspotModelConfig(guestPort))
                  }
                >
                  {copiedKey === "codex" ? copy.copied : copy.copyCodexConfig}
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block">
                  {copy.modelIdLabel}
                  <Input
                    value={model}
                    onChange={(e) => {
                      setModelEdited(true);
                      setModel(e.target.value);
                    }}
                    className="mt-1 h-8 w-44 text-xs"
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    void copyPayload("opencode", () =>
                      hotspotOpenCodeConfig(guestPort, model),
                    )
                  }
                >
                  {copiedKey === "opencode" ? copy.copied : copy.copyOpenCodeConfig}
                </Button>
              </div>
              <p className="text-muted-foreground">{copy.configNote(hostPort)}</p>
            </div>
          )}
          <CodexHotspotUsage
            members={status?.members ?? []}
            usage={status?.usage}
            busy={busy}
            copy={copy}
            onExtend={(memberId) =>
              void run(async () => {
                await hotspotAdminRequest(`members/${memberId}`, "PATCH", {
                  add_hours: 8,
                  add_requests: 50,
                });
              })
            }
            onRevoke={(memberId) =>
              void run(async () => {
                await hotspotAdminRequest(`members/${memberId}`, "DELETE");
                if (invitation?.id === memberId) setInvitation(null);
              })
            }
          />
        </div>
      )}
    </section>
  );
}
