import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Film,
  HardDrive,
  Image,
  Laptop,
  Mic,
  MicOff,
  Smartphone,
  Sparkles,
  Wand2,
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
  pushCrossScreenHandoff,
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
import { TVAgentHistoryView } from "./agent-panel-history";
import {
  TVAgentBanners,
  TVAgentComposeBar,
  TVAgentWelcomeHeader,
  TVAgentXRayPreview,
} from "./agent-panel-sections";
import { timeLabel } from "./player";
import { useTVDialogFocus } from "./use-tv-focus";
import { TVTextField } from "./text-field";
import { TVThread } from "./thread";

const QUICK_INTENTS = [
  { text: "总结最近新增的家庭照片", icon: Image },
  { text: "检查存储空间与设备健康", icon: HardDrive },
  { text: "帮我找一部适合今晚看的影片", icon: Film },
  { text: "检索企业云盘最新汇报并提炼要点", icon: Sparkles },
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
  initialFrame = null,
  onClearFrame,
  onSettings = () => {},
  onOpenRemotePair,
  initialThread = null,
  onThreadChange = () => {},
  onExecuteTVAction,
  onHandoffToDesktop,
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
  onHandoffToDesktop?: (payload: { prompt: string; threadId?: string | null }) => void;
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
    ? hiddenPrivateCount > 0
      ? `隐私护盾 · 已隐藏 ${hiddenPrivateCount} 条桌面记录`
      : "隐私护盾 · 已保护"
    : "隐私护盾 · 已展开全部";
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
    const echoReady = readyCatalogEngines.find((item) => item.id === "echo");
    const fallback = echoReady ?? readyCatalogEngines[0];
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
          <TVAgentHistoryView
            visibleTasks={visibleTasks}
            hiddenPrivateCount={hiddenPrivateCount}
            privacyShield={privacyShield}
            privacyShieldLabel={privacyShieldLabel}
            projectionError={projection.error}
            projectionLoading={projection.loading}
            onRefresh={projection.refresh}
            onCloseHistory={() => setHistory(false)}
            onNewThread={() => {
              setThread(null);
              onThreadChange(null);
              setHistory(false);
            }}
            onTogglePrivacyShield={() => setPrivacyShield((v) => !v)}
            onRevealAllRecords={() => setPrivacyShield(false)}
            onSelectThread={(threadId) => {
              setThread(threadId);
              onThreadChange(threadId);
              setHistory(false);
            }}
          />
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
              <TVAgentWelcomeHeader
                history={history}
                privacyShield={privacyShield}
                privacyShieldLabel={privacyShieldLabel}
                onClose={onClose}
                onTogglePrivacyShield={() => setPrivacyShield((v) => !v)}
                onOpenHistory={() => setHistory(true)}
              />
              <TVAgentBanners
                history={history}
                incomingHandoff={incomingHandoff}
                onAcceptHandoff={() => {
                  if (!incomingHandoff) return;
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
                onDismissHandoff={() => {
                  if (incomingHandoff)
                    dismissCrossScreenHandoff(incomingHandoff.id, actor);
                }}
                bannerTask={bannerTask}
                approvalCount={approvalTasks.length}
                activeCount={activeTasks.length}
                onSelectBannerTask={(threadId) => {
                  setThread(threadId);
                  onThreadChange(threadId);
                }}
                ready={ready}
                readinessPending={readiness.isPending}
                readinessError={readiness.isError}
                activeCatalogEngine={activeCatalogEngine}
                readyCatalogEngines={readyCatalogEngines}
                onSwitchFallbackEngine={(nextEngine) => {
                  userPickedEngine.current = false;
                  setEngine(nextEngine);
                  setModel("auto");
                }}
                onRecheckReadiness={recheckReadiness}
                onSettings={onSettings}
                settingsButtonRef={settingsButtonRef}
              />
              {onHandoffToDesktop && (
                <div className="tv-agent-action-bar">
                  <button
                    type="button"
                    data-tv-focus
                    data-testid="tv-handoff-to-desktop"
                    className="tv-agent-action-chip"
                    onClick={() => {
                      const handoffPrompt =
                        prompt.trim() || "继续处理来自客厅 TV 的对话任务";
                      pushCrossScreenHandoff(
                        {
                          direction: "tv-to-desktop",
                          title: handoffPrompt.slice(0, 28) || "客厅 TV 接力任务",
                          prompt: handoffPrompt,
                          threadId: thread ?? null,
                        },
                        actor,
                      );
                      onHandoffToDesktop({
                        prompt: handoffPrompt,
                        threadId: thread,
                      });
                    }}
                  >
                    <Laptop aria-hidden="true" />
                    <span>接力到桌面工作台</span>
                  </button>
                </div>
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
                <TVAgentXRayPreview
                  capturedFrame={capturedFrame}
                  onSelectIntent={(chip) => {
                    focusSubmitNext.current = true;
                    setPrompt(chip);
                  }}
                  onRemoveFrame={() => {
                    setCapturedFrame(null);
                    onClearFrame?.();
                  }}
                />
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
              <TVAgentComposeBar
                visibleCatalogEngines={visibleCatalogEngines}
                isCatalogEngineReady={isCatalogEngineReady}
                engine={engine}
                codexReady={readiness.data?.execution_available === true}
                codebuddyReady={buddy.data?.available === true}
                hiddenEngineCount={hiddenEngineCount}
                showAllEngines={showAllEngines}
                unconfiguredCount={unconfiguredCatalogEngines.length}
                syncedRoles={syncedRoles}
                selectedAgentId={selectedAgentId}
                activeModels={activeModels}
                model={model}
                prompt={prompt}
                busy={busy}
                ready={ready}
                submitButtonRef={submitButton}
                onSelectEngine={(nextEngine, resetModel) => {
                  userPickedEngine.current = true;
                  setEngine(nextEngine);
                  if (resetModel) setModel("auto");
                }}
                onToggleShowAllEngines={() => setShowAllEngines((v) => !v)}
                onSelectRole={(nextRoleId) => {
                  setSelectedAgentId(nextRoleId);
                  const chosen = syncedRoles.find((r) => r.id === nextRoleId);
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
                onSelectModel={setModel}
                onSubmit={() => void submit()}
              />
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
