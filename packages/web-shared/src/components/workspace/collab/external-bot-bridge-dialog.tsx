import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BotIcon,
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  Trash2Icon,
  WebhookIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { copyTextToClipboard } from "@/core/clipboard";
import { coworkQueryKeys } from "@/core/cowork";
import {
  createGroupBotBridge,
  listGroupBotBridges,
  revokeGroupBotBridge,
  type BotBridgeGrantScope,
  type CreatedGroupBotBridge,
  type GroupBotBridge,
} from "@/core/cowork/bot-bridge-api";
import { useI18n } from "@/core/i18n/hooks";
import {
  groupBotBridgeCopy,
  type GroupBotBridgeCopy,
} from "@/core/i18n/locales/group-bot-bridge";
import { cn } from "@/lib/utils";

const BOT_PRESETS = ["Grok Bot", "Claude", "OpenClaw"] as const;

export interface ExternalBotBridgeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadId: string;
}

function resolvePromptSnippet(snippet: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  if (!origin) return snippet;
  return snippet.replaceAll("/api/bot-bridge/", `${origin}/api/bot-bridge/`);
}

function formatBridgeStatus(
  status: GroupBotBridge["status"],
  copy: GroupBotBridgeCopy,
): { label: string; variant: "default" | "secondary" | "outline" } {
  if (status === "active") {
    return { label: copy.statusActive, variant: "default" };
  }
  if (status === "pending") {
    return { label: copy.statusPending, variant: "secondary" };
  }
  return { label: copy.statusRevoked, variant: "outline" };
}

function formatGrantScopeLabel(
  scope: BotBridgeGrantScope,
  copy: GroupBotBridgeCopy,
): string {
  if (scope === "summary") return copy.grantSummary;
  if (scope === "all") return copy.grantAll;
  return copy.grantFromJoin;
}

function BridgeSetupBanner({
  created,
  copy,
  copiedField,
  onCopy,
}: {
  created: CreatedGroupBotBridge;
  copy: GroupBotBridgeCopy;
  copiedField: "prompt" | "code" | null;
  onCopy: (text: string, field: "prompt" | "code") => void;
}) {
  const resolvedPrompt = resolvePromptSnippet(created.prompt_snippet);
  return (
    <div
      data-testid="bot-bridge-created-banner"
      className="space-y-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3"
    >
      <p className="text-xs font-medium text-foreground">{copy.createdBanner}</p>
      <pre className="max-h-36 overflow-auto rounded-md border border-border-subtle bg-background p-2.5 text-xs whitespace-pre-wrap break-all text-foreground">
        {resolvedPrompt}
      </pre>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <span>{copy.pairCodeLabel}:</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
            {created.pair_token}
          </code>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => onCopy(created.pair_token, "code")}
          >
            {copiedField === "code" ? (
              <CheckIcon className="size-3.5" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
            <span>{copy.copyCodeButton}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() => onCopy(resolvedPrompt, "prompt")}
          >
            {copiedField === "prompt" ? (
              <CheckIcon className="size-3.5" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
            <span>{copy.copyPromptButton}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ExternalBotBridgeDialog({
  open,
  onOpenChange,
  threadId,
}: ExternalBotBridgeDialogProps) {
  const { locale } = useI18n();
  const copy = groupBotBridgeCopy(locale);
  const queryClient = useQueryClient();

  const [name, setName] = useState("Grok Bot");
  const [grantScope, setGrantScope] = useState<BotBridgeGrantScope>("from_join");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedGroupBotBridge | null>(null);
  const [copiedField, setCopiedField] = useState<"prompt" | "code" | null>(null);

  const bridgesQuery = useQuery({
    queryKey: ["cowork-bot-bridges", threadId],
    queryFn: () => listGroupBotBridges(threadId),
    enabled: open && Boolean(threadId),
  });

  const invalidateRoomQueries = () => {
    void queryClient.invalidateQueries({
      queryKey: ["cowork-bot-bridges", threadId],
    });
    void queryClient.invalidateQueries({
      queryKey: coworkQueryKeys.group(threadId),
    });
    void queryClient.invalidateQueries({
      queryKey: coworkQueryKeys.session(threadId),
    });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setCreated(null);
      setCopiedField(null);
    }
    onOpenChange(nextOpen);
  };

  const handleCopy = async (text: string, field: "prompt" | "code") => {
    try {
      await copyTextToClipboard(text);
      setCopiedField(field);
      toast.success(copy.copiedToast);
    } catch (error) {
      const msg = error instanceof Error ? error.message : copy.createFailed;
      toast.error(msg);
    }
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName || !threadId || creating) return;
    setCreating(true);
    try {
      const res = await createGroupBotBridge(threadId, {
        name: trimmedName,
        grant_scope: grantScope,
        webhook_url: webhookUrl.trim() || undefined,
      });
      setCreated(res);
      setCopiedField(null);
      invalidateRoomQueries();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.createFailed);
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (bridgeId: string) => {
    if (!threadId || revokingId) return;
    setRevokingId(bridgeId);
    try {
      await revokeGroupBotBridge(threadId, bridgeId);
      toast.success(copy.revokedToast);
      if (created?.bridge.id === bridgeId) {
        setCreated(null);
      }
      invalidateRoomQueries();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.revokeFailed);
    } finally {
      setRevokingId(null);
    }
  };

  const bridges = bridgesQuery.data ?? [];
  const isCustomPreset = !BOT_PRESETS.some((preset) => preset === name);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <BotIcon className="size-4 text-primary" />
            <span>{copy.dialogTitle}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {copy.dialogDescription}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">{copy.presetLabel}</Label>
            <div className="flex flex-wrap gap-1.5">
              {BOT_PRESETS.map((preset) => {
                const selected = name === preset;
                return (
                  <Button
                    key={preset}
                    type="button"
                    size="sm"
                    variant={selected ? "default" : "outline"}
                    className="h-7 rounded-full px-3 text-xs"
                    onClick={() => setName(preset)}
                  >
                    {preset}
                  </Button>
                );
              })}
              <Button
                type="button"
                size="sm"
                variant={isCustomPreset ? "default" : "outline"}
                className="h-7 rounded-full px-3 text-xs"
                onClick={() => setName("")}
              >
                {copy.presetCustom}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bot-bridge-name" className="text-xs">
                {copy.nameLabel}
              </Label>
              <Input
                id="bot-bridge-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={copy.namePlaceholder}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bot-bridge-grant" className="text-xs">
                {copy.grantLabel}
              </Label>
              <Select
                value={grantScope}
                onValueChange={(value) => {
                  if (
                    value === "from_join" ||
                    value === "summary" ||
                    value === "all"
                  ) {
                    setGrantScope(value);
                  }
                }}
              >
                <SelectTrigger id="bot-bridge-grant" className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="from_join">{copy.grantFromJoin}</SelectItem>
                  <SelectItem value="summary">{copy.grantSummary}</SelectItem>
                  <SelectItem value="all">{copy.grantAll}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bot-bridge-webhook" className="text-xs">
              {copy.webhookLabel}
            </Label>
            <Input
              id="bot-bridge-webhook"
              type="url"
              value={webhookUrl}
              onChange={(event) => setWebhookUrl(event.target.value)}
              placeholder={copy.webhookPlaceholder}
              className="h-9 text-sm"
            />
            <p className="text-xs leading-snug text-muted-foreground">
              {copy.webhookHint}
            </p>
          </div>

          <Button
            type="button"
            className="w-full"
            disabled={!name.trim() || !threadId || creating}
            onClick={() => void handleCreate()}
          >
            {creating ? (
              <>
                <Loader2Icon className="mr-1.5 size-4 animate-spin" />
                {copy.creatingButton}
              </>
            ) : (
              copy.createButton
            )}
          </Button>

          {created ? (
            <BridgeSetupBanner
              created={created}
              copy={copy}
              copiedField={copiedField}
              onCopy={(text, field) => void handleCopy(text, field)}
            />
          ) : null}

          <div className="space-y-2 border-t border-border-subtle pt-3">
            <div className="text-xs font-medium text-muted-foreground">
              {copy.activeListTitle}
            </div>
            {bridgesQuery.isLoading ? (
              <div className="py-2 text-xs text-muted-foreground">
                {copy.loadingList}
              </div>
            ) : bridges.length === 0 ? (
              <div className="py-2 text-xs text-muted-foreground">
                {copy.emptyList}
              </div>
            ) : (
              <ul className="space-y-2">
                {bridges.map((bridge) => {
                  const statusMeta = formatBridgeStatus(bridge.status, copy);
                  const canRevoke = bridge.status !== "revoked";
                  return (
                    <li
                      key={bridge.id}
                      data-testid={`bot-bridge-item-${bridge.id}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle px-3 py-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {bridge.name}
                          </span>
                          <Badge variant={statusMeta.variant}>
                            {statusMeta.label}
                          </Badge>
                          {bridge.has_webhook ? (
                            <Badge variant="outline" className="gap-1">
                              <WebhookIcon className="size-3" />
                              <span>{bridge.webhook_host || copy.webhookTag}</span>
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          @{bridge.member_id} ·{" "}
                          {formatGrantScopeLabel(bridge.grant_scope, copy)}
                        </p>
                      </div>

                      {canRevoke ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className={cn(
                            "h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive",
                          )}
                          disabled={revokingId === bridge.id}
                          onClick={() => void handleRevoke(bridge.id)}
                        >
                          <Trash2Icon className="size-3.5" />
                          <span>{copy.revokeButton}</span>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
