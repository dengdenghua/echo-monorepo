import type { EchoTaskProjection } from "@/appliance/task-space";
import { tvStatus } from "./thread";

export type TVAgentHistoryViewProps = {
  visibleTasks: EchoTaskProjection[];
  hiddenPrivateCount: number;
  privacyShield: boolean;
  privacyShieldLabel: string;
  projectionError?: string | null;
  projectionLoading?: boolean;
  onRefresh: () => void;
  onCloseHistory: () => void;
  onNewThread: () => void;
  onTogglePrivacyShield: () => void;
  onRevealAllRecords: () => void;
  onSelectThread: (threadId: string | null) => void;
};

export function TVAgentHistoryView({
  visibleTasks,
  hiddenPrivateCount,
  privacyShield,
  privacyShieldLabel,
  projectionError,
  projectionLoading,
  onRefresh,
  onCloseHistory,
  onNewThread,
  onTogglePrivacyShield,
  onRevealAllRecords,
  onSelectThread,
}: TVAgentHistoryViewProps) {
  return (
    <div>
      <header className="tv-panel-header">
        <button data-tv-focus data-tv-back onClick={onCloseHistory}>
          返回对话
        </button>
        <h2>对话与任务</h2>
        <button data-tv-focus onClick={onNewThread}>
          新对话
        </button>
      </header>
      <div className="tv-ambient-toolbar">
        <button
          type="button"
          data-tv-focus
          data-testid="tv-privacy-shield"
          className="tv-privacy-shield-pill"
          data-active={privacyShield ? "true" : "false"}
          aria-pressed={privacyShield}
          onClick={onTogglePrivacyShield}
        >
          {privacyShieldLabel}
        </button>
      </div>
      {projectionError && (
        <p role="alert">
          {projectionError}
          <button data-tv-focus onClick={onRefresh}>
            重试
          </button>
        </p>
      )}
      <div className="tv-history-list">
        {visibleTasks.map((t) => (
          <button
            data-tv-focus
            key={t.id}
            onClick={() => onSelectThread(t.threadId)}
          >
            <strong>{t.title}</strong>
            <small>{tvStatus(t.displayStatus || t.status)}</small>
          </button>
        ))}
        {!projectionLoading &&
          visibleTasks.length === 0 &&
          hiddenPrivateCount > 0 && (
            <div className="tv-privacy-empty">
              <p>
                {`已为你隐藏 ${hiddenPrivateCount} 条个人桌面记录，避免在客厅大屏泄露隐私`}
              </p>
              <button type="button" data-tv-focus onClick={onRevealAllRecords}>
                临时查看全部记录
              </button>
            </div>
          )}
        {!projectionLoading &&
          visibleTasks.length === 0 &&
          hiddenPrivateCount === 0 && <p>还没有对话记录</p>}
      </div>
    </div>
  );
}
