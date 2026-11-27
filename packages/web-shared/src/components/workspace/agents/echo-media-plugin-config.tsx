import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/core/i18n/hooks";
import {
  echoMediaConfigCopy,
  type EchoMediaConfigCopy,
} from "@/core/i18n/locales/plugin-store";
import {
  hubGetPluginConfig,
  hubTestEchoMedia,
  hubUpdatePluginConfig,
  type EchoMediaTestResult,
} from "@/core/plugins/api";
import { workbenchActionErrorMessage } from "@/core/workbench/workbench-permissions";

type MediaProvider =
  | "auto"
  | "echo_account"
  | "echo_gateway"
  | "volcano"
  | "agnes"
  | "openai";

interface OctAccountStatus {
  linked: boolean;
  email: string;
  token_invalid: boolean;
  surplus_credits: number | null;
}

interface MediaPresetEntry {
  image: string[];
  video: string[];
}

interface EchoMediaConfigState {
  provider: MediaProvider;
  base_url: string;
  image_model: string;
  video_model: string;
  api_key_configured: boolean;
  api_key_hint: string;
  image_available: boolean;
  video_available: boolean;
  detected_env_providers: string[];
  oct_account: OctAccountStatus;
  presets: Record<string, MediaPresetEntry>;
}

function asProvider(value: unknown): MediaProvider {
  return value === "echo_account" ||
    value === "echo_gateway" ||
    value === "volcano" ||
    value === "agnes" ||
    value === "openai"
    ? value
    : "auto";
}

function parseOctAccount(raw: unknown): OctAccountStatus {
  if (!raw || typeof raw !== "object") {
    return { linked: false, email: "", token_invalid: false, surplus_credits: null };
  }
  const obj = raw as Record<string, unknown>;
  return {
    linked: obj.linked === true,
    email: typeof obj.email === "string" ? obj.email : "",
    token_invalid: obj.token_invalid === true,
    surplus_credits:
      typeof obj.surplus_credits === "number" && Number.isFinite(obj.surplus_credits)
        ? obj.surplus_credits
        : null,
  };
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

function parsePresets(raw: unknown): Record<string, MediaPresetEntry> {
  if (!raw || typeof raw !== "object") return {};
  const result: Record<string, MediaPresetEntry> = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    result[key] = {
      image: asStringList(obj.image),
      video: asStringList(obj.video),
    };
  }
  return result;
}

function parseMediaConfig(raw: Record<string, unknown>): EchoMediaConfigState {
  return {
    provider: asProvider(raw.provider),
    base_url: typeof raw.base_url === "string" ? raw.base_url : "",
    image_model: typeof raw.image_model === "string" ? raw.image_model : "",
    video_model: typeof raw.video_model === "string" ? raw.video_model : "",
    api_key_configured: raw.api_key_configured === true,
    api_key_hint: typeof raw.api_key_hint === "string" ? raw.api_key_hint : "",
    image_available: raw.image_available === true,
    video_available: raw.video_available === true,
    detected_env_providers: asStringList(raw.detected_env_providers),
    oct_account: parseOctAccount(raw.oct_account),
    presets: parsePresets(raw.presets),
  };
}

function ModelPresetChips({
  label,
  options,
  activeValue,
  disabled,
  onSelect,
}: {
  label: string;
  options: string[];
  activeValue: string;
  disabled: boolean;
  onSelect: (modelId: string) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 pt-0.5">
      <span className="text-micro text-muted-foreground">{label}:</span>
      {options.map((modelId) => {
        const active = activeValue.trim() === modelId;
        return (
          <button
            key={modelId}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(modelId)}
            className={`rounded border px-1.5 py-0.5 text-micro transition-colors disabled:opacity-50 ${
              active
                ? "border-primary/60 bg-primary/10 font-medium text-foreground"
                : "border-border/70 bg-background/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
            }`}
          >
            {modelId}
          </button>
        );
      })}
    </div>
  );
}

function EchoMediaConfigForm({
  initial,
  copy,
  canManage,
  pending,
  testing,
  testResult,
  testError,
  onClearTest,
  onTest,
  onSave,
}: {
  initial: EchoMediaConfigState;
  copy: EchoMediaConfigCopy;
  canManage: boolean;
  pending: boolean;
  testing: boolean;
  testResult: EchoMediaTestResult | null;
  testError: string | null;
  onClearTest: () => void;
  onTest: (payload: Record<string, unknown>) => void;
  onSave: (payload: Record<string, unknown>) => void;
}) {
  const [provider, setProvider] = useState<MediaProvider>(initial.provider);
  const [baseUrl, setBaseUrl] = useState(initial.base_url);
  const [apiKey, setApiKey] = useState("");
  const [imageModel, setImageModel] = useState(initial.image_model);
  const [videoModel, setVideoModel] = useState(initial.video_model);

  const busy = pending || testing;
  const usesEchoAccount = provider === "echo_account";
  const presetKey =
    provider === "auto"
      ? initial.oct_account.linked
        ? "echo_account"
        : "echo_gateway"
      : provider;
  const activePresets = initial.presets[presetKey];

  const buildPayload = (): Record<string, unknown> => {
    const payload: Record<string, unknown> = {
      provider,
      base_url: usesEchoAccount ? "" : baseUrl.trim(),
      image_model: imageModel.trim(),
      video_model: videoModel.trim(),
    };
    if (!usesEchoAccount && apiKey.trim()) {
      payload.api_key = apiKey.trim();
    }
    return payload;
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSave(buildPayload());
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="echo-media-provider" className="text-xs">
          {copy.providerLabel}
        </Label>
        <Select
          value={provider}
          onValueChange={(next) => {
            onClearTest();
            setProvider(asProvider(next));
          }}
          disabled={!canManage || busy}
        >
          <SelectTrigger id="echo-media-provider" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{copy.providers.auto}</SelectItem>
            <SelectItem value="echo_account">
              {copy.providers.echo_account}
            </SelectItem>
            <SelectItem value="echo_gateway">
              {copy.providers.echo_gateway}
            </SelectItem>
            <SelectItem value="volcano">{copy.providers.volcano}</SelectItem>
            <SelectItem value="agnes">{copy.providers.agnes}</SelectItem>
            <SelectItem value="openai">{copy.providers.openai}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {!usesEchoAccount ? (
        <div className="space-y-1">
          <Label htmlFor="echo-media-base-url" className="text-xs">
            {copy.baseUrlLabel}
          </Label>
          <Input
            id="echo-media-base-url"
            type="url"
            value={baseUrl}
            disabled={!canManage || busy}
            onChange={(e) => {
              onClearTest();
              setBaseUrl(e.target.value);
            }}
            placeholder="https://api.echo-age.com/v1"
            className="h-8 text-xs"
          />
        </div>
      ) : null}

      {usesEchoAccount ? (
        <p
          className="rounded-md border border-border/60 bg-background/50 px-2.5 py-2 text-xs text-muted-foreground"
          data-testid="echo-media-oct-auto-note"
        >
          {copy.octAutoKeyNote}
        </p>
      ) : (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="echo-media-api-key" className="text-xs">
              {copy.apiKeyLabel}
            </Label>
            {canManage && initial.api_key_configured ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onClearTest();
                  onSave({ clear_api_key: true });
                }}
                className="text-xs text-muted-foreground underline hover:text-destructive disabled:opacity-50"
              >
                {copy.clearApiKey}
              </button>
            ) : null}
          </div>
          <Input
            id="echo-media-api-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            disabled={!canManage || busy}
            onChange={(e) => {
              onClearTest();
              setApiKey(e.target.value);
            }}
            placeholder={
              initial.api_key_configured
                ? copy.apiKeyKeepHint(initial.api_key_hint)
                : copy.apiKeyPlaceholder
            }
            className="h-8 text-xs"
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="echo-media-image-model" className="text-xs">
            {copy.imageModelLabel}
          </Label>
          <Input
            id="echo-media-image-model"
            value={imageModel}
            disabled={!canManage || busy}
            onChange={(e) => setImageModel(e.target.value)}
            placeholder="doubao-seedream-5.0-lite"
            className="h-8 text-xs"
          />
          <ModelPresetChips
            label={copy.presetsLabel}
            options={activePresets?.image ?? []}
            activeValue={imageModel}
            disabled={!canManage || busy}
            onSelect={setImageModel}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="echo-media-video-model" className="text-xs">
            {copy.videoModelLabel}
          </Label>
          <Input
            id="echo-media-video-model"
            value={videoModel}
            disabled={!canManage || busy}
            onChange={(e) => setVideoModel(e.target.value)}
            placeholder="doubao-seedance-1.5-pro"
            className="h-8 text-xs"
          />
          <ModelPresetChips
            label={copy.presetsLabel}
            options={activePresets?.video ?? []}
            activeValue={videoModel}
            disabled={!canManage || busy}
            onSelect={setVideoModel}
          />
        </div>
      </div>

      {testResult ? (
        <p
          data-testid="echo-media-test-result"
          className={`text-xs ${
            testResult.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
          }`}
        >
          {testResult.ok
            ? copy.testSuccess(testResult.models_found ?? 0, testResult.latency_ms ?? 0)
            : copy.testFailed(testResult.message || copy.saveFailed)}
        </p>
      ) : testError ? (
        <p data-testid="echo-media-test-result" className="text-xs text-destructive">
          {copy.testFailed(testError)}
        </p>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid="echo-media-test-button"
            onClick={() => onTest(buildPayload())}
          >
            {testing ? copy.testing : copy.testConnection}
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {pending ? copy.saving : copy.save}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export function EchoMediaPluginConfig({
  canManage,
}: {
  canManage: boolean;
}) {
  const { locale } = useI18n();
  const copy = echoMediaConfigCopy(locale);
  const queryClient = useQueryClient();

  const configQuery = useQuery({
    queryKey: ["plugin-config", "echo_media"],
    queryFn: () => hubGetPluginConfig("echo_media"),
  });

  const saveMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      hubUpdatePluginConfig("echo_media", payload),
    onSuccess: () => {
      toast.success(copy.saved);
      void queryClient.invalidateQueries({
        queryKey: ["plugin-config", "echo_media"],
      });
    },
    onError: (err) => {
      toast.error(workbenchActionErrorMessage(err) || copy.saveFailed);
    },
  });

  const testMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => hubTestEchoMedia(payload),
  });

  const parsed = configQuery.data
    ? parseMediaConfig(configQuery.data)
    : null;
  const formKey = configQuery.data
    ? JSON.stringify([
        parsed?.provider,
        parsed?.base_url,
        parsed?.image_model,
        parsed?.video_model,
        parsed?.api_key_configured,
        parsed?.api_key_hint,
        parsed?.oct_account.linked,
        parsed?.oct_account.token_invalid,
      ])
    : "loading";

  return (
    <div
      className="space-y-3 rounded-lg border border-border/70 bg-muted/15 p-3"
      data-testid="echo-media-plugin-config"
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground">
            {copy.sectionTitle}
          </span>
          {parsed ? (
            <div className="flex items-center gap-1.5">
              <Badge
                variant={parsed.image_available ? "secondary" : "outline"}
                className="text-micro"
              >
                {copy.imageStatus}:{" "}
                {parsed.image_available ? copy.ready : copy.needsSetup}
              </Badge>
              <Badge
                variant={parsed.video_available ? "secondary" : "outline"}
                className="text-micro"
              >
                {copy.videoStatus}:{" "}
                {parsed.video_available ? copy.ready : copy.needsSetup}
              </Badge>
            </div>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {copy.sectionHint}
        </p>
        {parsed ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs"
            data-testid="echo-media-oct-status"
          >
            <span
              className={
                parsed.oct_account.token_invalid
                  ? "text-destructive"
                  : "text-muted-foreground"
              }
            >
              {parsed.oct_account.token_invalid
                ? copy.octExpired
                : parsed.oct_account.linked
                  ? copy.octLinked(parsed.oct_account.email)
                  : copy.octUnlinked}
            </span>
            {parsed.oct_account.linked &&
            !parsed.oct_account.token_invalid &&
            parsed.oct_account.surplus_credits !== null ? (
              <Badge
                variant="secondary"
                className="text-micro"
                data-testid="echo-media-oct-credits"
              >
                {copy.octCredits(parsed.oct_account.surplus_credits)}
              </Badge>
            ) : null}
          </div>
        ) : null}
        {parsed && parsed.detected_env_providers.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {copy.envDetected(parsed.detected_env_providers.join(", "))}
          </p>
        ) : null}
      </div>

      {configQuery.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {copy.loadFailed}
        </p>
      ) : null}

      {parsed ? (
        <EchoMediaConfigForm
          key={formKey}
          initial={parsed}
          copy={copy}
          canManage={canManage}
          pending={saveMutation.isPending}
          testing={testMutation.isPending}
          testResult={testMutation.data ?? null}
          testError={
            testMutation.isError
              ? workbenchActionErrorMessage(testMutation.error) || copy.saveFailed
              : null
          }
          onClearTest={() => testMutation.reset()}
          onTest={(payload) => testMutation.mutate(payload)}
          onSave={(payload) => saveMutation.mutate(payload)}
        />
      ) : null}
    </div>
  );
}
