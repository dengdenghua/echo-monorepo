import { useContext, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  filterStorePlugins,
  pluginStatus,
  pluginTitle,
} from "@/components/workspace/agents/plugin-store-section";
import { currentActorId } from "@/core/auth/api";
import { I18nContext } from "@/core/i18n/context";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import {
  hubListPlugins,
  hubChangeLifecycle,
  hubGetPluginConfig,
  hubUpdatePluginConfig,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { TVTextField } from "./text-field";
import { TVConfirm, useTVAction } from "./settings-shared";
import { useTVDialogFocus } from "./use-tv-focus";

type PluginStatusTone = "running" | "stopped" | "error" | "idle";

function tvPluginBadge(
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

export function TVPluginSettings() {
  const actor = currentActorId(),
    cache = useQueryClient(),
    action = useTVAction(),
    locale = useContext(I18nContext)?.locale || "zh-CN",
    copy = pluginStoreCopy(locale);
  const [confirm, setConfirm] = useState<{ name: string; id: string } | null>(
      null,
    ),
    [config, setConfig] = useState<{
      id: string;
      values: Record<string, unknown>;
    } | null>(null);
  const plugins = useQuery({
    queryKey: ["tv-settings", actor, "plugins"],
    queryFn: hubListPlugins,
    retry: false,
  });
  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["tv-settings", actor] }),
      cache.invalidateQueries({ queryKey: ["plugins", "hub"] }),
    ]);
  };
  const runLifecycle = (
    id: string,
    lifecycleAction: HubLifecycleAction,
    feedback: string,
  ) =>
    void action.run(async () => {
      await hubChangeLifecycle(id, lifecycleAction);
      await refresh();
    }, feedback);
  const storePlugins = filterStorePlugins(plugins.data ?? [], {
    excludeIds: HUB_APPLICATION_PLUGIN_IDS,
    copy,
  });
  return (
    <section>
      <h3>{copy.sectionTitle}</h3>
      <p className="tv-muted">{copy.sectionHint}</p>
      {plugins.isError && (
        <p role="alert">
          {copy.unavailable}
          <button data-tv-focus onClick={() => void refresh()}>
            重试
          </button>
        </p>
      )}
      {storePlugins.map((p) => {
        const title = pluginTitle(p, copy);
        const description =
          copy.plugins[p.id]?.description || p.description || "";
        const badge = tvPluginBadge(p, copy);
        const installed = p.installed !== false;
        const configurable =
          installed &&
          (p.loaded || Object.keys(p.config_schema ?? {}).length > 0);
        return (
          <div
            className="tv-plugin-card"
            data-testid={`tv-optional-plugin-${p.id}`}
            key={p.id}
          >
            <div className="tv-plugin-head">
              <EchoEntityIcon
                id={p.id || p.name}
                name={title}
                tags={description ? [description] : undefined}
                kind="plugin"
                size="xl"
                className="tv-plugin-icon"
              />
              <div className="tv-plugin-meta">
                <div className="tv-plugin-title-row">
                  <h4>
                    {title} · {p.version}
                  </h4>
                  <span
                    className={`tv-plugin-status tv-plugin-status-${badge.tone}`}
                  >
                    <span className="tv-plugin-status-dot" aria-hidden="true" />
                    {badge.label}
                  </span>
                </div>
                {description && <p className="tv-plugin-desc">{description}</p>}
                {p.error && (
                  <p role="alert" className="tv-plugin-error">
                    {p.error}
                  </p>
                )}
              </div>
            </div>
            <div className="tv-actions">
              {!installed ? (
                <button
                  data-tv-focus
                  disabled={action.busy}
                  onClick={() =>
                    runLifecycle(p.id, "install", copy.installed(title))
                  }
                >
                  {copy.install} {title}
                </button>
              ) : (
                <>
                  <button
                    data-tv-focus
                    disabled={action.busy}
                    onClick={() =>
                      runLifecycle(
                        p.id,
                        p.enabled ? "disable" : "enable",
                        "插件状态已更新",
                      )
                    }
                  >
                    {p.enabled ? copy.disable : copy.enable} {title}
                  </button>
                  <button
                    data-tv-focus
                    disabled={action.busy}
                    onClick={() => setConfirm({ id: p.id, name: title })}
                  >
                    {copy.uninstall}
                  </button>
                  {configurable && (
                    <button
                      data-tv-focus
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(
                          async () =>
                            setConfig({
                              id: p.id,
                              values: await hubGetPluginConfig(p.id),
                            }),
                          "配置已读取",
                        )
                      }
                    >
                      配置 {title}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })}
      {config && (
        <TVPluginConfig
          id={config.id}
          values={config.values}
          onClose={() => setConfig(null)}
          onSaved={refresh}
        />
      )}
      {action.feedback}
      {confirm && (
        <TVConfirm
          title="卸载插件运行实例"
          busy={action.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void action.run(async () => {
              await hubChangeLifecycle(confirm.id, "uninstall");
              setConfirm(null);
              await refresh();
            }, "插件实例已卸载")
          }
        >
          停止并卸载 {confirm.name}，插件文件和数据保留，可重新安装。
        </TVConfirm>
      )}
    </section>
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
function TVPluginConfig({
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
    <section
      ref={root}
      data-tv-dialog
      role="dialog"
      aria-label="插件配置"
      className="tv-plugin-card"
    >
      <button
        data-tv-focus
        data-tv-back
        disabled={action.busy}
        onClick={onClose}
      >
        返回插件设置
      </button>
      <h4>插件配置</h4>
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
      <button
        data-tv-focus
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
    </section>
  );
}
