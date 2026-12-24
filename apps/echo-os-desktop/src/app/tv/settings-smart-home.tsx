import { useEffect, useState } from "react";
import { Home } from "lucide-react";
import type { TVPreferences } from "@/core/tv/preferences";
import {
  discoverHomeAssistant,
  listHomeAssistantEntities,
  retryTVSceneFailedActions,
  saveHomeAssistantConfig,
  triggerTVScene,
  updateTVScene,
  type HAEntity,
  type HADiscoveredHub,
  type HASceneAction,
  type TVOSState,
  type TVSceneConfig,
  type TVSceneExecutionResult,
} from "@/core/tv/tv-os";
import {
  DEFAULT_TV_SCENES,
  defaultHaActionForScene,
} from "./settings-constants";
import type { useTVAction } from "./settings-shared";

export function TVSmartHomeSettings({
  preferences,
  onSavePreferences,
  tvOSData,
  refetchTvOS,
  action,
}: {
  preferences: TVPreferences;
  onSavePreferences: (next: TVPreferences) => void;
  tvOSData: TVOSState | undefined;
  refetchTvOS: () => Promise<unknown>;
  action: ReturnType<typeof useTVAction>;
}) {
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [webhookUrlDraft, setWebhookUrlDraft] = useState("");
  const [webhookTokenDraft, setWebhookTokenDraft] = useState("");
  const [sceneHaActionsDraft, setSceneHaActionsDraft] = useState<
    HASceneAction[]
  >([]);
  const [haUrlDraft, setHaUrlDraft] = useState("");
  const [haTokenDraft, setHaTokenDraft] = useState("");
  const [discoveredHubs, setDiscoveredHubs] = useState<HADiscoveredHub[]>([]);
  const [haEntities, setHaEntities] = useState<HAEntity[]>([]);
  const [sceneResults, setSceneResults] = useState<Record<string, TVSceneExecutionResult>>({});
  const haConfigured = Boolean(
    tvOSData?.smart_home?.ha_url || tvOSData?.smart_home?.has_ha_token,
  );
  const [haConfigOpen, setHaConfigOpen] = useState(() => !haConfigured);

  useEffect(() => {
    const serverHaUrl = tvOSData?.smart_home?.ha_url;
    if (serverHaUrl && !haUrlDraft) {
      setHaUrlDraft(serverHaUrl);
    }
  }, [tvOSData?.smart_home?.ha_url, haUrlDraft]);

  const resolvedScenes: TVSceneConfig[] =
    Array.isArray(tvOSData?.scenes) && tvOSData.scenes.length > 0
      ? tvOSData.scenes
      : DEFAULT_TV_SCENES;

  return (
    <>
      <div className="tv-device-subsection">
        <h4>
          <Home size={16} aria-hidden="true" /> Home Assistant 一键发现与实体联动
        </h4>
        <div className="tv-ha-setup-card" data-testid="tv-ha-setup">
          <div className="tv-actions">
            <button
              type="button"
              data-tv-focus
              onClick={() =>
                void action.run(async () => {
                  const res = await discoverHomeAssistant(
                    haUrlDraft.trim() ? [haUrlDraft.trim()] : [],
                  );
                  const found = res.discovered ?? [];
                  setDiscoveredHubs(found);
                  if (found.length > 0 && !haUrlDraft) {
                    setHaUrlDraft(found[0]!.url);
                  }
                }, "已完成局域网 Home Assistant 探测")
              }
            >
              一键探测局域网 HA
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() => setHaConfigOpen((open) => !open)}
            >
              {haConfigOpen ? "收起手动连接" : "手动配置连接"}
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() =>
                void action.run(async () => {
                  await saveHomeAssistantConfig({
                    ha_url: haUrlDraft.trim(),
                    ...(haTokenDraft.trim()
                      ? { ha_token: haTokenDraft.trim() }
                      : {}),
                  });
                  setHaTokenDraft("");
                  await refetchTvOS();
                  const list = await listHomeAssistantEntities({
                    ...(haUrlDraft.trim() ? { ha_url: haUrlDraft.trim() } : {}),
                    ...(haTokenDraft.trim()
                      ? { ha_token: haTokenDraft.trim() }
                      : {}),
                  });
                  setHaEntities(list.entities ?? []);
                }, "已保存配置并同步 Home Assistant 实体")
              }
            >
              保存并拉取实体
            </button>
          </div>
          {discoveredHubs.length > 0 && (
            <div className="tv-actions" aria-label="发现的 Home Assistant 实例">
              {discoveredHubs.map((hub) => (
                <button
                  key={hub.url}
                  type="button"
                  data-tv-focus
                  onClick={() => setHaUrlDraft(hub.url)}
                >
                  {`${hub.url}（${hub.requires_token ? "需 Token" : "已连通"}）`}
                </button>
              ))}
            </div>
          )}
          {haConfigOpen && (
            <div className="tv-ha-inputs">
              <label>
                <span>Home Assistant 地址</span>
                <input
                  type="url"
                  data-tv-focus
                  aria-label="Home Assistant 地址"
                  placeholder="例如 http://homeassistant.local:8123"
                  value={haUrlDraft}
                  onChange={(e) => setHaUrlDraft(e.target.value)}
                />
              </label>
              <label>
                <span>
                  {`Long-Lived Access Token${tvOSData?.smart_home?.has_ha_token ? "（已保存）" : ""}`}
                </span>
                <input
                  type="password"
                  data-tv-focus
                  aria-label="Home Assistant Token"
                  placeholder="留空则保留现有 Token"
                  value={haTokenDraft}
                  onChange={(e) => setHaTokenDraft(e.target.value)}
                />
              </label>
            </div>
          )}
          {haEntities.length > 0 && (
            <p className="tv-muted">{`已同步 ${haEntities.length} 个可用灯具/窗帘/场景实体，可在下方各观影场景中点选绑定。`}</p>
          )}
        </div>
      </div>

      <div
        id="tv-smart-home-scenes"
        data-testid="tv-smart-home-scenes"
        className="tv-device-subsection"
      >
        <h4>
          <Home size={16} aria-hidden="true" /> 智能家居观影场景
        </h4>
        <div className="tv-settings-list">
          <button
            type="button"
            data-tv-focus
            aria-pressed={Boolean(preferences.autoCinemaSceneOnPlay)}
            onClick={() =>
              void action.run(async () => {
                onSavePreferences({
                  ...preferences,
                  autoCinemaSceneOnPlay: !preferences.autoCinemaSceneOnPlay,
                });
              }, "开播自动场景设置已更新")
            }
          >
            开播自动进入观影场景：
            {preferences.autoCinemaSceneOnPlay ? "开" : "关"}
          </button>
        </div>
        <div className="tv-scene-grid">
          {resolvedScenes.map((scene) => {
            const isEditing = editingSceneId === scene.id;
            return (
              <div
                key={scene.id}
                className="tv-scene-card"
                data-active={preferences.ambience === scene.ambience}
              >
                <div className="tv-scene-head">
                  <div>
                    <strong>{scene.name}</strong>
                    <small>{scene.description}</small>
                  </div>
                  <div className="tv-actions">
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-primary"
                      aria-label={`执行${scene.name}`}
                      onClick={() =>
                        void action.run(async () => {
                          onSavePreferences({
                            ...preferences,
                            ambience: scene.ambience,
                          });
                          const res = await triggerTVScene(scene.id).catch(
                            () => null,
                          );
                          if (res) {
                            setSceneResults((prev) => ({ ...prev, [scene.id]: res }));
                          }
                          if (
                            typeof scene.display_brightness === "number" &&
                            window.echo?.systemControls
                          ) {
                            void window.echo.systemControls
                              .setDisplayBrightness(scene.display_brightness)
                              .catch(() => {});
                          }
                          if (res?.webhook?.configured && !res.webhook.ok) {
                            throw new Error(
                              res.webhook.error || "场景 Webhook 调用失败",
                            );
                          }
                          if (
                            res?.home_assistant?.configured &&
                            !res.home_assistant.ok
                          ) {
                            const verified = res.home_assistant.verified_count ?? 0;
                            const failed = res.home_assistant.failed_count ?? 0;
                            throw new Error(
                              res.home_assistant.errors?.[0] ||
                                `设备状态回读未全部通过（已验证 ${verified}，失败 ${failed}）`,
                            );
                          }
                        }, `已切换至${scene.name}并完成设备状态核验`)
                      }
                    >
                      立即执行
                    </button>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => {
                        if (isEditing) {
                          setEditingSceneId(null);
                        } else {
                          setEditingSceneId(scene.id);
                          setWebhookUrlDraft(scene.webhook_url || "");
                          setWebhookTokenDraft("");
                          setSceneHaActionsDraft(scene.ha_actions ?? []);
                        }
                      }}
                    >
                      {isEditing ? "收起配置" : "配置联动"}
                    </button>
                  </div>
                </div>
                {(scene.ha_actions?.length ?? 0) > 0 && !isEditing && (
                  <p className="tv-muted">{`已绑定 ${scene.ha_actions!.length} 个 Home Assistant 实体`}</p>
                )}
                {sceneResults[scene.id]?.home_assistant?.configured && (
                  <div className="tv-muted" role="status" data-testid={`tv-scene-verify-${scene.id}`}>
                    {sceneResults[scene.id]!.home_assistant!.ok ? (
                      <span>
                        {`已验证 ${sceneResults[scene.id]!.home_assistant!.verified_count ?? sceneResults[scene.id]!.home_assistant!.executed} 台设备状态到位`}
                      </span>
                    ) : (
                      <div className="tv-actions">
                        <span>
                          {`部分设备未确认到位（已验证 ${sceneResults[scene.id]!.home_assistant!.verified_count ?? 0}，失败 ${sceneResults[scene.id]!.home_assistant!.failed_count ?? 0}）`}
                        </span>
                        <button
                          type="button"
                          data-tv-focus
                          onClick={() =>
                            void action.run(async () => {
                              const retried = await retryTVSceneFailedActions(scene.id);
                              setSceneResults((prev) => ({ ...prev, [scene.id]: retried }));
                              if (retried.home_assistant?.configured && !retried.home_assistant.ok) {
                                throw new Error(
                                  retried.home_assistant.errors?.[0] || "重试后仍有设备状态未确认",
                                );
                              }
                            }, `已完成${scene.name}失败设备恢复与回读校验`)
                          }
                        >
                          重试失败设备
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {isEditing && (
                  <div className="tv-scene-editor">
                    <label>
                      <span>{`${scene.name} Webhook 地址`}</span>
                      <input
                        type="url"
                        data-tv-focus
                        aria-label={`${scene.name} Webhook 地址`}
                        placeholder="例如 http://homeassistant.local:8123/api/webhook/cinema"
                        value={webhookUrlDraft}
                        onChange={(e) => setWebhookUrlDraft(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>
                        {`${scene.name} Bearer Token${scene.has_webhook_token ? "（已保存）" : ""}`}
                      </span>
                      <input
                        type="password"
                        data-tv-focus
                        aria-label={`${scene.name} Bearer Token`}
                        placeholder="留空则保持不变"
                        value={webhookTokenDraft}
                        onChange={(e) => setWebhookTokenDraft(e.target.value)}
                      />
                    </label>
                    {haEntities.length > 0 && (
                      <div className="tv-ha-entity-picker">
                        <span>{`点选绑定到「${scene.name}」的 HA 实体：`}</span>
                        <div className="tv-actions">
                          {haEntities.slice(0, 24).map((entity) => {
                            const bound = sceneHaActionsDraft.some(
                              (item) => item.entity_id === entity.entity_id,
                            );
                            return (
                              <button
                                key={entity.entity_id}
                                type="button"
                                data-tv-focus
                                aria-pressed={bound}
                                onClick={() =>
                                  setSceneHaActionsDraft((prev) =>
                                    prev.some(
                                      (a) => a.entity_id === entity.entity_id,
                                    )
                                      ? prev.filter(
                                          (a) => a.entity_id !== entity.entity_id,
                                        )
                                      : [
                                          ...prev,
                                          defaultHaActionForScene(
                                            entity,
                                            scene.id,
                                          ),
                                        ],
                                  )
                                }
                              >
                                {`${entity.name} (${entity.state})`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="tv-actions">
                      <button
                        type="button"
                        data-tv-focus
                        className="tv-primary"
                        onClick={() =>
                          void action.run(async () => {
                            await updateTVScene(scene.id, {
                              webhook_url: webhookUrlDraft,
                              ...(webhookTokenDraft.trim()
                                ? { webhook_token: webhookTokenDraft.trim() }
                                : {}),
                              ha_actions: sceneHaActionsDraft,
                            });
                            setEditingSceneId(null);
                            await refetchTvOS();
                          }, `${scene.name}联动配置已保存`)
                        }
                      >
                        保存场景配置
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
