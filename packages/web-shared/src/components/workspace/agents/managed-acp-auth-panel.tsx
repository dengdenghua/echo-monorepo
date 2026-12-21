import {
  CheckCircle2Icon,
  ExternalLinkIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  CUSTOM_ACP_STATUS_KEY,
  type ManagedAcpAuthState,
  useClearManagedAcpApiKey,
  useLaunchManagedAcpLogin,
  useManagedAcpAuth,
  useSaveManagedAcpApiKey,
} from "@/core/engines/acp-api";
import { ENGINES_QUERY_KEY, type EngineStatus } from "@/core/engines/api";
import { useI18n } from "@/core/i18n/hooks";
import {
  type ManagedAcpAuthCopy,
  managedAcpAuthCopy,
} from "@/core/i18n/locales/managed-acp-auth";
import { workbenchActionErrorMessage } from "@/core/workbench/workbench-permissions";

export const MANAGED_ACP_AUTH_IDS = new Set([
  "claude-code",
  "qwen-code",
  "kimi-code",
  "pi",
  "zcode",
  "hermes",
  "minimax-code",
  "opencode-v2",
]);

function authStatusLabel(
  state: ManagedAcpAuthState | undefined,
  copy: ManagedAcpAuthCopy,
): string {
  if (!state || !state.authenticated) return copy.statusUnauthenticated;
  if (state.method === "oauth") return copy.statusAuthenticatedOAuth;
  if (state.method === "api_key") return copy.statusAuthenticatedKey;
  if (state.method === "env") return copy.statusAuthenticatedEnv;
  return copy.statusUnauthenticated;
}

export function managedAcpRowAuthText(
  state: ManagedAcpAuthState | undefined,
  copy: ManagedAcpAuthCopy,
): string | null {
  if (!state) return null;
  if (state.method === "oauth") return copy.rowAuthReadyOAuth;
  if (state.method === "api_key" || state.method === "env") {
    return copy.rowAuthReadyKey;
  }
  return copy.rowAuthMissing;
}

export function ManagedAcpAuthPanel({
  engine,
  canManage,
}: {
  engine: EngineStatus;
  canManage: boolean;
}) {
  const { locale } = useI18n();
  const copy = managedAcpAuthCopy(locale);
  const queryClient = useQueryClient();
  const authQuery = useManagedAcpAuth(MANAGED_ACP_AUTH_IDS.has(engine.id));
  const saveKey = useSaveManagedAcpApiKey();
  const clearKey = useClearManagedAcpApiKey();
  const launchLogin = useLaunchManagedAcpLogin();

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [loginHint, setLoginHint] = useState<string | null>(null);

  const state = authQuery.data?.[engine.id];
  const authenticated = Boolean(state?.authenticated);
  const busy = saveKey.isPending || clearKey.isPending || launchLogin.isPending;

  const handleRefresh = () => {
    void authQuery.refetch();
    void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
    void queryClient.invalidateQueries({ queryKey: ENGINES_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["session-quota", engine.id] });
  };

  const handleLaunchLogin = async () => {
    setLoginHint(null);
    try {
      const res = await launchLogin.mutateAsync(engine.id);
      if (res.instruction) {
        setLoginHint(res.instruction);
        toast.info(res.instruction);
      }
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  const handleSaveKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      toast.error(copy.apiKeyEmptyError);
      return;
    }
    try {
      await saveKey.mutateAsync({ engineId: engine.id, apiKey: trimmed });
      setApiKeyInput("");
      toast.success(copy.apiKeySavedToast);
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  const handleClearKey = async () => {
    try {
      await clearKey.mutateAsync(engine.id);
      toast.success(copy.apiKeyClearedToast);
    } catch (error) {
      toast.error(workbenchActionErrorMessage(error));
    }
  };

  return (
    <section
      data-testid="managed-acp-auth-panel"
      className="space-y-3 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">
              {copy.sectionTitle}
            </span>
            <span
              data-testid="managed-acp-auth-status"
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                authenticated
                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
              }`}
            >
              <CheckCircle2Icon className="size-3" aria-hidden="true" />
              {authStatusLabel(state, copy)}
            </span>
          </div>
          <p className="text-muted-foreground">
            {state?.hint_zh || copy.sectionHint}
          </p>
          {state?.detail ? (
            <p className="font-mono text-xs text-muted-foreground">
              {copy.sourceLabel}: {state.detail}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="managed-acp-auth-refresh"
          disabled={authQuery.isFetching}
          onClick={handleRefresh}
          className="h-7 px-2 text-xs"
        >
          <RefreshCwIcon
            className={`size-3.5 ${authQuery.isFetching ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {copy.refreshStatus}
        </Button>
      </div>

      {!canManage ? (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <LockIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {copy.adminOnlyHint}
        </p>
      ) : (
        <div className="space-y-2.5">
          {state?.oauth_supported ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="managed-acp-login-btn"
                disabled={busy || state.login_supported === false}
                onClick={() => void handleLaunchLogin()}
                className="h-8 gap-1.5"
              >
                {launchLogin.isPending ? (
                  <Loader2Icon
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                )}
                {launchLogin.isPending
                  ? copy.oauthLaunching
                  : copy.oauthLoginBtn}
              </Button>
              {loginHint ? (
                <span className="text-xs text-primary">{loginHint}</span>
              ) : null}
            </div>
          ) : state ? (
            <p className="text-xs text-muted-foreground">
              {copy.oauthNotSupported}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`managed-acp-key-${engine.id}`}
                className="flex items-center gap-1.5 font-medium text-foreground"
              >
                <KeyRoundIcon className="size-3.5" aria-hidden="true" />
                {copy.apiKeyLabel(state?.api_key_env ?? "API_KEY")}
              </label>
              {state?.api_key_configured && state.api_key_masked ? (
                <span className="font-mono text-xs text-muted-foreground">
                  {copy.apiKeySavedBadge(state.api_key_masked)}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Input
                id={`managed-acp-key-${engine.id}`}
                data-testid="managed-acp-apikey-input"
                type="password"
                autoComplete="off"
                value={apiKeyInput}
                onChange={(event) => setApiKeyInput(event.target.value)}
                placeholder={state?.api_key_placeholder ?? "sk-..."}
                disabled={busy}
                className="h-8 flex-1 text-xs"
              />
              <Button
                type="button"
                size="sm"
                data-testid="managed-acp-apikey-save"
                disabled={busy || !apiKeyInput.trim()}
                onClick={() => void handleSaveKey()}
                className="h-8"
              >
                {state?.api_key_configured
                  ? copy.apiKeyUpdateBtn
                  : copy.apiKeySaveBtn}
              </Button>
              {state?.api_key_configured ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="managed-acp-apikey-clear"
                  disabled={busy}
                  onClick={() => void handleClearKey()}
                  className="h-8 text-destructive hover:text-destructive"
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                  {copy.apiKeyClearBtn}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
