import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  cancelCodeBuddyLogin,
  fetchCodeBuddyModels,
  fetchCodeBuddyStatus,
  startCodeBuddyLogin,
} from "@/core/agents/codebuddy-status";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { codeBuddyConnectionCopy } from "@/core/i18n/locales/model-sources";
import { useCanManageWorkbenches } from "@/core/workbench/workbench-permissions";
import { useOptionalAuth } from "@/providers/AuthProvider";

import {
  EngineAccountNotice,
  EngineAccountPanel,
  EngineRefreshButton,
  errorMessage,
  useEngineLoginWatch,
} from "./engine-account-panel";

const ACP_POLL_INTERVAL_MS = 2_000;
const TERMINAL_POLL_INTERVAL_MS = 4_000;
const TERMINAL_WATCH_TIMEOUT_MS = 180_000;

export function CodeBuddyConnection() {
  const { locale } = useI18n();
  const copy = codeBuddyConnectionCopy(locale);
  const client = useQueryClient();
  const canManage = useCanManageWorkbenches();
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const statusKey = useMemo(
    () => ["codebuddy-settings-status", principal] as const,
    [principal],
  );

  const [copiedCommand, setCopiedCommand] = useState(false);
  const [copiedOnLaunch, setCopiedOnLaunch] = useState(false);
  const [terminalOpened, setTerminalOpened] = useState(false);
  const [watchingTerminal, setWatchingTerminal] = useState(false);
  const authBeforeTerminalRef = useRef(false);
  const wasPendingRef = useRef(false);

  const status = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) => fetchCodeBuddyStatus({ signal }),
    staleTime: 10_000,
  });
  const models = useQuery({
    queryKey: ["codebuddy-models"],
    queryFn: ({ signal }) => fetchCodeBuddyModels(signal),
    enabled: status.data?.available === true,
    staleTime: 60_000,
  });

  const data = status.data;
  const check = data?.capability_checks?.chat;
  const loginPending = data?.login_pending === true;
  const activeLoginId = data?.login_id ?? null;

  const invalidateRelated = useCallback(async () => {
    await Promise.all([
      models.refetch(),
      client.invalidateQueries({ queryKey: ["codebuddy-status"] }),
      client.invalidateQueries({ queryKey: ["codebuddy-models"] }),
      client.invalidateQueries({ queryKey: ["session-quota", "codebuddy"] }),
      client.invalidateQueries({ queryKey: ["engines"] }),
    ]);
  }, [client, models]);

  /** Force a fresh account probe, bypassing the server-side cache. */
  const refresh = useCallback(async () => {
    client.setQueryData(statusKey, await fetchCodeBuddyStatus({ refresh: true }));
    await invalidateRelated();
  }, [client, invalidateRelated, statusKey]);

  const acpLogin = useMutation({
    mutationFn: () => startCodeBuddyLogin("acp"),
    onSuccess: async (result) => {
      setTerminalOpened(false);
      setWatchingTerminal(false);
      if (result?.auth_url) {
        try {
          window.open(result.auth_url, "_blank", "noopener,noreferrer");
        } catch {
          // Fallback button below lets the user open the URL manually if blocked.
        }
      }
      await status.refetch();
    },
  });
  const terminalLogin = useMutation({
    mutationFn: () => startCodeBuddyLogin("official_cli"),
    onSuccess: () => {
      setTerminalOpened(true);
      setWatchingTerminal(true);
    },
    onError: () => {
      setTerminalOpened(false);
      setWatchingTerminal(false);
    },
  });
  const cancelLogin = useMutation({
    mutationFn: (loginId: string) => cancelCodeBuddyLogin(loginId),
    onSuccess: () => refresh(),
  });

  useEffect(() => {
    if (!copiedCommand) return;
    const timer = window.setTimeout(() => setCopiedCommand(false), 3_000);
    return () => window.clearTimeout(timer);
  }, [copiedCommand]);

  // A browser login finished (success, failure or cancel): reload dependants.
  useEffect(() => {
    if (wasPendingRef.current && !loginPending) void invalidateRelated();
    wasPendingRef.current = loginPending;
  }, [invalidateRelated, loginPending]);

  // Terminal fallback is done once a *new* sign-in or a verified call shows up.
  useEffect(() => {
    if (!watchingTerminal || loginPending) return;
    const newlySignedIn =
      data?.authenticated === true && !authBeforeTerminalRef.current;
    if (newlySignedIn || check?.state === "verified") setWatchingTerminal(false);
  }, [check?.state, data?.authenticated, loginPending, watchingTerminal]);

  useEngineLoginWatch({
    active: loginPending,
    intervalMs: ACP_POLL_INTERVAL_MS,
    onTick: () => void status.refetch(),
  });
  useEngineLoginWatch({
    active: watchingTerminal && !loginPending,
    intervalMs: TERMINAL_POLL_INTERVAL_MS,
    timeoutMs: TERMINAL_WATCH_TIMEOUT_MS,
    onTick: () => void refresh(),
    onTimeout: () => setWatchingTerminal(false),
  });

  const copyLoginCommand = () => {
    void copyTextToClipboard("/login").then(
      () => setCopiedCommand(true),
      () => setCopiedCommand(false),
    );
  };

  const handleAcpSignIn = () => {
    terminalLogin.reset();
    acpLogin.mutate();
  };

  const handleTerminalFallback = () => {
    acpLogin.reset();
    authBeforeTerminalRef.current = data?.authenticated === true;
    setWatchingTerminal(false);
    void copyTextToClipboard("/login").then(
      () => {
        setCopiedOnLaunch(true);
        setCopiedCommand(true);
      },
      () => setCopiedOnLaunch(false),
    );
    terminalLogin.mutate();
  };

  const account = data?.account ?? null;
  const accountName =
    account?.user_nickname ||
    account?.user_name ||
    account?.user_id ||
    copy.personalAccount;
  const accountEnterprise = account?.enterprise_name || account?.enterprise || null;

  const statusText = status.isPending
    ? copy.checking
    : status.isError
      ? copy.unavailable
      : !data?.available
        ? data?.reason
        : data.authenticated === true
          ? copy.signedInAs(accountName, accountEnterprise)
          : data.authenticated === false
            ? copy.notSignedIn
            : copy.detected;

  const detailText = data?.available
    ? check?.state === "verified"
      ? copy.verified(check.model)
      : check?.state === "failed"
        ? copy.callFailed
        : copy.acpFlowNote
    : undefined;

  const errorText =
    data?.login_error ||
    (acpLogin.isError
      ? errorMessage(acpLogin.error, copy.loginFailed)
      : terminalLogin.isError
        ? errorMessage(terminalLogin.error, copy.loginFailed)
        : null);

  const busy = acpLogin.isPending || loginPending;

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
            disabled={!canManage || !data?.login_launch_supported || busy}
            onClick={handleAcpSignIn}
          >
            {busy
              ? copy.opening
              : data?.authenticated === true
                ? copy.reauthorize
                : copy.signIn}
          </Button>
          {loginPending && data?.auth_url ? (
            <Button asChild size="sm" variant="outline">
              <a
                href={data.auth_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLinkIcon className="size-3.5" />
                {copy.openAuthPage}
              </a>
            </Button>
          ) : null}
          {loginPending && activeLoginId ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canManage || cancelLogin.isPending}
              onClick={() => cancelLogin.mutate(activeLoginId)}
            >
              {cancelLogin.isPending ? copy.cancelling : copy.cancelSignIn}
            </Button>
          ) : null}
          <EngineRefreshButton
            label={copy.refresh}
            disabled={status.isFetching || models.isFetching}
            onClick={() => void refresh()}
          />
          {data?.terminal_fallback_supported ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canManage || terminalLogin.isPending || busy}
              onClick={handleTerminalFallback}
            >
              {terminalLogin.isPending ? copy.opening : copy.terminalFallback}
            </Button>
          ) : null}
          {terminalOpened && data?.available ? (
            <Button size="sm" variant="outline" onClick={copyLoginCommand}>
              {copiedCommand ? (
                <CheckIcon className="size-3.5" />
              ) : (
                <CopyIcon className="size-3.5" />
              )}
              {copiedCommand ? copy.copiedCommand : copy.copyCommand}
            </Button>
          ) : null}
        </>
      }
      notices={
        <>
          {loginPending ? (
            <EngineAccountNotice>{copy.browserLoginPending}</EngineAccountNotice>
          ) : null}
          {terminalOpened && terminalLogin.isSuccess ? (
            <EngineAccountNotice>
              {copiedOnLaunch ? copy.loginOpenedCopied : copy.loginOpened}
            </EngineAccountNotice>
          ) : null}
          {watchingTerminal && !loginPending ? (
            <EngineAccountNotice>{copy.autoRefreshing}</EngineAccountNotice>
          ) : null}
          {errorText ? (
            <EngineAccountNotice tone="error">{errorText}</EngineAccountNotice>
          ) : null}
          {!canManage ? (
            <EngineAccountNotice>{copy.adminHint}</EngineAccountNotice>
          ) : null}
          {data && !data.available ? (
            <EngineAccountNotice>{copy.platformHint}</EngineAccountNotice>
          ) : null}
        </>
      }
      aside={{
        title: copy.creditsTitle,
        description: copy.creditsDescription,
        primaryLink: {
          href: "https://www.codebuddy.cn/profile/plans-usage",
          label: copy.viewCredits,
        },
        secondaryLink: {
          href: "https://www.codebuddy.cn/docs/cli/quickstart",
          label: copy.signInGuide,
        },
      }}
    />
  );
}
