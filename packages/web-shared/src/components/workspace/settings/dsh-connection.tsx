import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRoundIcon } from "lucide-react";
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

import {
  EngineAccountNotice,
  EngineAccountPanel,
  EngineRefreshButton,
  errorMessage,
  useEngineLoginWatch,
} from "./engine-account-panel";

const LOGIN_WATCH_TIMEOUT_MS = 180_000;

export function DshConnection() {
  const { locale } = useI18n();
  const copy = dshConnectionCopy(locale);
  const client = useQueryClient();
  const canManage = useCanManageWorkbenches();
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [watching, setWatching] = useState(false);
  const authBeforeLoginRef = useRef(false);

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

  const login = useMutation({
    mutationFn: () => launchDshLogin(),
    onMutate: () => {
      authBeforeLoginRef.current = status.data?.authenticated === true;
    },
    onSuccess: () => setWatching(true),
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

  const data = status.data;
  const check = data?.capability_checks?.chat;
  if (
    watching &&
    ((data?.authenticated === true && !authBeforeLoginRef.current) ||
      check?.state === "verified")
  ) {
    setWatching(false);
  }
  useEngineLoginWatch({
    active: watching,
    timeoutMs: LOGIN_WATCH_TIMEOUT_MS,
    onTick: () => void refresh(),
    onTimeout: () => setWatching(false),
  });

  const masked = data?.masked_key;
  const authHintText =
    data?.auth_hint === "echo_store"
      ? copy.authEchoStore(masked)
      : data?.auth_hint === "echo_custom_model"
        ? copy.authEchoCustomModel(masked)
        : data?.auth_hint === "env"
        ? copy.authEnv(masked)
        : data?.auth_hint === "dsh_credentials"
          ? copy.authDshYaml(masked)
          : data?.auth_hint === "account"
            ? copy.authAccount
            : copy.authNone;

  const statusText = status.isPending
    ? copy.checking
    : status.isError
      ? copy.unavailable
      : !data?.available
        ? data?.reason
        : data.authenticated === true
          ? copy.signedInDetected
          : data.authenticated === false
            ? copy.notSignedIn
            : copy.detected;

  const detailText = data?.available
    ? check?.state === "verified"
      ? copy.verified(check.model)
      : check?.state === "failed"
        ? copy.callFailed
        : authHintText
    : undefined;

  const keyError = saveKey.isError
    ? errorMessage(saveKey.error, copy.unavailable)
    : removeKey.isError
      ? errorMessage(removeKey.error, copy.unavailable)
      : null;

  return (
    <EngineAccountPanel
      description={copy.description}
      title={copy.authorization}
      statusText={statusText}
      detailText={detailText}
      footer={copy.modelCount(models.data?.models.length ?? "—")}
      actions={
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={
              !canManage || !data?.login_launch_supported || login.isPending
            }
            onClick={() => login.mutate()}
          >
            {login.isPending ? copy.opening : copy.signIn}
          </Button>
          <EngineRefreshButton
            label={copy.refresh}
            disabled={status.isFetching || models.isFetching}
            onClick={() => void refresh()}
          />
        </>
      }
      notices={
        <>
          {login.isSuccess ? (
            <EngineAccountNotice>{copy.loginOpened}</EngineAccountNotice>
          ) : null}
          {watching ? (
            <EngineAccountNotice>{copy.autoRefreshing}</EngineAccountNotice>
          ) : null}
          {login.isError ? (
            <EngineAccountNotice tone="error">
              {errorMessage(login.error, copy.loginFailed)}
            </EngineAccountNotice>
          ) : null}
          {!canManage ? (
            <EngineAccountNotice>{copy.adminHint}</EngineAccountNotice>
          ) : null}
          {data?.available && !data.login_launch_supported ? (
            <EngineAccountNotice>{copy.platformHint}</EngineAccountNotice>
          ) : null}
        </>
      }
      aside={{
        title: copy.docsTitle,
        description: copy.docsDescription,
        primaryLink: {
          href: "https://platform.deepseek.com/api_keys",
          label: copy.openKeysPage,
        },
        secondaryLink: {
          href: "https://github.com/deepseek-ai/deepseek-harness",
          label: copy.openRepo,
        },
      }}
    >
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
            disabled={!canManage || !apiKeyDraft.trim() || saveKey.isPending}
            onClick={() => saveKey.mutate(apiKeyDraft.trim())}
          >
            {saveKey.isPending ? copy.savingKey : copy.saveKey}
          </Button>
          {data?.api_key_configured ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canManage || removeKey.isPending}
              onClick={() => removeKey.mutate()}
            >
              {copy.clearKey}
            </Button>
          ) : null}
        </div>
        {keyError ? (
          <EngineAccountNotice tone="error">{keyError}</EngineAccountNotice>
        ) : null}
      </div>
    </EngineAccountPanel>
  );
}
