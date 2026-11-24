import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Film,
  HardDrive,
  History,
  Image,
  Mic,
  MicOff,
  ScanEye,
  SendHorizontal,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  startEchoTask,
  useEchoTaskProjection,
  type EchoTaskAttachment,
} from "@/appliance/task-space";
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
import type { CinemaItem } from "@/core/tv/cinema";
import {
  formatTVActionLabel,
  parseTVVoiceCommand,
  type TVAction,
  type TVCapturedFrame,
} from "@/core/tv/tv-os";
import { useAuth } from "@/providers/AuthProvider";
import { timeLabel } from "./player";
import { useTVDialogFocus } from "./use-tv-focus";
import { TVTextField } from "./text-field";
import { TVThread, tvStatus } from "./thread";

const QUICK_INTENTS = [
  { text: "总结最近新增的家庭照片", icon: Image },
  { text: "检查存储空间与设备健康", icon: HardDrive },
  { text: "帮我找一部适合今晚看的影片", icon: Film },
] as const;

const ACTIVE_TASK_STATUS_SET = new Set([
  "pending",
  "running",
  "verifying",
  "repairing",
]);

const XRAY_INTENTS = [
  "识别当前画面人物与场景细节",
  "结合台词解释这段剧情与伏笔",
  "推荐同风格的高分影片",
] as const;

export function TVAgentPanel({
  onClose,
  initialPrompt = "",
  initialFrame = null,
  onClearFrame,
  onSettings = () => {},
  onOpenRemotePair,
  initialThread = null,
  onThreadChange = () => {},
  onExecuteTVAction,
  voiceTtsEnabled = true,
  catalogItems = [],
  isPlaying = false,
}: {
  onClose: () => void;
  initialPrompt?: string;
  initialFrame?: TVCapturedFrame | null;
  onClearFrame?: () => void;
  onSettings?: () => void;
  onOpenRemotePair?: () => void;
  initialThread?: string | null;
  onThreadChange?: (id: string | null) => void;
  onExecuteTVAction?: (action: TVAction) => Promise<string | null>;
  voiceTtsEnabled?: boolean;
  catalogItems?: CinemaItem[];
  isPlaying?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null),
    submitButton = useRef<HTMLButtonElement>(null),
    settingsButtonRef = useRef<HTMLButtonElement>(null),
    focusSubmitNext = useRef(false),
    userPickedEngine = useRef(false),
    submitting = useRef(false),
    alive = useRef(true);
  const [prompt, setPrompt] = useState(initialPrompt),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [actionFeedback, setActionFeedback] = useState(""),
    [capturedFrame, setCapturedFrame] = useState<TVCapturedFrame | null>(
      initialFrame ?? null,
    );
  const [thread, setThread] = useState<string | null>(initialThread),
    [history, setHistory] = useState(false),
    [privacyShield, setPrivacyShield] = useState(true),
    [showAllEngines, setShowAllEngines] = useState(false);
  useEffect(() => {
    if (initialThread) setThread(initialThread);
  }, [initialThread]);
  useEffect(() => {
    setCapturedFrame(initialFrame ?? null);
  }, [initialFrame]);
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
  const isCatalogEngineReady = (item: { id: string; available: boolean }) =>
    item.id === "codex"
      ? item.available && readiness.data?.execution_available !== false
      : item.available;
  const readyCatalogEngines = catalogEngines
    ? catalogEngines.filter(isCatalogEngineReady)
    : [];
  const unconfiguredCatalogEngines = catalogEngines
    ? catalogEngines.filter((item) => !isCatalogEngineReady(item))
    : [];
  const visibleCatalogEngines = catalogEngines
    ? showAllEngines
      ? catalogEngines
      : [
          ...readyCatalogEngines,
          ...(activeCatalogEngine && !isCatalogEngineReady(activeCatalogEngine)
            ? [activeCatalogEngine]
            : []),
        ]
    : null;
  const hiddenEngineCount = catalogEngines
    ? Math.max(0, catalogEngines.length - (visibleCatalogEngines?.length ?? 0))
    : 0;
  const ready = activeCatalogEngine
    ? isCatalogEngineReady(activeCatalogEngine)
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
  useEffect(() => {
    if (!catalogEngines || catalogEngines.length === 0) return;
    if (userPickedEngine.current) return;
    const current = catalogEngines.find((item) => item.id === engine);
    if (current?.id === "codex" && current.available && readiness.isPending) {
      return;
    }
    if (current && isCatalogEngineReady(current)) return;
    const fallback = readyCatalogEngines[0];
    if (fallback && fallback.id !== engine) {
      setEngine(fallback.id as ExecutionEngine);
      setModel("auto");
    }
  }, [
    catalogEngines,
    engine,
    readiness.isPending,
    readiness.data?.execution_available,
  ]);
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
  const recheckReadiness = () => {
    void Promise.all([
      readiness.refetch(),
      engineCatalogQuery.refetch(),
      buddy.refetch(),
      engine === "codebuddy" ? models.refetch() : Promise.resolve(),
    ]);
  };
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
      const effectivePrompt = capturedFrame
        ? [
            "[客厅画面 X-Ray 上下文]",
            `影片：${capturedFrame.mediaTitle}`,
            `播放位置：${timeLabel(capturedFrame.positionSeconds)}`,
            ...(capturedFrame.subtitleCue
              ? [`当前台词：${capturedFrame.subtitleCue}`]
              : []),
            ...(capturedFrame.path
              ? [`画面截图文件（可读图分析）：${capturedFrame.path}`]
              : []),
            "",
            `用户提问：${prompt.trim()}`,
          ].join("\n")
        : prompt.trim();
      const frameAttachments: EchoTaskAttachment[] | undefined = capturedFrame
        ? [
            {
              filename: `tv-xray-${capturedFrame.id || "frame"}.jpg`,
              mime_type: "image/jpeg",
              mediaType: "image/jpeg",
              ...(capturedFrame.previewUrl.startsWith("data:image/")
                ? { data_url: capturedFrame.previewUrl }
                : {}),
              ...(capturedFrame.path ? { path: capturedFrame.path } : {}),
            },
          ]
        : undefined;
      const result = frameAttachments
        ? await startEchoTask(
            effectivePrompt,
            selectedAgentId || undefined,
            false,
            engine,
            selectedModelArg,
            frameAttachments,
          )
        : await startEchoTask(
            effectivePrompt,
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
        if (capturedFrame) {
          setCapturedFrame(null);
          onClearFrame?.();
        }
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
  const handlePromptSubmit = () => {
    if (ready) {
      void submit();
      return;
    }
    settingsButtonRef.current?.focus();
  };
  const hasContextualPrefill =
    (initialPrompt.trim().length > 0 && prompt.trim().length > 0) ||
    Boolean(capturedFrame);
  const matchedTVAction =
    !capturedFrame && onExecuteTVAction
      ? parseTVVoiceCommand(prompt, { isPlaying, catalogItems })
      : null;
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
              onExecuteTVAction={onExecuteTVAction}
              voiceTtsEnabled={voiceTtsEnabled}
            />
          ) : (
            <>
              <header className="tv-panel-header">
                <button
                  type="button"
                  data-tv-focus
                  data-tv-back
                  onClick={onClose}
                >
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
                      onClick={() => setPrivacyShield((v) => !v)}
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
                    onClick={() => setHistory(true)}
                  >
                    <History aria-hidden="true" />
                    <span>对话记录</span>
                  </button>
                </div>
              </header>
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
                  <div className="tv-echo-readiness-copy">
                    <AlertCircle
                      aria-hidden="true"
                      className="tv-echo-readiness-icon"
                    />
                    <p>
                      {readiness.isPending && !activeCatalogEngine
                        ? "正在检查助手…"
                        : readiness.isError && !activeCatalogEngine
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
                        onClick={() => {
                          const next = readyCatalogEngines[0];
                          if (!next) return;
                          userPickedEngine.current = false;
                          setEngine(next.id as ExecutionEngine);
                          setModel("auto");
                        }}
                      >
                        切回可用引擎
                      </button>
                    ) : null}
                    <button
                      type="button"
                      data-tv-focus
                      onClick={recheckReadiness}
                    >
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
              {!hasContextualPrefill ? (
                <div
                  className="tv-quick-intents"
                  role="group"
                  aria-label="快捷指令"
                >
                  {QUICK_INTENTS.map(({ text, icon: Icon }) => (
                    <button
                      key={text}
                      type="button"
                      data-tv-focus
                      className="tv-quick-intent-pill"
                      aria-pressed={prompt === text}
                      onClick={() => {
                        focusSubmitNext.current = true;
                        setPrompt(text);
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span>{text}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="tv-echo-context-tag">
                  <Sparkles aria-hidden="true" />
                  <span>
                    {capturedFrame
                      ? "已截取当前播放画面，可以直接问人物、台词或剧情解析"
                      : "已带入当前场景提问，按 Enter 可直接发送或继续补充"}
                  </span>
                </p>
              )}
              {capturedFrame && (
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
                          onClick={() => {
                            focusSubmitNext.current = true;
                            setPrompt(chip);
                          }}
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
                    onClick={() => {
                      setCapturedFrame(null);
                      onClearFrame?.();
                    }}
                  >
                    <X aria-hidden="true" />
                    <span>移除画面</span>
                  </button>
                </div>
              )}
              {matchedTVAction && onExecuteTVAction && (
                <div className="tv-agent-action-bar">
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-agent-action-chip"
                    onClick={() => {
                      void onExecuteTVAction(matchedTVAction).then((msg) => {
                        setActionFeedback(
                          msg || `已执行：${formatTVActionLabel(matchedTVAction)}`,
                        );
                      });
                    }}
                  >
                    <Wand2 aria-hidden="true" />
                    <span>{`在电视立即执行：${formatTVActionLabel(matchedTVAction)}`}</span>
                  </button>
                  {actionFeedback && (
                    <small className="tv-agent-action-status" role="status">
                      {actionFeedback}
                    </small>
                  )}
                </div>
              )}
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
                hideLabel
                pod
                clearable
                multiline
                initialFocus
                value={prompt}
                onChange={setPrompt}
                onSubmit={handlePromptSubmit}
                placeholder="说说你的想法，或直接语音提问…"
                podHint={
                  ready
                    ? "Enter 发送 · Shift+Enter 换行"
                    : "接入模型后按 Enter 即可发送"
                }
                podActions={
                  <>
                    <button
                      type="button"
                      data-tv-focus
                      data-testid="tv-voice-button"
                      className="tv-voice-pill tv-pod-tool-btn"
                      aria-pressed={voice.listening}
                      onClick={() => {
                        voice.toggle();
                      }}
                    >
                      {voice.listening ? (
                        <MicOff aria-hidden="true" />
                      ) : (
                        <Mic aria-hidden="true" />
                      )}
                      <span>{voice.listening ? "停止聆听" : "语音输入"}</span>
                    </button>
                    {onOpenRemotePair && (
                      <button
                        type="button"
                        data-tv-focus
                        data-testid="tv-spotlight-remote-input"
                        className="tv-pod-tool-btn"
                        onClick={onOpenRemotePair}
                      >
                        <Smartphone aria-hidden="true" />
                        <span>手机输入</span>
                      </button>
                    )}
                  </>
                }
              />
              <div className="tv-echo-compose-bar">
                <div className="tv-echo-engine-group">
                  <div className="tv-engine-pills" aria-label="执行引擎">
                    {visibleCatalogEngines ? (
                      visibleCatalogEngines.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-tv-focus
                          data-available={
                            isCatalogEngineReady(item) ? "true" : "false"
                          }
                          aria-pressed={engine === item.id}
                          onClick={() => {
                            userPickedEngine.current = true;
                            setEngine(item.id as ExecutionEngine);
                            setModel("auto");
                          }}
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
                          data-available={
                            readiness.data?.execution_available === true
                              ? "true"
                              : "false"
                          }
                          aria-pressed={engine === "codex"}
                          onClick={() => {
                            userPickedEngine.current = true;
                            setEngine("codex");
                          }}
                        >
                          <span className="tv-engine-dot" aria-hidden="true" />
                          <span>Codex</span>
                        </button>
                        <button
                          type="button"
                          data-tv-focus
                          data-available={
                            buddy.data?.available === true ? "true" : "false"
                          }
                          aria-pressed={engine === "codebuddy"}
                          onClick={() => {
                            userPickedEngine.current = true;
                            setEngine("codebuddy");
                          }}
                        >
                          <span className="tv-engine-dot" aria-hidden="true" />
                          <span>CodeBuddy</span>
                        </button>
                      </>
                    )}
                  </div>
                  {(hiddenEngineCount > 0 ||
                    (showAllEngines && unconfiguredCatalogEngines.length > 0)) && (
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-engine-more-btn"
                      aria-expanded={showAllEngines}
                      onClick={() => setShowAllEngines((v) => !v)}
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
                      onChange={(e) => {
                        const nextRoleId = e.target.value;
                        setSelectedAgentId(nextRoleId);
                        const chosen = syncedRoles.find(
                          (r) => r.id === nextRoleId,
                        );
                        if (
                          chosen &&
                          chosen.default_engine &&
                          chosen.default_engine !== "auto" &&
                          catalogEngines?.some(
                            (item) => item.id === chosen.default_engine,
                          )
                        ) {
                          userPickedEngine.current = true;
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
                </div>
                <button
                  ref={submitButton}
                  type="button"
                  data-tv-focus
                  className="tv-primary tv-echo-send-btn"
                  disabled={!prompt.trim() || busy || !ready}
                  onClick={() => void submit()}
                >
                  <SendHorizontal aria-hidden="true" />
                  <span>{busy ? "正在提交…" : "发送任务"}</span>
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
