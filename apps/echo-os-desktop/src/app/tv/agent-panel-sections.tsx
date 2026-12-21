import type { RefObject } from "react";
import {
  AlertCircle,
  History,
  ScanEye,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { EchoTaskProjection } from "@/appliance/task-space";
import type { CrossScreenHandoff } from "@/core/ambient";
import type {
  EngineCatalogEntry,
  RoleCatalogEntry,
} from "@/core/engines/catalog";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import type { TVCapturedFrame } from "@/core/tv/tv-os";
import { timeLabel } from "./player";

const XRAY_INTENTS = [
  "识别当前画面人物与场景细节",
  "结合台词解释这段剧情与伏笔",
  "推荐同风格的高分影片",
] as const;

export function TVAgentWelcomeHeader({
  history,
  privacyShield,
  privacyShieldLabel,
  onClose,
  onTogglePrivacyShield,
  onOpenHistory,
}: {
  history: boolean;
  privacyShield: boolean;
  privacyShieldLabel: string;
  onClose: () => void;
  onTogglePrivacyShield: () => void;
  onOpenHistory: () => void;
}) {
  return (
    <header className="tv-panel-header">
      <button type="button" data-tv-focus data-tv-back onClick={onClose}>
        返回
      </button>
      <div className="tv-echo-sheet-brand">
        <div className="tv-welcome-mark" aria-hidden="true">
          <EchoAppIcon icon="echo-brand" variant="square" />
        </div>
        <div className="tv-echo-sheet-titles">
          <h2>有什么想做的？</h2>
          <p className="tv-muted">
            聊想法、检索知识，或交给 Echo 一个任务。
          </p>
        </div>
      </div>
      <div className="tv-echo-header-actions">
        {!history && (
          <button
            type="button"
            data-tv-focus
            data-testid="tv-privacy-shield"
            className="tv-privacy-shield-pill"
            data-active={privacyShield ? "true" : "false"}
            aria-pressed={privacyShield}
            title={privacyShieldLabel}
            onClick={onTogglePrivacyShield}
          >
            {privacyShield ? (
              <ShieldCheck aria-hidden="true" />
            ) : (
              <ShieldAlert aria-hidden="true" />
            )}
            <span>{privacyShieldLabel}</span>
          </button>
        )}
        <button
          type="button"
          data-tv-focus
          className="tv-echo-history-btn"
          onClick={onOpenHistory}
        >
          <History aria-hidden="true" />
          <span>对话记录</span>
        </button>
      </div>
    </header>
  );
}

export function TVAgentBanners({
  history,
  incomingHandoff,
  onAcceptHandoff,
  onDismissHandoff,
  bannerTask,
  approvalCount,
  activeCount,
  onSelectBannerTask,
  ready,
  readinessPending,
  readinessError,
  activeCatalogEngine,
  readyCatalogEngines,
  onSwitchFallbackEngine,
  onRecheckReadiness,
  onSettings,
  settingsButtonRef,
}: {
  history: boolean;
  incomingHandoff: CrossScreenHandoff | null;
  onAcceptHandoff: () => void;
  onDismissHandoff: () => void;
  bannerTask?: EchoTaskProjection;
  approvalCount: number;
  activeCount: number;
  onSelectBannerTask: (threadId: string | null) => void;
  ready: boolean;
  readinessPending: boolean;
  readinessError: boolean;
  activeCatalogEngine?: EngineCatalogEntry;
  readyCatalogEngines: EngineCatalogEntry[];
  onSwitchFallbackEngine: (engineId: ExecutionEngine) => void;
  onRecheckReadiness: () => void;
  onSettings: () => void;
  settingsButtonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <>
      {!history && incomingHandoff && (
        <section
          className="tv-handoff-banner"
          data-testid="tv-desktop-handoff-banner"
          aria-label="跨端接力提醒"
        >
          <div className="tv-handoff-copy">
            <strong>{`来自桌面的接力：${incomingHandoff.title}`}</strong>
            {incomingHandoff.summary && (
              <small>{incomingHandoff.summary}</small>
            )}
          </div>
          <div className="tv-handoff-actions">
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              onClick={onAcceptHandoff}
            >
              打开接力对话
            </button>
            <button type="button" data-tv-focus onClick={onDismissHandoff}>
              忽略
            </button>
          </div>
        </section>
      )}
      {bannerTask && (
        <button
          type="button"
          data-tv-focus
          className="tv-live-task-banner"
          data-tone={approvalCount > 0 ? "approval" : "active"}
          onClick={() => onSelectBannerTask(bannerTask.threadId)}
        >
          <span className="tv-live-task-dot" aria-hidden="true" />
          <span className="tv-live-task-copy">
            <strong>
              {approvalCount > 0
                ? "有任务等待审批"
                : `${activeCount} 个后台任务正在运行`}
            </strong>
            <small>{bannerTask.title}</small>
          </span>
          <span className="tv-live-task-cta" aria-hidden="true">
            查看对话
          </span>
        </button>
      )}
      {!ready && (
        <section role="status" className="tv-echo-readiness">
          <div className="tv-echo-readiness-copy">
            <AlertCircle
              aria-hidden="true"
              className="tv-echo-readiness-icon"
            />
            <p>
              {readinessPending && !activeCatalogEngine
                ? "正在检查助手…"
                : readinessError && !activeCatalogEngine
                  ? "暂时无法检查助手状态，请重试。"
                  : activeCatalogEngine && readyCatalogEngines.length > 0
                    ? `${activeCatalogEngine.display_name} 尚未配置模型，可切换可用引擎或前往设置接入。`
                    : "请先在娱乐模式的模型设置中接入可用模型。"}
            </p>
          </div>
          <div className="tv-actions">
            {readyCatalogEngines[0] ? (
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                onClick={() =>
                  onSwitchFallbackEngine(
                    readyCatalogEngines[0]!.id as ExecutionEngine,
                  )
                }
              >
                切回可用引擎
              </button>
            ) : null}
            <button type="button" data-tv-focus onClick={onRecheckReadiness}>
              重新检查
            </button>
            <button
              ref={settingsButtonRef}
              type="button"
              data-tv-focus
              onClick={onSettings}
            >
              打开模型设置
            </button>
          </div>
        </section>
      )}
    </>
  );
}

export function TVAgentXRayPreview({
  capturedFrame,
  onSelectIntent,
  onRemoveFrame,
}: {
  capturedFrame: TVCapturedFrame;
  onSelectIntent: (chip: string) => void;
  onRemoveFrame: () => void;
}) {
  return (
    <div
      className="tv-pod-frame-preview"
      data-testid="tv-xray-frame-preview"
    >
      {capturedFrame.previewUrl && (
        <img
          src={capturedFrame.previewUrl}
          alt={`${capturedFrame.mediaTitle} 画面截图`}
          className="tv-pod-frame-thumb"
        />
      )}
      <div className="tv-pod-frame-body">
        <div className="tv-pod-frame-meta">
          <strong>
            <ScanEye aria-hidden="true" />
            {capturedFrame.mediaTitle} ·{" "}
            {timeLabel(capturedFrame.positionSeconds)}
          </strong>
          {capturedFrame.subtitleCue && (
            <small>台词：「{capturedFrame.subtitleCue}」</small>
          )}
        </div>
        <div className="tv-xray-chips">
          {XRAY_INTENTS.map((chip) => (
            <button
              key={chip}
              type="button"
              data-tv-focus
              className="tv-xray-chip"
              onClick={() => onSelectIntent(chip)}
            >
              {chip}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        data-tv-focus
        className="tv-pod-frame-remove"
        aria-label="移除画面"
        onClick={onRemoveFrame}
      >
        <X aria-hidden="true" />
        <span>移除画面</span>
      </button>
    </div>
  );
}

export function TVAgentComposeBar({
  visibleCatalogEngines,
  isCatalogEngineReady,
  engine,
  codexReady,
  codebuddyReady,
  hiddenEngineCount,
  showAllEngines,
  unconfiguredCount,
  syncedRoles,
  selectedAgentId,
  activeModels,
  model,
  prompt,
  busy,
  ready,
  submitButtonRef,
  onSelectEngine,
  onToggleShowAllEngines,
  onSelectRole,
  onSelectModel,
  onSubmit,
}: {
  visibleCatalogEngines: EngineCatalogEntry[] | null;
  isCatalogEngineReady: (item: { id: string; available: boolean }) => boolean;
  engine: ExecutionEngine;
  codexReady: boolean;
  codebuddyReady: boolean;
  hiddenEngineCount: number;
  showAllEngines: boolean;
  unconfiguredCount: number;
  syncedRoles: RoleCatalogEntry[];
  selectedAgentId: string;
  activeModels: string[];
  model: string;
  prompt: string;
  busy: boolean;
  ready: boolean;
  submitButtonRef: RefObject<HTMLButtonElement | null>;
  onSelectEngine: (engine: ExecutionEngine, resetModel?: boolean) => void;
  onToggleShowAllEngines: () => void;
  onSelectRole: (roleId: string) => void;
  onSelectModel: (model: string) => void;
  onSubmit: () => void;
}) {
  return (
    <div className="tv-echo-compose-bar">
      <div className="tv-echo-engine-group">
        <div className="tv-engine-pills" aria-label="执行引擎">
          {visibleCatalogEngines ? (
            visibleCatalogEngines.map((item) => (
              <button
                key={item.id}
                type="button"
                data-tv-focus
                data-available={isCatalogEngineReady(item) ? "true" : "false"}
                aria-pressed={engine === item.id}
                onClick={() => onSelectEngine(item.id as ExecutionEngine, true)}
              >
                <span className="tv-engine-dot" aria-hidden="true" />
                <span>{item.display_name}</span>
              </button>
            ))
          ) : (
            <>
              <button
                type="button"
                data-tv-focus
                data-available={codexReady ? "true" : "false"}
                aria-pressed={engine === "codex"}
                onClick={() => onSelectEngine("codex", false)}
              >
                <span className="tv-engine-dot" aria-hidden="true" />
                <span>Codex</span>
              </button>
              <button
                type="button"
                data-tv-focus
                data-available={codebuddyReady ? "true" : "false"}
                aria-pressed={engine === "codebuddy"}
                onClick={() => onSelectEngine("codebuddy", false)}
              >
                <span className="tv-engine-dot" aria-hidden="true" />
                <span>CodeBuddy</span>
              </button>
            </>
          )}
        </div>
        {(hiddenEngineCount > 0 ||
          (showAllEngines && unconfiguredCount > 0)) && (
          <button
            type="button"
            data-tv-focus
            className="tv-engine-more-btn"
            aria-expanded={showAllEngines}
            onClick={onToggleShowAllEngines}
          >
            <SlidersHorizontal aria-hidden="true" />
            <span>
              {showAllEngines
                ? "收起未配置"
                : `更多引擎 (${hiddenEngineCount})`}
            </span>
          </button>
        )}
        {syncedRoles.length > 0 ? (
          <select
            data-tv-focus
            aria-label="执行角色"
            value={selectedAgentId}
            onChange={(e) => onSelectRole(e.target.value)}
          >
            <option value="">默认助手</option>
            {syncedRoles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.display_name || role.name}
              </option>
            ))}
          </select>
        ) : null}
        {activeModels.length > 0 ? (
          <select
            data-tv-focus
            aria-label={
              engine === "codebuddy" ? "CodeBuddy 模型" : "引擎模型"
            }
            value={model}
            onChange={(e) => onSelectModel(e.target.value)}
          >
            <option value="auto">
              {engine === "codebuddy" ? "官方默认模型" : "默认模型"}
            </option>
            {activeModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <button
        ref={submitButtonRef}
        type="button"
        data-tv-focus
        className="tv-primary tv-echo-send-btn"
        disabled={!prompt.trim() || busy || !ready}
        onClick={onSubmit}
      >
        <SendHorizontal aria-hidden="true" />
        <span>{busy ? "正在提交…" : "发送任务"}</span>
      </button>
    </div>
  );
}
