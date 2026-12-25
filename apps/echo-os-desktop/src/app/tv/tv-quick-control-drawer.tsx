import {
  CheckCircle2,
  Moon,
  Power,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useState } from "react";
import { resolveCircadianTheme } from "@/core/tv/circadian-ambience";
import type { TVProfileId } from "@/core/tv/preferences";
import {
  executeTVCECAction,
  retryTVSceneFailedActions,
  triggerTVScene,
} from "@/core/tv/tv-os";
import "./tv-overlay-glass.css";

const PICTURE_OPTIONS: ReadonlyArray<{
  id: "standard" | "cinema" | "vivid" | "warm";
  label: string;
}> = [
  { id: "standard", label: "标准" },
  { id: "cinema", label: "影院" },
  { id: "vivid", label: "鲜艳" },
  { id: "warm", label: "护眼" },
];

const SCENE_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "cinema", label: "观影模式" },
  { id: "home", label: "明亮会客" },
  { id: "night", label: "休息模式" },
];

const CEC_OPTIONS: ReadonlyArray<{
  action: "power_on" | "standby" | "active_source" | "volume_down" | "volume_up" | "mute";
  label: string;
}> = [
  { action: "power_on", label: "开机" },
  { action: "standby", label: "待机" },
  { action: "active_source", label: "切回信号源" },
  { action: "volume_down", label: "音量-" },
  { action: "volume_up", label: "音量+" },
  { action: "mute", label: "静音" },
];

const PROFILE_OPTIONS: ReadonlyArray<{ id: TVProfileId; label: string }> = [
  { id: "owner", label: "标准" },
  { id: "elder", label: "长辈关怀" },
  { id: "kids", label: "儿童守护" },
];

export function TVQuickControlDrawer({
  open,
  onClose,
  profile,
  picturePreset,
  onSelectPicturePreset,
  onSwitchProfile,
  onStartScreensaver,
}: {
  open: boolean;
  onClose: () => void;
  profile: TVProfileId;
  picturePreset: string;
  onSelectPicturePreset: (preset: "standard" | "cinema" | "vivid" | "warm") => void;
  onSwitchProfile: (profile: TVProfileId) => void;
  onStartScreensaver: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failedSceneId, setFailedSceneId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string>("");
  const [statusOk, setStatusOk] = useState<boolean | null>(null);

  if (!open) return null;

  const circadian = resolveCircadianTheme();

  const handleScene = async (sceneId: string, label: string) => {
    setBusy(true);
    setStatusNote("");
    try {
      const res = await triggerTVScene(sceneId);
      const verified = Boolean(res.ok && res.verified !== false && !res.partial_failure);
      setStatusOk(verified);
      setFailedSceneId(verified ? null : sceneId);
      setStatusNote(
        verified
          ? `场景「${label}」已执行并通过设备状态回读验证`
          : `场景「${label}」存在未确认设备，可点击重试失败设备`,
      );
    } catch (err) {
      setStatusOk(false);
      setFailedSceneId(sceneId);
      setStatusNote(err instanceof Error ? err.message : `触发「${label}」失败`);
    } finally {
      setBusy(false);
    }
  };

  const handleRetryFailed = async () => {
    if (!failedSceneId) return;
    setBusy(true);
    try {
      const res = await retryTVSceneFailedActions(failedSceneId);
      const verified = Boolean(res.ok && res.verified !== false && !res.partial_failure);
      setStatusOk(verified);
      setFailedSceneId(verified ? null : failedSceneId);
      setStatusNote(verified ? "失败设备已重试并验证恢复" : "部分设备仍未响应，请检查电源或网络");
    } catch (err) {
      setStatusOk(false);
      setStatusNote(err instanceof Error ? err.message : "重试失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCec = async (
    action: "power_on" | "standby" | "active_source" | "volume_down" | "volume_up" | "mute",
    label: string,
  ) => {
    setBusy(true);
    try {
      const res = await executeTVCECAction(action);
      const ok = Boolean(res.ok);
      setStatusOk(ok);
      setStatusNote(
        ok
          ? `HDMI-CEC「${label}」已执行${res.verified ? "（已回读确认）" : ""}`
          : `HDMI-CEC「${label}」未通过确认：${res.error || "设备未响应"}`,
      );
    } catch (err) {
      setStatusOk(false);
      setStatusNote(err instanceof Error ? err.message : `CEC「${label}」失败`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="tv-qc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="客厅快速控制中心"
      data-testid="tv-quick-control-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="tv-qc-drawer">
        <div className="tv-overlay-head">
          <h2 className="tv-overlay-title">
            <SlidersHorizontal size={18} />
            快速控制中心
          </h2>
          <button
            type="button"
            data-tv-focus
            onClick={onClose}
            aria-label="关闭控制中心"
            className="tv-overlay-close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="tv-qc-pill" data-testid="tv-circadian-pill">
          {circadian.phase === "night" ? <Moon size={14} /> : <Sun size={14} />}
          <span>昼夜氛围：{circadian.label}</span>
        </div>

        <section className="tv-qc-section">
          <h3 className="tv-qc-section-label">画质与光机模式</h3>
          <div className="tv-qc-grid-4">
            {PICTURE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-tv-focus
                data-active={picturePreset === opt.id ? "true" : "false"}
                onClick={() => onSelectPicturePreset(opt.id)}
                className="tv-qc-tile"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="tv-qc-section">
          <h3 className="tv-qc-section-label">客厅智能场景（含状态回读）</h3>
          <div className="tv-qc-grid-3">
            {SCENE_OPTIONS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => void handleScene(sc.id, sc.label)}
                className="tv-qc-tile"
              >
                {sc.label}
              </button>
            ))}
          </div>
        </section>

        <section className="tv-qc-section">
          <h3 className="tv-qc-section-label">
            <Power size={13} />
            HDMI-CEC 与音量控制
          </h3>
          <div className="tv-qc-grid-3">
            {CEC_OPTIONS.map((item) => (
              <button
                key={item.action}
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => void handleCec(item.action, item.label)}
                className="tv-qc-tile"
              >
                {item.action === "mute" ? (
                  <VolumeX size={14} />
                ) : item.action === "volume_up" || item.action === "volume_down" ? (
                  <Volume2 size={14} />
                ) : null}
                {item.label}
              </button>
            ))}
          </div>
        </section>

        {statusNote && (
          <div
            role="status"
            data-testid="tv-quick-control-status"
            className={`tv-qc-status ${statusOk ? "tv-qc-status-ok" : "tv-qc-status-warn"}`}
          >
            <div className="flex items-center gap-2">
              {statusOk ? <CheckCircle2 size={15} /> : <RefreshCw size={15} />}
              <span>{statusNote}</span>
            </div>
            {failedSceneId && (
              <button
                type="button"
                data-tv-focus
                disabled={busy}
                onClick={() => void handleRetryFailed()}
                data-testid="btn-retry-scene-failed"
                className="tv-qc-tile"
              >
                重试失败设备
              </button>
            )}
          </div>
        )}

        <section className="tv-qc-section">
          <h3 className="tv-qc-section-label">
            <Shield size={13} />
            家庭成员模式
          </h3>
          <div className="tv-qc-grid-3">
            {PROFILE_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-tv-focus
                data-active={profile === p.id ? "true" : "false"}
                onClick={() => onSwitchProfile(p.id)}
                className="tv-qc-tile"
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>

        <button
          type="button"
          data-tv-focus
          onClick={() => {
            onClose();
            onStartScreensaver();
          }}
          className="tv-qc-primary-cta"
        >
          <Sparkles size={16} />
          进入家庭记忆屏保
        </button>
      </aside>
    </div>
  );
}
