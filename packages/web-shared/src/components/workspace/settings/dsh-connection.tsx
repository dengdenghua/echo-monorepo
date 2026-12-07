import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, KeyRoundIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  clearDshApiKey,
  fetchDshModels,
  fetchDshStatus,
  launchDshLogin,
  saveDshApiKey,
} from "@/core/agents/dsh-status";
import { useI18n } from "@/core/i18n/hooks";
import { dshConnectionCopy } from "@/core/i18n/locales/model-sources";
import { useCanManageWorkbenches } from "@/core/workbench/workbench-permissions";
import { useOptionalAuth } from "@/providers/AuthProvider";

export function DshConnection() {
  const { locale } = useI18n();
  const copy = dshConnectionCopy(locale);
  const client = useQueryClient();
  const canManage = useCanManageWorkbenches();
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const [apiKeyDraft, setApiKeyDraft] = useState("");

  const status = useQuery({
    queryKey: ["dsh-settings-status", principal],
    queryFn: ({ signal }) => fetchDshStatus(signal),
    staleTime: 10_000,
  });
  const models = useQuery({
    queryKey: ["dsh-models"],
    queryFn: ({ signal }) => fetchDshModels(signal),
    enabled: status.data?.available === true,
    staleTime: 60_000,
  });
  const login = useMutation({
    mutationFn: () => launchDshLogin(),
  });
  const saveKey = useMutation({
    mutationFn: (key: string) => saveDshApiKey(key),
    onSuccess: async () => {
      setApiKeyDraft("");
      toast.success(copy.keySaved);
      await refresh();
    },
  });
  const removeKey = useMutation({
    mutationFn: () => clearDshApiKey(),
    onSuccess: async () => {
      toast.success(copy.keyCleared);
      await refresh();
    },
  });

  const refresh = async () => {
    await Promise.all([
      status.refetch(),
      models.refetch(),
      client.invalidateQueries({ queryKey: ["dsh-status"] }),
      client.invalidateQueries({ queryKey: ["dsh-models"] }),
      client.invalidateQueries({ queryKey: ["session-quota", "dsh"] }),
      client.invalidateQueries({ queryKey: ["engines"] }),
    ]);
  };

  const check = status.data?.capability_checks?.chat;
  const authHint = status.data?.auth_hint;
  const masked = status.data?.masked_key;
  const authHintText =
    authHint === "echo_store"
      ? copy.authEchoStore(masked)
      : authHint === "env"
        ? copy.authEnv(masked)
        : authHint === "dsh_credentials"
          ? copy.authDshYaml(masked)
          : authHint === "account"
            ? copy.authAccount
            : copy.authNone;

  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-muted-foreground">
        {copy.description}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-2.5">
          <h4 className="text-sm font-medium">{copy.authorization}</h4>
          <p role="status" className="text-xs text-muted-foreground">
            {status.isPending
              ? copy.checking
              : status.isError
                ? copy.unavailable
                : status.data?.available
                  ? copy.detected
                  : status.data?.reason}
          </p>
          {status.data?.available && (
            <p className="text-xs text-muted-foreground">
              {check?.state === "verified"
                ? copy.verified(check.model)
                : check?.state === "failed"
                  ? copy.callFailed
                  : authHintText}
            </p>
          )}
          <div className="space-y-1.5 pt-0.5">
            <label
              htmlFor="dsh-api-key-input"
              className="flex items-center gap-1.5 text-xs font-medium text-foreground"
            >
              <KeyRoundIcon className="size-3.5 text-muted-foreground" />
              {copy.apiKeyLabel}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="dsh-api-key-input"
                type="password"
                autoComplete="off"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={copy.apiKeyPlaceholder}
                disabled={!canManage || saveKey.isPending || removeKey.isPending}
                className="h-8 min-w-44 flex-1 text-xs"
              />
              <Button
                size="sm"
                disabled={
                  !canManage || !apiKeyDraft.trim() || saveKey.isPending
                }
                onClick={() => saveKey.mutate(apiKeyDraft.trim())}
              >
                {saveKey.isPending ? copy.savingKey : copy.saveKey}
              </Button>
              {status.data?.api_key_configured && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canManage || removeKey.isPending}
                  onClick={() => removeKey.mutate()}
                >
                  {copy.clearKey}
                </Button>
              )}
            </div>
            {(saveKey.isError || removeKey.isError) && (
              <p role="alert" className="text-xs text-destructive">
                {saveKey.error instanceof Error
                  ? saveKey.error.message
                  : removeKey.error instanceof Error
                    ? removeKey.error.message
                    : copy.unavailable}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="outline"
              disabled={
                !canManage ||
                !status.data?.login_launch_supported ||
                login.isPending
              }
              onClick={() => login.mutate()}
            >
              {login.isPending ? copy.opening : copy.signIn}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={status.isFetching || models.isFetching}
              onClick={() => void refresh()}
            >
              <RefreshCwIcon className="size-3.5" />
              {copy.refresh}
            </Button>
          </div>
          {login.isSuccess && (
            <p
              role="status"
              className="text-xs leading-5 text-muted-foreground"
            >
              {copy.loginOpened}
            </p>
          )}
          {login.isError && (
            <p role="alert" className="text-xs text-destructive">
              {login.error instanceof Error
                ? login.error.message
                : copy.loginFailed}
            </p>
          )}
          {!canManage && (
            <p className="text-xs text-muted-foreground">{copy.adminHint}</p>
          )}
          {status.data?.available && !status.data.login_launch_supported && (
            <p className="text-xs leading-5 text-muted-foreground">
              {copy.platformHint}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {copy.modelCount(models.data?.models.length ?? "—")}
          </p>
        </section>
        <section className="space-y-2 border-t border-border-subtle pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
          <h4 className="text-sm font-medium">{copy.docsTitle}</h4>
          <p className="text-xs leading-5 text-muted-foreground">
            {copy.docsDescription}
          </p>
          <Button asChild size="sm" variant="outline">
            <a
              href="https://platform.deepseek.com/api_keys"
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon className="size-3.5" />
              {copy.openKeysPage}
            </a>
          </Button>
          <a
            className="block text-xs text-muted-foreground underline underline-offset-4"
            href="https://github.com/deepseek-ai/deepseek-harness"
            target="_blank"
            rel="noopener noreferrer"
          >
            {copy.openRepo}
          </a>
        </section>
      </div>
    </div>
  );
}
