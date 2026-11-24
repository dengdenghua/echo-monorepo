import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { startEchoTask, useEchoTaskProjection } from "@/appliance/task-space";
import {
  cleanFactDisplayContent,
  dismissCrossScreenHandoff,
  isFamilySharedFact,
  registerTVVisibleThread,
  useCrossScreenHandoffs,
  useTVVisibleThreads,
  useVoiceDictation,
} from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import { getCoderModelProfile } from "@/core/coder/api";
import {
  parseEngineCatalog,
  parseRoleCatalog,
} from "@/core/engines/catalog";
import { loadMemory } from "@/core/memory/api";
import { memoryQueryKey } from "@/core/memory/hooks";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";
import { tvRequest } from "@/core/tv/api";
import { useAuth } from "@/providers/AuthProvider";
import { useTVDialogFocus } from "./use-tv-focus";
import { TVTextField } from "./text-field";
import { TVThread, tvStatus } from "./thread";

const QUICK_INTENTS = [
  "总结最近新增的家庭照片",
  "检查存储空间与设备健康",
  "帮我找一部适合今晚看的影片",
] as const;

const ACTIVE_TASK_STATUS_SET = new Set([
  "pending",
  "running",
  "verifying",
  "repairing",
]);

export function TVAgentPanel({
  onClose,
  initialPrompt = "",
  onSettings = () => {},
  initialThread = null,
  onThreadChange = () => {},
}: {
  onClose: () => void;
  initialPrompt?: string;
  onSettings?: () => void;
  initialThread?: string | null;
  onThreadChange?: (id: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    submitButton = useRef<HTMLButtonElement>(null),
    focusSubmitNext = useRef(false),
    submitting = useRef(false),
    alive = useRef(true);
  const [prompt, setPrompt] = useState(initialPrompt),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [thread, setThread] = useState<string | null>(initialThread),
    [history, setHistory] = useState(false),
    [privacyShield, setPrivacyShield] = useState(true);
  useEffect(() => {
    if (initialThread) setThread(initialThread);
  }, [initialThread]);
  const { user } = useAuth();
  const actor = user?.actor_id || user?.user_id || currentActorId();
  const tvVisibleThreads = useTVVisibleThreads(actor);
  const desktopToTvHandoffs = useCrossScreenHandoffs("desktop-to-tv", actor);
  const incomingHandoff = desktopToTvHandoffs[0] ?? null;
  const memoryQuery = useQuery({
    queryKey: memoryQueryKey(actor),
    queryFn: () => loadMemory(),
    retry: false,
  });
  const familyFacts = (memoryQuery.data?.facts ?? [])
    .filter(
      (fact) =>
        isFamilySharedFact(fact) &&
        cleanFactDisplayContent(fact.content).length > 0,
    )
    .slice(0, 3);
  const voice = useVoiceDictation({
    onTranscript: (finalText) => {
      focusSubmitNext.current = true;
      setPrompt((prev) => {
        const base = prev.trim();
        return base ? `${base} ${finalText}` : finalText;
      });
    },
  });
  const readiness = useQuery({
    queryKey: ["tv-agent-readiness", actor],
    queryFn: ({ signal }) => getCoderModelProfile(signal),
    staleTime: 0,
    retry: false,
  });
  const [engine, setEngine] = useState<ExecutionEngine>("codex");
  const [model, setModel] = useState("auto");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const engineCatalogQuery = useQuery({
    queryKey: ["tv-engines-catalog"],
    queryFn: async ({ signal }) =>
      parseEngineCatalog(
        await tvRequest<unknown>(
          "/api/engines/catalog",
          "GET",
          undefined,
          signal,
        ),
      ),
    retry: false,
  });
  const roleCatalogQuery = useQuery({
    queryKey: ["tv-roles-catalog"],
    queryFn: async ({ signal }) =>
      parseRoleCatalog(
        await tvRequest<unknown>(
          "/api/roles/catalog?include_visuals=false",
          "GET",
          undefined,
          signal,
        ),
      ),
    retry: false,
  });
  const catalogEngines =
    (engineCatalogQuery.data?.engines.length ?? 0) > 0
      ? engineCatalogQuery.data!.engines.filter(
          (item) => item.id !== "echo" || item.available,
        )
      : null;
  const activeCatalogEngine = catalogEngines?.find((item) => item.id === engine);
  const syncedRoles = roleCatalogQuery.data?.roles ?? [];
  const models = useQuery({
    queryKey: ["codebuddy-models"],
    queryFn: ({ signal }) =>
      tvRequest<{ models: string[] }>(
        "/api/config/codebuddy/models",
        "GET",
        undefined,
        signal,
      ),
    enabled: engine === "codebuddy",
    retry: false,
  });
  const buddy = useQuery({
    queryKey: ["codebuddy-status"],
    queryFn: ({ signal }) =>
      tvRequest<{ available: boolean }>(
        "/api/config/codebuddy/status",
        "GET",
        undefined,
        signal,
      ),
    retry: false,
  });
  const projection = useEchoTaskProjection(true);
  const activeModels =
    activeCatalogEngine && activeCatalogEngine.models.length > 0
      ? activeCatalogEngine.models
      : engine === "codebuddy"
        ? (models.data?.models ?? [])
        : [];
  const ready = activeCatalogEngine
    ? engine === "codex"
      ? activeCatalogEngine.available &&
        readiness.data?.execution_available !== false
      : activeCatalogEngine.available
    : engine === "codex"
      ? readiness.data?.execution_available === true
      : buddy.data?.available === true;
  const tasks = projection.projection?.tasks ?? [];
  const allThreadedTasks = tasks.filter((t) => Boolean(t.threadId));
  const tvVisibleTasks = allThreadedTasks.filter((t) =>
    Boolean(
      t.threadId &&
      (t.threadId === initialThread || tvVisibleThreads.has(t.threadId)),
    ),
  );
  const visibleTasks = privacyShield ? tvVisibleTasks : allThreadedTasks;
  const hiddenPrivateCount = Math.max(
    0,
    allThreadedTasks.length - tvVisibleTasks.length,
  );
  const privacyShieldLabel = privacyShield
    ? `隐私护盾 · 已保护${hiddenPrivateCount > 0 ? `（已隐藏 ${hiddenPrivateCount} 条桌面私密记录）` : ""}`
    : "隐私护盾 · 已临时展开全部记录";
  const approvalTasks = visibleTasks.filter(
    (t) =>
      t.status === "waiting_approval" || t.displayStatus === "waiting_approval",
  );
  const activeTasks = visibleTasks.filter(
    (t) =>
      ACTIVE_TASK_STATUS_SET.has(t.status) && !t.leaseHealth?.recoveryNeeded,
  );
  const bannerTask = approvalTasks[0] ?? activeTasks[0];
  useTVDialogFocus(root);
  useLayoutEffect(() => {
    if (!focusSubmitNext.current) return;
    focusSubmitNext.current = false;
    if (submitButton.current && !submitButton.current.disabled) {
      submitButton.current.focus();
    }
  }, [prompt, ready, busy]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const submit = async () => {
    if (!prompt.trim() || submitting.current || !ready) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const selectedModelArg =
        model !== "auto"
          ? engine === "codebuddy"
            ? `codebuddy/${model}`
            : engine === "gemini"
              ? `gemini/${model}`
              : model
          : undefined;
      const result = await startEchoTask(
        prompt.trim(),
        selectedAgentId || undefined,
        false,
        engine,
        selectedModelArg,
      );
      registerTVVisibleThread(result.thread_id, actor);
      if (alive.current) {
        setThread(result.thread_id);
        onThreadChange(result.thread_id);
        setPrompt("");
        projection.refresh();
      }
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "暂时无法连接 Echo");
    } finally {
      submitting.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <div className="tv-dialog-backdrop">
      <section
        className="tv-conversation"
        ref={root}
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label="Echo 对话"
      >
        {history && (
          <div>
            <header className="tv-panel-header">
              <button
                data-tv-focus
                data-tv-back
                onClick={() => setHistory(false)}
              >
                返回对话
              </button>
              <h2>对话与任务</h2>
              <button
                data-tv-focus
                onClick={() => {
                  setThread(null);
                  onThreadChange(null);
                  setHistory(false);
                }}
              >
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
                onClick={() => setPrivacyShield((v) => !v)}
              >
                {privacyShieldLabel}
              </button>
            </div>
            {projection.error && (
              <p role="alert">
                {projection.error}
                <button data-tv-focus onClick={projection.refresh}>
                  重试
                </button>
              </p>
            )}
            <div className="tv-history-list">
              {visibleTasks.map((t) => (
                <button
                  data-tv-focus
                  key={t.id}
                  onClick={() => {
                    setThread(t.threadId);
                    onThreadChange(t.threadId);
                    setHistory(false);
                  }}
                >
                  <strong>{t.title}</strong>
                  <small>{tvStatus(t.displayStatus || t.status)}</small>
                </button>
              ))}
              {!projection.loading &&
                visibleTasks.length === 0 &&
                hiddenPrivateCount > 0 && (
                  <div className="tv-privacy-empty">
                    <p>
                      {`已为你隐藏 ${hiddenPrivateCount} 条个人桌面记录，避免在客厅大屏泄露隐私`}
                    </p>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => setPrivacyShield(false)}
                    >
                      临时查看全部记录
                    </button>
                  </div>
                )}
              {!projection.loading &&
                visibleTasks.length === 0 &&
                hiddenPrivateCount === 0 && <p>还没有对话记录</p>}
            </div>
          </div>
        )}
        <div
          hidden={history}
          className={thread ? "tv-thread-view" : "tv-welcome-view"}
        >
          {thread ? (
            <TVThread
              key={thread}
              threadId={thread}
              actor={actor}
              engine={engine}
              model={
                model !== "auto"
                  ? engine === "codebuddy"
                    ? `codebuddy/${model}`
                    : engine === "gemini"
                      ? `gemini/${model}`
                      : model
                  : undefined
              }
              task={projection.projection?.tasks.find(
                (t) => t.threadId === thread,
              )}
              decideApproval={projection.decideApproval}
              onBack={onClose}
              onHistory={() => setHistory(true)}
            />
          ) : (
            <>
              <header className="tv-panel-header">
                <button data-tv-focus data-tv-back onClick={onClose}>
                  返回娱乐模式
                </button>
                <div className="tv-echo-sheet-brand">
                  <div className="tv-welcome-mark" aria-hidden="true">
                    <img src="/images/echo.svg" alt="" />
                  </div>
                  <div className="tv-echo-sheet-titles">
                    <h2>有什么想做的？</h2>
                    <p className="tv-muted">
                      聊想法、检索知识，或交给 Echo 一个任务。
                    </p>
                  </div>
                </div>
                <button data-tv-focus onClick={() => setHistory(true)}>
                  对话记录
                </button>
              </header>
              {!history && (
                <div className="tv-ambient-toolbar">
                  <button
                    type="button"
                    data-tv-focus
                    data-testid="tv-privacy-shield"
                    className="tv-privacy-shield-pill"
                    data-active={privacyShield ? "true" : "false"}
                    aria-pressed={privacyShield}
                    onClick={() => setPrivacyShield((v) => !v)}
                  >
                    {privacyShieldLabel}
                  </button>
                </div>
              )}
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
                      onClick={() => {
                        const targetThread =
                          incomingHandoff.threadId?.trim() || null;
                        const nextPrompt =
                          incomingHandoff.prompt?.trim() ||
                          incomingHandoff.summary?.trim() ||
                          incomingHandoff.title;
                        dismissCrossScreenHandoff(incomingHandoff.id, actor);
                        if (targetThread) {
                          registerTVVisibleThread(targetThread, actor);
                          setThread(targetThread);
                          onThreadChange(targetThread);
                        } else if (nextPrompt) {
                          focusSubmitNext.current = true;
                          setPrompt(nextPrompt);
                        }
                      }}
                    >
                      打开接力对话
                    </button>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() =>
                        dismissCrossScreenHandoff(incomingHandoff.id, actor)
                      }
                    >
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
                  data-tone={approvalTasks.length > 0 ? "approval" : "active"}
                  onClick={() => {
                    setThread(bannerTask.threadId);
                    onThreadChange(bannerTask.threadId);
                  }}
                >
                  <span className="tv-live-task-dot" aria-hidden="true" />
                  <span className="tv-live-task-copy">
                    <strong>
                      {approvalTasks.length > 0
                        ? "有任务等待审批"
                        : `${activeTasks.length} 个后台任务正在运行`}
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
                  <p>
                    {readiness.isPending
                      ? "正在检查助手…"
                      : readiness.isError
                        ? "暂时无法检查助手状态，请重试。"
                        : "请先在娱乐模式的模型设置中接入可用模型。"}
                  </p>
                  <div className="tv-actions">
                    <button
                      data-tv-focus
                      onClick={() => void readiness.refetch()}
                    >
                      重新检查
                    </button>
                    <button data-tv-focus onClick={onSettings}>
                      打开模型设置
                    </button>
                  </div>
                </section>
              )}
              <div
                className="tv-quick-intents"
                role="group"
                aria-label="快捷指令"
              >
                {QUICK_INTENTS.map((intent) => (
                  <button
                    key={intent}
                    type="button"
                    data-tv-focus
                    className="tv-quick-intent-pill"
                    aria-pressed={prompt === intent}
                    onClick={() => {
                      focusSubmitNext.current = true;
                      setPrompt(intent);
                    }}
                  >
                    {intent}
                  </button>
                ))}
              </div>
              {!history && familyFacts.length > 0 && (
                <div
                  className="tv-family-memories"
                  data-testid="tv-family-memories"
                  role="group"
                  aria-label="家庭共享记忆"
                >
                  {familyFacts.map((fact) => {
                    const cleanText = cleanFactDisplayContent(fact.content);
                    return (
                      <button
                        key={fact.id}
                        type="button"
                        data-tv-focus
                        className="tv-family-memory-pill"
                        onClick={() => {
                          focusSubmitNext.current = true;
                          setPrompt((prev) =>
                            prev.trim()
                              ? `${prev.trim()}（家庭偏好：${cleanText}）`
                              : `参考家庭偏好「${cleanText}」：`,
                          );
                        }}
                      >
                        {`家庭偏好：${cleanText}`}
                      </button>
                    );
                  })}
                </div>
              )}
              <TVTextField
                label="给 Agent 的任务"
                multiline
                initialFocus
                value={prompt}
                onChange={setPrompt}
                placeholder="说说你的想法…"
              />
              <div className="tv-echo-compose-bar">
                <div className="tv-echo-engine-group">
                  <div className="tv-engine-pills" aria-label="执行引擎">
                    {catalogEngines ? (
                      catalogEngines.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-tv-focus
                          aria-pressed={engine === item.id}
                          onClick={() => {
                            setEngine(item.id as ExecutionEngine);
                            setModel("auto");
                          }}
                        >
                          {item.display_name}
                        </button>
                      ))
                    ) : (
                      <>
                        <button
                          data-tv-focus
                          aria-pressed={engine === "codex"}
                          onClick={() => setEngine("codex")}
                        >
                          Codex
                        </button>
                        <button
                          data-tv-focus
                          aria-pressed={engine === "codebuddy"}
                          onClick={() => setEngine("codebuddy")}
                        >
                          CodeBuddy
                        </button>
                      </>
                    )}
                  </div>
                  {syncedRoles.length > 0 ? (
                    <select
                      data-tv-focus
                      aria-label="执行角色"
                      value={selectedAgentId}
                      onChange={(e) => {
                        const nextRoleId = e.target.value;
                        setSelectedAgentId(nextRoleId);
                        const chosen = syncedRoles.find((r) => r.id === nextRoleId);
                        if (
                          chosen &&
                          chosen.default_engine &&
                          chosen.default_engine !== "auto" &&
                          catalogEngines?.some((item) => item.id === chosen.default_engine)
                        ) {
                          setEngine(chosen.default_engine as ExecutionEngine);
                          setModel("auto");
                        }
                      }}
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
                      onChange={(e) => setModel(e.target.value)}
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
                  <button
                    type="button"
                    data-tv-focus
                    data-testid="tv-voice-button"
                    className="tv-voice-pill"
                    aria-pressed={voice.listening}
                    onClick={() => {
                      voice.toggle();
                    }}
                  >
                    {voice.listening ? "停止聆听" : "语音输入"}
                  </button>
                </div>
                <button
                  ref={submitButton}
                  data-tv-focus
                  className="tv-primary"
                  disabled={!prompt.trim() || busy || !ready}
                  onClick={() => void submit()}
                >
                  {busy ? "正在提交…" : "发送任务"}
                </button>
              </div>
              {(voice.interimTranscript || voice.error) && (
                <p
                  role="status"
                  aria-live="polite"
                  className="tv-voice-status"
                  data-tone={voice.error ? "error" : "listening"}
                >
                  {voice.interimTranscript
                    ? `正在聆听：${voice.interimTranscript}`
                    : voice.error}
                </p>
              )}
              {error && (
                <p role="alert" className="tv-error">
                  {error}
                </p>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
