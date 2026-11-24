import { useRef, useState } from "react";
import { PERMISSION_LABELS } from "@/components/store/capability-categories";
import { DEFAULT_FEATURED_APP_IDS } from "@/components/store/app-marketplace-panel";
import { useCapabilityIconUrl } from "@/components/store/capability-market-card";
import { pluginStatus } from "@/components/workspace/agents/plugin-store-section";
import type {
  CapabilityInfo,
  CapabilityInstallPlan,
} from "@/core/agents/agent-world-api";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import { hubUpdatePluginConfig } from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
import { TVConfirm, useTVAction } from "./settings-shared";
import { TVTextField } from "./text-field";
import { useTVDialogFocus } from "./use-tv-focus";

export type PluginStatusTone =
  | "running"
  | "stopped"
  | "error"
  | "approval"
  | "idle";

export type UninstallConfirmTarget =
  | { kind: "local"; id: string; name: string }
  | { kind: "capability"; id: string; name: string };

export type PermissionReviewState = {
  capability: CapabilityInfo;
  mode: "install" | "enable";
  plan: CapabilityInstallPlan;
};

export function selectFeaturedCapabilities(
  items: readonly CapabilityInfo[],
): CapabilityInfo[] {
  const firstById = new Map<string, CapabilityInfo>();
  for (const cap of items) {
    const identities = [
      cap.id,
      cap.provider_id,
      cap.codex_plugin_id,
      cap.plugin_name,
    ].filter((identity): identity is string => Boolean(identity));
    for (const identity of identities) {
      if (!firstById.has(identity)) firstById.set(identity, cap);
    }
  }
  const seen = new Set<string>();
  const matched = DEFAULT_FEATURED_APP_IDS.flatMap((id) => {
    const cap = firstById.get(id);
    if (!cap || seen.has(cap.id)) return [];
    seen.add(cap.id);
    return [cap];
  });
  const restFeatured = items.filter(
    (cap) => cap.featured && !seen.has(cap.id),
  );
  return [...matched, ...restFeatured].slice(0, 12);
}

export function tvPluginBadge(
  plugin: HubPluginInfo,
  copy: ReturnType<typeof pluginStoreCopy>,
): { label: string; tone: PluginStatusTone } {
  if (plugin.installed === false) {
    return { label: copy.notInstalled, tone: "idle" };
  }
  const status = pluginStatus(plugin, copy);
  if (status.tone === "destructive") {
    return { label: status.text, tone: "error" };
  }
  if (!plugin.enabled) {
    return { label: status.text, tone: "stopped" };
  }
  return { label: status.text, tone: "running" };
}

export function tvCapabilityBadge(
  cap: CapabilityInfo,
  copy: ReturnType<typeof pluginStoreCopy>,
): { label: string; tone: PluginStatusTone } {
  if (!cap.installed) {
    return { label: copy.notInstalled, tone: "idle" };
  }
  if (cap.permission_review_required) {
    return { label: "待确认权限", tone: "approval" };
  }
  if (!cap.enabled) {
    return { label: copy.disabled, tone: "stopped" };
  }
  return { label: "已启用", tone: "running" };
}

export function capabilityNeedsWorkbenchAuth(cap: CapabilityInfo): boolean {
  return (
    cap.auth_mode !== "none" ||
    Boolean(cap.model_provider || cap.has_cli_auth || cap.oauth_supported)
  );
}

export function TVCapabilityIcon({
  capability,
  title,
  className = "tv-plugin-icon",
}: {
  capability: CapabilityInfo;
  title: string;
  className?: string;
}) {
  const iconUrl = useCapabilityIconUrl(capability);
  return (
    <EchoEntityIcon
      id={capability.id}
      name={title}
      category={capability.category}
      kind={
        capability.source === "codex_plugin"
          ? "plugin"
          : capability.type === "cli"
            ? "engine"
            : "connector"
      }
      iconUrl={iconUrl}
      size="xl"
      className={className}
    />
  );
}

export function parseTVPluginConfig(
  original: Record<string, unknown>,
  draft: Record<string, string | boolean>,
) {
  return Object.fromEntries(
    Object.entries(original).map(([key, value]) => {
      const raw = draft[key];
      if (typeof value === "boolean") return [key, raw === true];
      if (typeof value === "string") return [key, String(raw)];
      if (typeof value === "number") {
        const number = Number(raw);
        if (!String(raw).trim() || !Number.isFinite(number))
          throw new Error(`${key} 需要有效数字`);
        return [key, number];
      }
      try {
        return [key, JSON.parse(String(raw)) as unknown];
      } catch {
        throw new Error(`${key} 的 JSON 格式不正确`);
      }
    }),
  );
}

export function TVPluginConfig({
  id,
  values,
  onClose,
  onSaved,
}: {
  id: string;
  values: Record<string, unknown>;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const root = useRef<HTMLDivElement>(null),
    action = useTVAction();
  useTVDialogFocus(root);
  const [draft, setDraft] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        typeof value === "boolean"
          ? value
          : typeof value === "string"
            ? value
            : JSON.stringify(value, null, 2),
      ]),
    ),
  );
  return (
    <div className="tv-confirm-backdrop">
      <section
        ref={root}
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label="插件配置"
        className="tv-confirm tv-plugin-config-dialog"
      >
        <div className="tv-plugin-head" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h4 style={{ margin: 0 }}>插件配置</h4>
          <button
            data-tv-focus
            data-tv-back
            disabled={action.busy}
            onClick={onClose}
          >
            返回插件设置
          </button>
        </div>
        {Object.entries(values).map(([key, value]) =>
          typeof value === "boolean" ? (
            <button
              key={key}
              data-tv-focus
              disabled={action.busy}
              aria-pressed={draft[key] === true}
              onClick={() => setDraft((d) => ({ ...d, [key]: !d[key] }))}
            >
              {key}：{draft[key] ? "开" : "关"}
            </button>
          ) : (
            <TVTextField
              key={key}
              label={key}
              value={String(draft[key])}
              onChange={(v) => setDraft((d) => ({ ...d, [key]: v }))}
              disabled={action.busy}
              secret={/key|secret|token|password/i.test(key)}
              multiline={value === null || typeof value === "object"}
              maxLength={100000}
            />
          ),
        )}
        {action.feedback}
        <div className="tv-actions">
          <button
            data-tv-focus
            data-tv-initial
            className="tv-primary"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                await hubUpdatePluginConfig(id, parseTVPluginConfig(values, draft));
                await onSaved();
                onClose();
              })
            }
          >
            保存插件配置
          </button>
        </div>
      </section>
    </div>
  );
}

export function TVPluginPermissionDialog({
  review,
  busy,
  onCancel,
  onConfirm,
}: {
  review: PermissionReviewState;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <TVConfirm
      title={`确认插件权限 · ${
        review.capability.name_zh || review.capability.name
      }`}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <span>
        {review.mode === "install"
          ? "先核对签名包会使用的能力；确认后才安装并启用。"
          : "该插件已安装但处于停用状态；确认权限后才会启用。"}
      </span>
      {review.plan.permissions.length > 0 && (
        <ul className="tv-plugin-perm-list">
          {review.plan.permissions.map((perm) => (
            <li key={perm}>{PERMISSION_LABELS[perm] ?? perm}</li>
          ))}
        </ul>
      )}
    </TVConfirm>
  );
}

export function TVPluginUninstallDialog({
  target,
  busy,
  onCancel,
  onConfirm,
}: {
  target: UninstallConfirmTarget;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <TVConfirm
      title={target.kind === "local" ? "卸载插件运行实例" : "卸载插件"}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {target.kind === "local"
        ? `停止并卸载 ${target.name}，插件文件和数据保留，可重新安装。`
        : `停止并卸载 ${target.name}，之后可在此重新安装。`}
    </TVConfirm>
  );
}
