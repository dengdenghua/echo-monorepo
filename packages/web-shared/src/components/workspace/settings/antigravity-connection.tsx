import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import {
  fetchAntigravityModels,
  fetchAntigravityStatus,
  launchAntigravityLogin,
} from "@/core/agents/antigravity-status";
import { useI18n } from "@/core/i18n/hooks";
import { antigravityConnectionCopy } from "@/core/i18n/locales/model-sources";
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

export function AntigravityConnection() {
  const { locale } = useI18n();
  const copy = antigravityConnectionCopy(locale);
  const client = useQueryClient();
  const canManage = useCanManageWorkbenches();
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const [watching, setWatching] = useState(false);
  const authBeforeLoginRef = useRef(false);
  const forceRefreshRef = useRef(false);

  const status = useQuery({
    queryKey: ["antigravity-settings-status", principal],
    queryFn: ({ signal }) => {
      const force = forceRefreshRef.current;
      forceRefreshRef.current = false;
      return fetchAntigravityStatus(signal, force ? { force: true } : undefined);
    },
    staleTime: 10_000,
  });
  const models = useQuery({
    queryKey: ["antigravity-models"],
    queryFn: ({ signal }) => fetchAntigravityModels(signal),
    enabled: status.data?.available === true,
    staleTime: 60_000,
  });

  const refresh = async () => {
    forceRefreshRef.current = true;
    try {
      await Promise.all([
        status.refetch(),
        models.refetch(),
        client.invalidateQueries({ queryKey: ["antigravity-status"] }),
        client.invalidateQueries({ queryKey: ["antigravity-models"] }),
        client.invalidateQueries({ queryKey: ["session-quota", "antigravity"] }),
        client.invalidateQueries({ queryKey: ["engines"] }),
      ]);
    } finally {
      forceRefreshRef.current = false;
    }
  };

  const login = useMutation({
    mutationFn: () => launchAntigravityLogin(),
    onMutate: () => {
      authBeforeLoginRef.current = status.data?.authenticated === true;
    },
    onSuccess: () => setWatching(true),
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

  const authHintText =
    data?.auth_hint === "oauth"
      ? copy.authHintOAuth(data.account)
      : data?.auth_hint === "not_signed_in"
        ? copy.authHintNotSignedIn
        : data?.auth_hint === "configured"
          ? copy.authHintConfigured
          : data?.auth_hint === "api_key"
            ? copy.authHintApiKey
            : copy.authHintUnknown;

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
          href: "https://antigravity.google/docs/cli/reference",
          label: copy.openDocs,
        },
        secondaryLink: {
          href: "https://antigravity.google/",
          label: copy.openSite,
        },
      }}
    />
  );
}
