import {
  CheckIcon,
  ClipboardIcon,
  Loader2Icon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  apiClient,
  type Agent,
  type PublishedAPI,
} from "./api-publish-client";

export function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error(t.clipboard.failedToCopyToClipboard);
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="text-muted-foreground hover:text-foreground rounded p-0.5 transition-colors"
    >
      {copied ? (
        <CheckIcon className="size-3" />
      ) : (
        <ClipboardIcon className="size-3" />
      )}
    </button>
  );
}

export function PublishForm({
  agents,
  onPublished,
  onCancel,
}: {
  agents: Agent[];
  onPublished: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [agentName, setAgentName] = useState(agents[0]?.name ?? "");
  const [endpointPath, setEndpointPath] = useState("");
  const [description, setDescription] = useState("");
  const [rateRpm, setRateRpm] = useState(60);
  const [rateDaily, setRateDaily] = useState(1000);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await apiClient.publish({
        name,
        agent_name: agentName,
        endpoint_path: endpointPath,
        description,
        rate_limit_rpm: rateRpm,
        rate_limit_daily: rateDaily,
      });
      onPublished();
    } catch (err) {
      swallow(err);
      setError(err instanceof Error ? err.message : "Publish failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 border-b p-4">
      <div className="text-sm font-medium">
        {t.apiPublish.publishAgentAsApi}
      </div>

      {error && <div className="text-xs text-destructive">{error}</div>}

      <div className="space-y-2">
        <label className="block text-xs font-medium">
          {t.apiPublish.apiName}
        </label>
        <input
          className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
          placeholder="My Agent API"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium">
          {t.apiPublish.agent}
        </label>
        <select
          className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
          value={agentName}
          onChange={(e) => setAgentName(e.target.value)}
        >
          {agents.map((a) => (
            <option key={a.name} value={a.name}>
              {a.display_name || a.name}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium">
          {t.apiPublish.endpointPath}
          <span className="text-muted-foreground ml-1 font-normal">
            {t.apiPublish.endpointPathHint}
          </span>
        </label>
        <div className="flex items-center gap-1 text-xs">
          <span className="text-muted-foreground">/api/published/</span>
          <input
            className="bg-muted/50 border-border flex-1 rounded border px-2 py-1.5 text-xs"
            placeholder="my-agent"
            value={endpointPath}
            onChange={(e) =>
              setEndpointPath(
                e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""),
              )
            }
          />
          <span className="text-muted-foreground">/run</span>
        </div>
      </div>

      <div className="space-y-2">
        <label className="block text-xs font-medium">
          {t.skillsMarket.description}
        </label>
        <textarea
          className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
          rows={2}
          placeholder="Optional description..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="block text-xs font-medium">
            {t.apiPublish.rpmLimit}
          </label>
          <input
            type="number"
            className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
            value={rateRpm}
            min={1}
            max={10000}
            onChange={(e) => setRateRpm(Number(e.target.value))}
          />
        </div>
        <div className="space-y-1">
          <label className="block text-xs font-medium">
            {t.apiPublish.dailyLimit}
          </label>
          <input
            type="number"
            className="bg-muted/50 border-border w-full rounded border px-2 py-1.5 text-xs"
            value={rateDaily}
            min={1}
            max={1000000}
            onChange={(e) => setRateDaily(Number(e.target.value))}
          />
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <button
          type="button"
          className="bg-primary text-primary-foreground hover:bg-primary/90 flex-1 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          disabled={!name || !agentName || !endpointPath || submitting}
          onClick={handleSubmit}
        >
          {submitting ? (
            <Loader2Icon className="mx-auto size-3.5 animate-spin" />
          ) : (
            t.apiPublish.publish
          )}
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground rounded px-3 py-1.5 text-xs"
          onClick={onCancel}
        >
          {t.apiPublish.cancel}
        </button>
      </div>
    </div>
  );
}

export function APIListItem({
  api,
  onClick,
  onDelete,
}: {
  api: PublishedAPI;
  onClick: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className="hover:bg-accent/30 flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 transition-colors"
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onClick();
      }}
    >
      <div
        className={cn(
          "size-2 shrink-0 rounded-lg",
          api.enabled ? "bg-success" : "bg-muted-foreground/40",
        )}
      />
      <div className="flex-1 min-w-0">
        <div className="truncate text-xs font-medium">{api.name}</div>
        <div className="text-muted-foreground truncate text-xs">
          /{api.endpoint_path} | {api.agent_name}
          {api.key_count > 0 && ` | ${api.key_count} keys`}
        </div>
      </div>
      <button
        type="button"
        className="text-muted-foreground hover:text-destructive rounded p-0.5 transition-colors"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <Trash2Icon className="size-3" />
      </button>
    </div>
  );
}
