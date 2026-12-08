import {
  BarChart3Icon,
  ChevronLeftIcon,
  CodeIcon,
  EyeOffIcon,
  KeyIcon,
  Loader2Icon,
  PowerIcon,
  RefreshCwIcon,
  ScrollTextIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { getBackendBaseURL } from "@/core/config";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  apiClient,
  buildCodeSnippets,
  type APIKey,
  type APIKeyCreated,
  type CallLog,
  type PublishedAPI,
  type UsageStats,
} from "./api-publish-client";
import { LogEntry, SnippetBlock, StatsView } from "./api-publish-detail-tabs";
import { CopyButton } from "./api-publish-forms";

export function APIDetailView({
  api,
  onBack,
  onRefresh,
}: {
  api: PublishedAPI;
  onBack: () => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirmDialog();
  type Tab = "keys" | "snippets" | "logs" | "stats" | "test";
  const [tab, setTab] = useState<Tab>("snippets");
  const [keys, setKeys] = useState<APIKey[]>([]);
  const [logs, setLogs] = useState<CallLog[]>([]);
  const [stats, setStats] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(false);

  // New key management
  const [newKeyName, setNewKeyName] = useState("default");
  const [createdKey, setCreatedKey] = useState<APIKeyCreated | null>(null);
  const [showRawKey, setShowRawKey] = useState(false);

  // Test panel
  const [testInput, setTestInput] = useState("");
  const [testApiKey, setTestApiKey] = useState("");
  const [testResponse, setTestResponse] = useState<string | null>(null);
  const [testRunning, setTestRunning] = useState(false);

  const endpointUrl = `${getBackendBaseURL()}/api/published/${api.endpoint_path}`;

  const fetchKeys = useCallback(async () => {
    try {
      const data = await apiClient.listKeys(api.api_id);
      setKeys(data);
    } catch (e) {
      swallow(e);
    }
  }, [api.api_id]);

  const fetchLogs = useCallback(async () => {
    try {
      const data = await apiClient.getLogs(api.api_id);
      setLogs(data);
    } catch (e) {
      swallow(e);
    }
  }, [api.api_id]);

  const fetchStats = useCallback(async () => {
    try {
      const data = await apiClient.getStats(api.api_id);
      setStats(data);
    } catch (e) {
      swallow(e);
    }
  }, [api.api_id]);

  useEffect(() => {
    fetchKeys();
  }, [fetchKeys]);

  useEffect(() => {
    if (tab === "logs") fetchLogs();
    if (tab === "stats") fetchStats();
  }, [tab, fetchLogs, fetchStats]);

  const handleCreateKey = async () => {
    setLoading(true);
    try {
      const created = await apiClient.createKey(api.api_id, newKeyName);
      setCreatedKey(created);
      setShowRawKey(true);
      fetchKeys();
    } catch (e) {
      swallow(e);
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (
      !(await confirm({
        title: t.apiPublish.revokeKeyConfirmTitle,
        description: t.apiPublish.revokeKeyConfirmDescription,
        confirmLabel: t.apiPublish.revoke,
      }))
    )
      return;
    try {
      await apiClient.revokeKey(api.api_id, keyId);
      fetchKeys();
    } catch (e) {
      swallow(e);
    }
  };

  const handleToggle = async () => {
    try {
      await apiClient.update(api.api_id, { enabled: !api.enabled });
      onRefresh();
    } catch (e) {
      swallow(e);
    }
  };

  const handleTest = async () => {
    setTestRunning(true);
    setTestResponse(null);
    try {
      const result = await apiClient.testRun(
        api.endpoint_path,
        testApiKey,
        testInput,
      );
      setTestResponse(JSON.stringify(result, null, 2));
    } catch (err) {
      swallow(err);
      setTestResponse(
        `Error: ${err instanceof Error ? err.message : "Request failed"}`,
      );
    } finally {
      setTestRunning(false);
    }
  };

  const snippets = buildCodeSnippets(endpointUrl);

  const tabs: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: "snippets", label: t.apiPublish.tabs.code, icon: CodeIcon },
    { key: "keys", label: t.apiPublish.tabs.keys, icon: KeyIcon },
    { key: "logs", label: t.apiPublish.tabs.logs, icon: ScrollTextIcon },
    { key: "stats", label: t.apiPublish.tabs.stats, icon: BarChart3Icon },
    { key: "test", label: t.apiPublish.tabs.test, icon: SendIcon },
  ];

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {confirmDialog}
      {/* Header */}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground rounded p-0.5"
          onClick={onBack}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <div className="flex-1 truncate">
          <div className="truncate text-sm font-semibold">{api.name}</div>
          <div className="text-muted-foreground truncate text-xs">
            {api.agent_name}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                "rounded p-1 transition-colors",
                api.enabled
                  ? "text-success hover:text-success"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={handleToggle}
            >
              <PowerIcon className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {api.enabled ? t.apiPublish.disable : t.apiPublish.enable}
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Endpoint URL */}
      <div className="border-b px-3 py-2">
        <div className="text-muted-foreground mb-1 text-xs font-medium uppercase">
          {t.apiPublish.endpoint}
        </div>
        <div className="bg-muted/50 flex items-center gap-1.5 rounded px-2 py-1.5">
          <code className="flex-1 truncate text-xs">{endpointUrl}/run</code>
          <CopyButton text={`${endpointUrl}/run`} />
        </div>
      </div>

      {/* Tab Bar */}
      <div className="flex border-b">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            className={cn(
              "flex flex-1 items-center justify-center gap-1 py-2 text-xs font-medium transition-colors",
              tab === key
                ? "border-primary text-primary border-b-2"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setTab(key)}
          >
            <Icon className="size-3" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto">
        {/* Code Snippets */}
        {tab === "snippets" && (
          <div className="space-y-3 p-3">
            <SnippetBlock title="cURL" code={snippets.curl} language="bash" />
            <SnippetBlock
              title="Python"
              code={snippets.python}
              language="python"
            />
            <SnippetBlock
              title="JavaScript"
              code={snippets.js}
              language="javascript"
            />
            <SnippetBlock
              title="Streaming (JS)"
              code={snippets.stream}
              language="javascript"
            />
          </div>
        )}

        {/* API Keys */}
        {tab === "keys" && (
          <div className="space-y-3 p-3">
            {/* Create key */}
            <div className="flex items-center gap-2">
              <input
                className="bg-muted/50 border-border flex-1 rounded border px-2 py-1.5 text-xs"
                placeholder={t.apiPublish.keyName}
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
              />
              <button
                type="button"
                className="bg-primary text-primary-foreground hover:bg-primary/90 rounded px-2.5 py-1.5 text-xs disabled:opacity-50"
                disabled={loading || !newKeyName}
                onClick={handleCreateKey}
              >
                {loading ? (
                  <Loader2Icon className="size-3 animate-spin" />
                ) : (
                  t.apiPublish.generateKey
                )}
              </button>
            </div>

            {/* Show created key (once) */}
            {createdKey && showRawKey && (
              <div className="rounded border border-warning/30 bg-warning/5 p-2">
                <div className="mb-1 text-xs font-medium text-warning">
                  {t.apiPublish.copyKeyWarning}
                </div>
                <div className="flex items-center gap-1">
                  <code className="flex-1 break-all text-xs">
                    {createdKey.raw_key}
                  </code>
                  <CopyButton text={createdKey.raw_key} />
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground rounded p-0.5"
                    onClick={() => setShowRawKey(false)}
                  >
                    <EyeOffIcon className="size-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Key list */}
            {keys.length === 0 ? (
              <div className="text-muted-foreground py-4 text-center text-xs">
                {t.apiPublish.noApiKeys}
              </div>
            ) : (
              <div className="space-y-1.5">
                {keys.map((k) => (
                  <div
                    key={k.key_id}
                    className="flex items-center gap-2 rounded border px-2.5 py-2"
                  >
                    <KeyIcon className="text-muted-foreground size-3 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="truncate text-xs font-medium">
                        {k.name}
                      </div>
                      <div className="text-muted-foreground text-xs">
                        {k.key_prefix} | Created{" "}
                        {new Date(k.created_at).toLocaleDateString()}
                        {k.last_used_at &&
                          ` | Last used ${new Date(k.last_used_at).toLocaleDateString()}`}
                      </div>
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive rounded p-0.5"
                          onClick={() => handleRevokeKey(k.key_id)}
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="left">
                        {t.apiPublish.revoke}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Call Logs */}
        {tab === "logs" && (
          <div className="p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-muted-foreground text-xs">
                {t.apiPublish.recentCalls(logs.length)}
              </span>
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground rounded p-0.5"
                onClick={fetchLogs}
              >
                <RefreshCwIcon className="size-3" />
              </button>
            </div>
            {logs.length === 0 ? (
              <div className="text-muted-foreground py-4 text-center text-xs">
                {t.apiPublish.noCallsYet}
              </div>
            ) : (
              <div className="space-y-1.5">
                {logs.map((l) => (
                  <LogEntry key={l.call_id} log={l} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Usage Stats */}
        {tab === "stats" && (
          <div className="p-3">
            {stats ? (
              <StatsView stats={stats} />
            ) : (
              <div className="text-muted-foreground py-4 text-center text-xs">
                {t.apiPublish.loadingStats}
              </div>
            )}
          </div>
        )}

        {/* Test Panel */}
        {tab === "test" && (
          <div className="space-y-3 p-3">
            <div className="space-y-2">
              <label className="block text-xs font-medium">
                {t.apiPublish.apiKey}
              </label>
              <input
                type="password"
                className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
                placeholder="oct_..."
                value={testApiKey}
                onChange={(e) => setTestApiKey(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-medium">
                {t.apiPublish.inputLabel}
              </label>
              <textarea
                className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
                rows={3}
                placeholder={t.apiPublish.inputPlaceholder}
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="bg-primary text-primary-foreground hover:bg-primary/90 flex w-full items-center justify-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              disabled={!testApiKey || !testInput || testRunning}
              onClick={handleTest}
            >
              {testRunning ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <>
                  <SendIcon className="size-3" />
                  {t.apiPublish.sendRequest}
                </>
              )}
            </button>
            {testResponse && (
              <div className="space-y-1">
                <div className="text-muted-foreground text-xs font-medium">
                  {t.apiPublish.response}
                </div>
                <pre className="bg-muted/50 max-h-48 overflow-auto rounded p-2 text-xs">
                  {testResponse}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
