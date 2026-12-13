import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  CircleHelpIcon,
  ExternalLinkIcon,
  Globe2Icon,
  Loader2Icon,
  MonitorIcon,
  RefreshCwIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { getBrowserConfig, updateBrowserConfig } from "@/core/browser/api";
import { useI18n } from "@/core/i18n/hooks";
import { automationSettingsCopy } from "@/core/i18n/locales/automation-settings";
import {
  getLinkOpenTarget,
  setLinkOpenTarget,
  subscribeLinkOpenTarget,
  type LinkOpenTarget,
} from "@/core/settings/automation-preferences";
import {
  getBrowserRelayStatus,
  getDesktopAutomationPermissions,
  openDesktopAutomationPermission,
  subscribeBrowserRelayStatus,
} from "@/core/settings/automation-status-api";
import {
  type Capabilities,
  getCapabilities,
  saveCapabilities,
} from "@/core/settings/capabilities-api";
import { cn } from "@/lib/utils";
import { ComputerUseV2Panel } from "@/app/workspace/computer/computer-use-v2-panel";
import {
  AutomationPluginCard,
  AUTOMATION_PLUGINS_QUERY_KEY,
} from "./automation-plugin-card";

const CAPABILITIES_QUERY_KEY = ["automation-capabilities"] as const;
const RELAY_QUERY_KEY = ["browser-relay-status"] as const;
const DESKTOP_PERMISSIONS_QUERY_KEY = [
  "desktop-automation-permissions",
] as const;
const BROWSER_POLICY_QUERY_KEY = ["browser-site-policy"] as const;

function hostPatterns(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\s,]+/)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

function useCapabilitySettings() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: CAPABILITIES_QUERY_KEY,
    queryFn: getCapabilities,
    staleTime: 30_000,
  });
  const mutation = useMutation({
    mutationFn: (capabilities: Capabilities) => saveCapabilities(capabilities),
    onSuccess: (result) => {
      queryClient.setQueryData(CAPABILITIES_QUERY_KEY, result.capabilities);
      void queryClient.invalidateQueries({
        queryKey: AUTOMATION_PLUGINS_QUERY_KEY,
      });
    },
  });
  const setCapability = async (key: keyof Capabilities, enabled: boolean) => {
    if (!query.data) return;
    return mutation.mutateAsync({ ...query.data, [key]: enabled });
  };
  return { query, mutation, setCapability };
}

function SettingsHeading({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <header className="flex items-start gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        {icon}
      </div>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
          {description}
        </p>
      </div>
    </header>
  );
}

function CapabilitySwitchCard({
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <section className="flex items-start justify-between gap-4 rounded-xl border border-border-default bg-card/35 p-4">
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        aria-label={title}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5 shrink-0"
      />
    </section>
  );
}

function StatusRow({
  label,
  value,
  tone,
  detail,
  action,
}: {
  label: string;
  value: string;
  tone: "success" | "warning" | "danger" | "neutral";
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-12 items-center gap-3 rounded-lg border border-border-subtle px-3 py-2.5">
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 rounded-full ring-4",
          tone === "success" && "bg-success ring-success/10",
          tone === "warning" && "bg-warning ring-warning/10",
          tone === "danger" && "bg-destructive ring-destructive/10",
          tone === "neutral" && "bg-muted-foreground/45 ring-muted/60",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-sm font-medium">{label}</span>{" "}
          <span className="text-xs text-muted-foreground">{value}</span>
        </div>
        {detail ? (
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {detail}
          </p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function BrowserAutomationSettingsPage() {
  const { locale } = useI18n();
  const copy = automationSettingsCopy(locale).capability;
  const queryClient = useQueryClient();
  const { query, mutation, setCapability } = useCapabilitySettings();
  const relay = useQuery({
    queryKey: RELAY_QUERY_KEY,
    queryFn: getBrowserRelayStatus,
    refetchInterval: 2_000,
    retry: false,
  });
  useEffect(
    () =>
      subscribeBrowserRelayStatus((status) => {
        queryClient.setQueryData(RELAY_QUERY_KEY, status);
      }),
    [queryClient],
  );
  const [linkTarget, setTarget] = useState<LinkOpenTarget>(() =>
    getLinkOpenTarget(),
  );
  const [localTarget, setLocalTarget] = useState<LinkOpenTarget>(() =>
    getLinkOpenTarget(true),
  );
  const policy = useQuery({
    queryKey: BROWSER_POLICY_QUERY_KEY,
    queryFn: getBrowserConfig,
    staleTime: 15_000,
  });
  const policyMutation = useMutation({
    mutationFn: updateBrowserConfig,
    onSuccess: (result) => {
      void policy.refetch();
      toast.success(copy.sitePermissionsSaved);
      return result;
    },
  });
  const [allowedHosts, setAllowedHosts] = useState("");
  const [blockedHosts, setBlockedHosts] = useState("");
  const [requireAllowlist, setRequireAllowlist] = useState(false);

  useEffect(() => subscribeLinkOpenTarget(setTarget), []);
  useEffect(() => {
    if (!policy.data) return;
    setAllowedHosts((policy.data.relay_allowed_hosts || []).join(", "));
    setBlockedHosts((policy.data.relay_blocked_hosts || []).join(", "));
    setRequireAllowlist(policy.data.relay_require_allowlist === true);
  }, [policy.data]);

  const relayState = relay.isError
    ? "reconnecting"
    : (relay.data?.connection_state ??
      (relay.data?.connected ? "online" : "offline"));
  const relayTone =
    relayState === "online"
      ? "success"
      : relayState === "reconnecting"
        ? "warning"
        : "danger";
  const rawExtensionVersion = relay.data?.extension_version?.trim() ?? "";
  const formattedExtensionVersion =
    rawExtensionVersion === "local-dev" ? copy.devBuild : rawExtensionVersion;
  const relayVersion = formattedExtensionVersion
    ? `${copy.extensionVersion} ${formattedExtensionVersion}`
    : "";
  const relayReconnectHelp =
    relayState === "offline" ? copy.relayReconnectHelp : "";
  const relayDetail = [relayVersion, relayReconnectHelp]
    .filter(Boolean)
    .join(" · ");

  const toggle = async (enabled: boolean) => {
    try {
      const result = await setCapability("browser_automation", enabled);
      toast.success(copy.browserSettingSaved, {
        description: result?.restart_required
          ? copy.savedRestartCatalog
          : enabled
            ? copy.savedAddedToCatalog
            : copy.savedRemovedFromCatalog,
      });
    } catch {
      toast.error(copy.couldNotSave);
    }
  };

  if (query.isLoading) {
    return <LoadingState label={copy.loadingBrowser} />;
  }

  return (
    <div className="space-y-6">
      <SettingsHeading
        icon={<Globe2Icon className="size-5" />}
        title={copy.browserTitle}
        description={copy.browserDescription}
      />
      <AutomationPluginCard pluginId="browser_control" />
      <CapabilitySwitchCard
        title={copy.allowBrowserActions}
        description={copy.allowBrowserDescription}
        checked={query.data?.browser_automation === true}
        disabled={mutation.isPending || !query.data}
        onCheckedChange={(value) => void toggle(value)}
      />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{copy.extensionConnection}</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {copy.extensionConnectionDesc}
            </p>
          </div>
          {relayState !== "online" ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={relay.isFetching}
              onClick={() => void relay.refetch()}
            >
              <RefreshCwIcon
                className={cn(
                  "mr-1.5 size-3.5",
                  relay.isFetching && "animate-spin",
                )}
              />
              {copy.reconnectExtension}
            </Button>
          ) : null}
        </div>
        <StatusRow
          label={copy.relayLabel}
          value={
            relayState === "online"
              ? copy.online
              : relayState === "reconnecting"
                ? copy.reconnecting
                : copy.offline
          }
          tone={relayTone}
          detail={relayDetail || undefined}
        />
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">
            {copy.rememberSitePermissions}
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {copy.rememberSitePermissionsDesc}
          </p>
        </div>
        <div className="flex items-start justify-between gap-4 rounded-lg border border-border-subtle px-3 py-2.5">
          <div>
            <div className="text-sm font-medium">{copy.onlyAllowlisted}</div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {copy.onlyAllowlistedDesc}
            </div>
          </div>
          <Switch
            checked={requireAllowlist}
            onCheckedChange={setRequireAllowlist}
            aria-label={copy.onlyAllowlisted}
          />
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{copy.allowedSites}</span>
          <Input
            value={allowedHosts}
            onChange={(event) => setAllowedHosts(event.target.value)}
            placeholder="example.com, *.example.com"
            aria-label={copy.allowedSites}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{copy.blockedSites}</span>
          <Input
            value={blockedHosts}
            onChange={(event) => setBlockedHosts(event.target.value)}
            placeholder="accounts.example.com"
            aria-label={copy.blockedSites}
          />
        </label>
        <Button
          type="button"
          size="sm"
          disabled={policy.isLoading || policyMutation.isPending}
          onClick={() =>
            policyMutation.mutate({
              relay_allowed_hosts: hostPatterns(allowedHosts),
              relay_blocked_hosts: hostPatterns(blockedHosts),
              relay_require_allowlist: requireAllowlist,
            })
          }
        >
          {policyMutation.isPending ? copy.saving : copy.saveSitePermissions}
        </Button>
      </section>

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">{copy.openLinksIn}</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {copy.openLinksInDesc}
          </p>
        </div>
        <Select
          value={linkTarget}
          onValueChange={(value: LinkOpenTarget) => {
            setLinkOpenTarget(value);
            setTarget(value);
          }}
        >
          <SelectTrigger
            className="w-full sm:w-64"
            aria-label={copy.linkOpenTargetAria}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="external">{copy.externalBrowser}</SelectItem>
            <SelectItem value="in_app">{copy.insideEcho}</SelectItem>
          </SelectContent>
        </Select>
        <h3 className="text-sm font-semibold">{copy.localUrlTarget}</h3>
        <p className="text-xs text-muted-foreground">
          {copy.localUrlTargetDesc}
        </p>
        <Select
          value={localTarget}
          onValueChange={(value: LinkOpenTarget) => {
            setLinkOpenTarget(value, true);
            setLocalTarget(value);
          }}
        >
          <SelectTrigger
            className="w-full sm:w-64"
            aria-label={copy.localUrlTarget}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="external">{copy.externalBrowser}</SelectItem>
            <SelectItem value="in_app">{copy.insideEcho}</SelectItem>
          </SelectContent>
        </Select>
      </section>
    </div>
  );
}

export function DesktopAutomationSettingsPage() {
  const { locale } = useI18n();
  const copy = automationSettingsCopy(locale).capability;
  const { query, mutation, setCapability } = useCapabilitySettings();
  const permissions = useQuery({
    queryKey: DESKTOP_PERMISSIONS_QUERY_KEY,
    queryFn: getDesktopAutomationPermissions,
    refetchInterval: 4_000,
  });
  const data = permissions.data;
  const isMacHost = data?.platform === "darwin" || data?.platform === "macos";

  const toggle = async (enabled: boolean) => {
    try {
      const result = await setCapability("desktop_automation", enabled);
      toast.success(copy.desktopSettingSaved, {
        description: result?.restart_required
          ? copy.savedRestartCatalog
          : enabled
            ? copy.savedAddedToCatalog
            : copy.savedRemovedFromCatalog,
      });
    } catch {
      toast.error(copy.couldNotSave);
    }
  };

  if (query.isLoading) {
    return <LoadingState label={copy.loadingDesktop} />;
  }

  const permissionValue = (value: string) =>
    value === "granted"
      ? copy.permAllowed
      : value === "denied" || value === "restricted"
        ? copy.permNotAllowed
        : copy.permDesktopOnly;

  return (
    <div className="space-y-6">
      <SettingsHeading
        icon={<MonitorIcon className="size-5" />}
        title={copy.desktopTitle}
        description={copy.desktopDescription}
      />
      <AutomationPluginCard pluginId="computer_control" />
      <CapabilitySwitchCard
        title={copy.allowDesktopActions}
        description={copy.allowDesktopDescription}
        checked={query.data?.desktop_automation === true}
        disabled={mutation.isPending || !query.data}
        onCheckedChange={(value) => void toggle(value)}
      />

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">
            {isMacHost ? copy.macPermissions : copy.desktopExecutorPermissions}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {data?.supported
              ? copy.permissionsAutoRefresh
              : copy.permissionsConnectExecutor}
          </p>
        </div>
        <StatusRow
          label={copy.screenRecording}
          value={permissionValue(data?.screenRecording ?? "unknown")}
          tone={
            data?.screenRecording === "granted"
              ? "success"
              : data?.supported
                ? "danger"
                : "neutral"
          }
          action={
            data?.supported && data.screenRecording !== "granted" ? (
              <PermissionButton
                permission="screen-recording"
                label={copy.openSettings}
              />
            ) : undefined
          }
        />
        <StatusRow
          label={copy.accessibility}
          value={permissionValue(data?.accessibility ?? "unknown")}
          tone={
            data?.accessibility === "granted"
              ? "success"
              : data?.supported
                ? "danger"
                : "neutral"
          }
          action={
            data?.supported && data.accessibility !== "granted" ? (
              <PermissionButton
                permission="accessibility"
                label={copy.openSettings}
              />
            ) : undefined
          }
        />
      </section>

      <div className="flex items-start gap-2 rounded-xl border border-border-subtle bg-muted/20 px-3 py-3 text-xs leading-5 text-muted-foreground">
        {data?.supported ? (
          <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" />
        ) : (
          <CircleHelpIcon className="mt-0.5 size-4 shrink-0" />
        )}
        <span>{copy.twoGatesHint}</span>
      </div>

      <ComputerUseV2Panel defaultExpanded={false} />
    </div>
  );
}

function PermissionButton({
  permission,
  label,
}: {
  permission: "screen-recording" | "accessibility";
  label: string;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="shrink-0"
      onClick={() => void openDesktopAutomationPermission(permission)}
    >
      <ExternalLinkIcon className="mr-1.5 size-3.5" />
      {label}
    </Button>
  );
}

function LoadingState({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="flex items-center py-8 text-sm text-muted-foreground"
    >
      <Loader2Icon className="mr-2 size-4 animate-spin" />
      {label}
    </div>
  );
}
