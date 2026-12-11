import { ClipboardPasteIcon } from "lucide-react";
import { useState, type ClipboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CodexHotspotPanel } from "@/components/workspace/codex-hotspot-panel";
import { parseHotspotInvitationText } from "@/core/agents/hotspot-config";
import { useI18n } from "@/core/i18n/hooks";

import { hotspotConnectRequest } from "./hotspot-api";
import { hotspotSharingCopy } from "./hotspot-copy";

type Discovery = { base_url: string; models: string[] };

export function EchoModelHotspotSettings({
  onConnected,
  embedded = false,
}: {
  onConnected: () => void;
  embedded?: boolean;
}) {
  const { locale } = useI18n();
  const copy = hotspotSharingCopy(locale).connect;
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [name, setName] = useState(copy.defaultConnectionName);
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pasteHint, setPasteHint] = useState("");
  const [connected, setConnected] = useState(false);
  const [entryId, setEntryId] = useState(
    () => `echo_hotspot_${crypto.randomUUID()}`,
  );

  const invalidate = () => {
    setDiscovery(null);
    setModel("");
    setConnected(false);
  };

  const applyParsedInvitation = (raw: string): boolean => {
    const parsed = parseHotspotInvitationText(raw);
    if (!parsed) return false;
    if (parsed.baseUrl) setBaseUrl(parsed.baseUrl);
    if (parsed.token) setToken(parsed.token);
    if (parsed.label && (!name.trim() || name === copy.defaultConnectionName)) {
      setName(parsed.label);
    }
    invalidate();
    setError("");
    setPasteHint(copy.pasteSuccess);
    return true;
  };

  const handleFieldPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const raw = event.clipboardData?.getData("text") ?? "";
    if (!raw.trim().startsWith("{") && !raw.includes("\n")) return;
    if (applyParsedInvitation(raw)) {
      event.preventDefault();
    }
  };

  const handleClipboardPaste = async () => {
    setError("");
    setPasteHint("");
    const readText = navigator.clipboard?.readText;
    if (typeof readText !== "function") {
      setPasteHint(copy.pasteClipboardUnsupported);
      return;
    }
    try {
      const raw = await readText.call(navigator.clipboard);
      if (!applyParsedInvitation(raw)) {
        setError(copy.pasteInvalid);
      }
    } catch {
      setPasteHint(copy.pasteClipboardUnsupported);
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setPasteHint("");
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.connectFailedFallback);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={embedded ? "space-y-4" : "space-y-4 rounded-lg border p-4"}
      aria-label={copy.ariaLabel}
    >
      {!embedded && (
        <div>
          <h3 className="font-medium">{copy.personalHeading}</h3>
          <p className="text-sm text-muted-foreground">
            {copy.personalSubheading}
          </p>
        </div>
      )}
      <div className="divide-y rounded-xl border border-border-default bg-card/45">
        <details className="px-4 py-3.5">
          <summary className="cursor-pointer text-sm font-medium">
            {copy.summaryTitle}
          </summary>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{copy.summaryHint}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={busy}
              onClick={() => void handleClipboardPaste()}
            >
              <ClipboardPasteIcon className="size-3.5" aria-hidden="true" />
              {copy.pasteFromClipboard}
            </Button>
          </div>
          {pasteHint && (
            <p role="status" className="mt-2 text-xs text-muted-foreground">
              {pasteHint}
            </p>
          )}
          <form
            className="mt-3 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const found = await hotspotConnectRequest<Discovery>(
                  "/api/a2a/hotspot/discover",
                  {
                    base_url: baseUrl,
                    token,
                  },
                );
                setDiscovery(found);
                setModel(found.models[0] ?? "");
                setConnected(false);
              });
            }}
          >
            <label className="block text-sm">
              {copy.connectionNameLabel}
              <Input
                disabled={busy}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 h-9"
              />
            </label>
            <label className="block text-sm">
              {copy.baseUrlLabel}
              <Input
                disabled={busy}
                required
                type="url"
                placeholder={copy.baseUrlPlaceholder}
                value={baseUrl}
                onPaste={handleFieldPaste}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  invalidate();
                }}
                className="mt-1 h-9"
              />
            </label>
            <label className="block text-sm">
              {copy.tokenLabel}
              <Input
                disabled={busy}
                required
                type="password"
                autoComplete="off"
                value={token}
                onPaste={handleFieldPaste}
                onChange={(e) => {
                  setToken(e.target.value);
                  invalidate();
                }}
                className="mt-1 h-9"
              />
            </label>
            <p className="text-xs text-muted-foreground">{copy.urlHint}</p>
            <Button
              disabled={
                busy || !token.trim() || !baseUrl.trim() || !name.trim()
              }
              type="submit"
              variant="outline"
              size="sm"
            >
              {busy ? copy.busy : copy.verifyButton}
            </Button>
          </form>
          {discovery && !discovery.models.length && (
            <p role="status" className="mt-3 text-sm text-muted-foreground">
              {copy.noModelsNotice}
            </p>
          )}
          {discovery && discovery.models.length > 0 && (
            <div className="mt-3 space-y-3 border-t border-border-default/60 pt-3">
              <label className="block text-sm">
                {copy.hotspotModelLabel}
                <select
                  disabled={busy || connected}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="mt-1 block h-9 w-full rounded-lg border border-border-default bg-background px-3 text-sm"
                >
                  {discovery.models.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={busy || !model || connected}
                onClick={() =>
                  void run(async () => {
                    const result = await hotspotConnectRequest<{
                      _status?: { ok?: boolean; error?: string };
                    }>(
                      `/api/config/custom-models/${entryId}`,
                      {
                        name: name.trim() || "模型热点",
                        display_name: name.trim() || "模型热点",
                        provider: "openai",
                        base_url: discovery.base_url,
                        api_key: token,
                        models: [model],
                        wire_api: "responses",
                        codex_wire_api: "responses",
                        supports_tool_use: true,
                        compat_profile: "echo_hotspot",
                        omit_sampling_parameters: true,
                      },
                      "PUT",
                    );
                    if (result._status?.ok === false) {
                      throw new Error(
                        result._status.error ?? copy.routeErrorFallback,
                      );
                    }
                    setConnected(true);
                    setToken("");
                    setEntryId(`echo_hotspot_${crypto.randomUUID()}`);
                    onConnected();
                  })
                }
              >
                {copy.addButton}
              </Button>
            </div>
          )}
        </details>
        <CodexHotspotPanel />
      </div>
      {connected && (
        <p role="status" className="text-sm">
          {copy.addedStatus(name)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
