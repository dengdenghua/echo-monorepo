import { useEffect, useRef, useState } from "react";
import { Monitor, MoreHorizontal, X } from "lucide-react";
import { authHeaders } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";
import { isRemoteBack } from "@/core/tv/navigation";
import { startEchoTask, useEchoTaskProjection } from "@/appliance/task-space";
import { TVTextField } from "./text-field";
import { tvStatus } from "./thread";
import "./computer.css";

export type ComputerState = {
  running: boolean;
  controller: "human" | "agent" | "paused";
  generation: string;
  threads: string[];
  activity: { id: string; kind: string; label: string; threadId: string }[];
};
export class ComputerRequestError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ComputerRequestError";
    this.status = status;
  }
}

function desktopPreviewURL(): string {
  try {
    return `${window.location.origin}${window.location.pathname}#/desktop?tv_preview=1`;
  } catch {
    return "/#/desktop?tv_preview=1";
  }
}

export async function computerRequest<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(
    `${getBackendBaseURL()}/api/work-computer/${path}`,
    {
      method: body === undefined ? "GET" : "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  );
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new ComputerRequestError(
      typeof result?.detail === "string" ? result.detail : "工作窗口暂时不可用",
      response.status,
    );
  }
  return response.json() as Promise<T>;
}

export function TVComputer({
  onClose,
  onThread,
  onOpenDesktop,
  onMinimizedChange,
  covered = false,
}: {
  onClose: () => void;
  onThread: (id: string) => void;
  onOpenDesktop?: () => void;
  onMinimizedChange?: (minimized: boolean) => void;
  covered?: boolean;
}) {
  const [state, setState] = useState<ComputerState | null>(null);
  const [frame, setFrame] = useState("");
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const updateMinimized = (next: boolean) => {
    setMinimized(next);
    onMinimizedChange?.(next);
  };
  const [tasksOpen, setTasksOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [unifiedDesktop, setUnifiedDesktop] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [previewScale, setPreviewScale] = useState(0.55);
  const autoStarted = useRef(false);
  const screenRef = useRef<HTMLDivElement>(null);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState("");
  const [text, setText] = useState("");
  const [url, setURL] = useState("");
  const [cursor, setCursor] = useState({ x: 640, y: 360 });
  const [steering, setSteering] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const locked = useRef(false),
    alive = useRef(true);
  const projection = useEchoTaskProjection(true);
  const openWorkMode = () => {
    if (!onOpenDesktop) return;
    onClose();
    onOpenDesktop();
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const notifyHostClosed = () => {
      if (typeof window === "undefined") return;
      window.dispatchEvent(
        new CustomEvent("echo:companion-portal-host-closed", {
          detail: { targetId: "tv-work-preview" },
        }),
      );
    };
    if (minimized || covered || !unifiedDesktop) {
      notifyHostClosed();
    }
    return () => {
      notifyHostClosed();
    };
  }, [minimized, covered, unifiedDesktop]);
  useEffect(() => {
    if (!unifiedDesktop || minimized) return;
    const el = screenRef.current;
    if (!el) return;
    const syncScale = (width: number, height: number) => {
      if (width > 0 && height > 0) {
        const coverScale = Math.max((width + 3) / 1280, (height + 3) / 720);
        setPreviewScale(Math.max(0.2, Math.min(1.5, coverScale)));
      }
    };
    const rect = el.getBoundingClientRect();
    syncScale(rect.width, rect.height);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncScale(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [unifiedDesktop, minimized]);
  useEffect(() => {
    if (unifiedDesktop) return;
    let active = true,
      stopPolling = false,
      timer: ReturnType<typeof setTimeout>,
      imageURL = "";
    const controller = new AbortController();
    const update = async () => {
      try {
        let value = await computerRequest<ComputerState>("status");
        if (!active) return;
        if (!value.running && !autoStarted.current && !minimized && !covered) {
          autoStarted.current = true;
          setOpening(true);
          try {
            value = await computerRequest<ComputerState>("start", {});
          } finally {
            if (active) setOpening(false);
          }
        }
        if (!active) return;
        setState(value);
        if (value.controller !== "human") setSteering(false);
        if (value.running && !minimized && !covered) {
          const response = await fetch(
            `${getBackendBaseURL()}/api/work-computer/frame`,
            { headers: authHeaders(), signal: controller.signal },
          );
          if (!response.ok) throw new Error("画面暂时中断，正在重新连接…");
          const blob = await response.blob();
          if (!active) return;
          const next = URL.createObjectURL(blob);
          if (imageURL) URL.revokeObjectURL(imageURL);
          imageURL = next;
          setFrame(next);
          setConnectionError("");
        }
      } catch (e) {
        if (
          e instanceof ComputerRequestError &&
          (e.status === 404 || e.status === 501 || e.status === 503) &&
          onOpenDesktop
        ) {
          stopPolling = true;
          if (active) {
            setUnifiedDesktop(true);
            setConnectionError("");
            setError("");
          }
          return;
        }
        if (active)
          setConnectionError(
            e instanceof Error ? e.message : "正在重新连接工作窗口…",
          );
      } finally {
        if (active && !stopPolling)
          timer = setTimeout(update, minimized || covered ? 2500 : 900);
      }
    };
    void update();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
      if (imageURL) URL.revokeObjectURL(imageURL);
    };
  }, [minimized, covered, unifiedDesktop, onOpenDesktop]);
  useEffect(() => {
    if (!minimized && !covered) closeButton.current?.focus();
  }, [minimized, covered]);
  useEffect(() => {
    if (keyboardOpen)
      panel.current
        ?.querySelector<HTMLInputElement>('[aria-label="输入到电脑"]')
        ?.focus();
  }, [keyboardOpen]);
  const run = async (fn: () => Promise<unknown>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      if (alive.current && !unifiedDesktop)
        setState(await computerRequest<ComputerState>("status"));
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const input = (command: Record<string, unknown>) =>
    run(async () => {
      const result = await computerRequest<{ focusedEditable?: boolean }>(
        "input",
        {
          ...command,
          generation: state?.generation,
        },
      );
      if (
        alive.current &&
        result.focusedEditable &&
        (command.action === "click" ||
          (command.action === "key" && command.key === "Tab"))
      ) {
        setSteering(false);
        setKeyboardOpen(true);
        setTasksOpen(false);
      }
    });
  const human = !unifiedDesktop && state?.running && state.controller === "human";
  const allProjectionTasks = projection.projection?.tasks ?? [];
  const tasks = (
    unifiedDesktop
      ? allProjectionTasks.filter((t) => Boolean(t.threadId))
      : allProjectionTasks.filter(
          (t) => t.threadId && state?.threads.includes(t.threadId),
        )
  ).slice(0, 4);
  const activeTaskCount = allProjectionTasks.filter((t) =>
    ["running", "in_progress", "waiting_clarification", "queued"].includes(
      t.status,
    ),
  ).length;
  const label = unifiedDesktop
    ? activeTaskCount > 0
      ? `工作模式 · ${activeTaskCount} 项任务运行中`
      : "工作模式预览 · 已就绪"
    : !state && !connectionError && !opening
      ? "正在连接电脑…"
      : !state?.running
        ? opening
          ? "正在准备电脑"
          : "电脑未打开"
        : state.controller === "human"
          ? "你正在操作"
          : state.controller === "agent"
            ? "Echo 可操作"
            : "电脑已就绪";
  if (minimized)
    return (
      <button
        hidden={covered}
        data-tv-focus
        className="tv-computer-mini"
        onClick={() => updateMinimized(false)}
      >
        <Monitor />
        <span>
          Echo 的电脑<small>{label}</small>
        </span>
      </button>
    );
  return (
    <section
      ref={panel}
      hidden={covered}
      className="tv-computer-window"
      data-drawer-open={tasksOpen || (human && keyboardOpen) ? "true" : undefined}
      data-tv-dialog
      role="dialog"
      onKeyDown={(e) => {
        if (
          isRemoteBack(e.key) &&
          !steering &&
          !(e.target as HTMLElement).closest(".tv-keyboard")
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (menuOpen) {
            setMenuOpen(false);
            moreButton.current?.focus();
          } else if (keyboardOpen) {
            setKeyboardOpen(false);
            moreButton.current?.focus();
          } else if (tasksOpen) {
            setTasksOpen(false);
            moreButton.current?.focus();
          } else updateMinimized(true);
        }
      }}
      aria-label="Echo 的电脑悬浮窗口"
    >
      <div className="tv-computer-body" data-tasks-open={tasksOpen}>
        <div className="tv-computer-stage">
          <div
            ref={screenRef}
            className="tv-computer-screen"
            data-unified={unifiedDesktop ? "true" : undefined}
            data-preview-loaded={
              unifiedDesktop && previewLoaded ? "true" : undefined
            }
            data-companion-portal-target={
              unifiedDesktop && previewLoaded && !minimized && !covered
                ? "tv-work-preview"
                : undefined
            }
            data-companion-portal-label={unifiedDesktop ? "工作模式" : undefined}
            title={unifiedDesktop ? "点击打开工作模式" : undefined}
            tabIndex={0}
            data-tv-focus
            role="button"
            aria-label={
              unifiedDesktop
                ? "Echo 工作模式桌面实时预览，点击或按确认进入工作模式"
                : steering
                  ? "电脑指针，方向键移动，确认点击，返回退出"
                  : "电脑画面，确认后操作指针"
            }
            onClick={(e) => {
              if (unifiedDesktop) {
                openWorkMode();
                return;
              }
              if (!human || busy) return;
              const r = e.currentTarget.getBoundingClientRect();
              if (e.detail)
                void input({
                  action: "click",
                  x: Math.min(
                    1279,
                    Math.max(
                      0,
                      Math.round(((e.clientX - r.left) / r.width) * 1280),
                    ),
                  ),
                  y: Math.min(
                    719,
                    Math.max(
                      0,
                      Math.round(((e.clientY - r.top) / r.height) * 720),
                    ),
                  ),
                });
              else setSteering(true);
            }}
            onKeyDown={(e) => {
              if (unifiedDesktop) {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  openWorkMode();
                }
                return;
              }
              if (!human) return;
              if (!steering && e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                setSteering(true);
                return;
              }
              if (!steering) return;
              if (
                [
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Enter",
                  "Escape",
                  "Backspace",
                ].includes(e.key)
              ) {
                e.preventDefault();
                e.stopPropagation();
              }
              if (e.key === "Escape" || e.key === "Backspace") {
                setSteering(false);
                closeButton.current?.focus();
              } else if (e.key === "Enter")
                void input({ action: "click", ...cursor });
              else if (e.key.startsWith("Arrow"))
                setCursor((c) => ({
                  x: Math.min(
                    1279,
                    Math.max(
                      0,
                      c.x +
                        (e.key === "ArrowRight"
                          ? 24
                          : e.key === "ArrowLeft"
                            ? -24
                            : 0),
                    ),
                  ),
                  y: Math.min(
                    719,
                    Math.max(
                      0,
                      c.y +
                        (e.key === "ArrowDown"
                          ? 24
                          : e.key === "ArrowUp"
                            ? -24
                            : 0),
                    ),
                  ),
                }));
            }}
          >
            {unifiedDesktop ? (
              <div className="tv-computer-preview-stage">
                {!previewLoaded && (
                  <div className="tv-computer-preview-placeholder">
                    <Monitor />
                    <span>正在载入工作模式桌面预览…</span>
                  </div>
                )}
                <iframe
                  ref={previewFrameRef}
                  className="tv-computer-preview-frame"
                  src={desktopPreviewURL()}
                  title="Echo 工作模式桌面实时预览"
                  data-companion-portal-frame="tv-work-preview"
                  scrolling="no"
                  tabIndex={-1}
                  aria-hidden="true"
                  data-loaded={previewLoaded ? "true" : "false"}
                  style={{
                    transform: `translate(-50%, -50%) scale(${previewScale})`,
                  }}
                  onLoad={() => setPreviewLoaded(true)}
                />
                <div className="tv-computer-portal-aura" aria-hidden="true">
                  <span>松手穿越进工作模式</span>
                </div>
              </div>
            ) : state?.running && frame ? (
              <img
                src={frame}
                alt="这台 Echo OS 上的独立工作窗口画面"
                draggable={false}
              />
            ) : (
              <div className="tv-computer-empty">
                <Monitor />
                <p>
                  {error || connectionError || "同一台 Echo OS，独立工作窗口"}
                </p>
                <small>
                  {error || connectionError
                    ? "当前设备未检测到 Linux 独立工作会话环境，可直接进入办公模式桌面使用全部功能。"
                    : "关闭窗口不结束任务；停止会话保留资料。"}
                </small>
                {onOpenDesktop && (error || connectionError) && (
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => {
                      onClose();
                      onOpenDesktop();
                    }}
                  >
                    进入办公模式桌面
                  </button>
                )}
              </div>
            )}
            {steering && human && (
              <span
                className="tv-computer-cursor"
                style={{
                  left: `${(cursor.x / 1280) * 100}%`,
                  top: `${(cursor.y / 720) * 100}%`,
                }}
              />
            )}
          </div>
          <div className="tv-computer-dock">
            <div
              className="tv-computer-toolbar"
              data-controller={unifiedDesktop ? "agent" : state?.controller}
            >
              <span>
                <i aria-hidden="true" />
                {label}
              </span>
              {unifiedDesktop ? (
                <button data-tv-focus onClick={openWorkMode}>
                  打开工作模式
                </button>
              ) : !state?.running ? (
                <button
                  data-tv-focus
                  disabled={busy || opening}
                  onClick={() => void run(() => computerRequest("start", {}))}
                >
                  {opening ? "正在打开…" : "打开电脑"}
                </button>
              ) : (
                <button
                  data-tv-focus
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      computerRequest("control", {
                        controller: human ? "agent" : "human",
                        generation: state.generation,
                      }),
                    )
                  }
                >
                  {human ? "交还 Echo" : "我来接管"}
                </button>
              )}
            </div>
            <div className="tv-computer-controls">
              <button
                ref={moreButton}
                data-tv-focus
                aria-label="更多电脑操作"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <MoreHorizontal />
              </button>
              <button
                ref={closeButton}
                data-tv-focus
                data-tv-back
                aria-label="关闭电脑窗口"
                onClick={onClose}
              >
                <X />
              </button>
            </div>
            {menuOpen && (
              <div
                className="tv-computer-menu"
                data-tv-dialog
                role="dialog"
                aria-label="电脑操作菜单"
              >
                <button
                  data-tv-focus
                  data-tv-back
                  onClick={() => {
                    setMenuOpen(false);
                    moreButton.current?.focus();
                  }}
                >
                  返回电脑
                </button>
                {unifiedDesktop && onOpenDesktop && (
                  <button
                    data-tv-focus
                    onClick={() => {
                      setMenuOpen(false);
                      openWorkMode();
                    }}
                  >
                    进入工作模式
                  </button>
                )}
                <button
                  data-tv-focus
                  onClick={() => {
                    setTasksOpen((v) => !v);
                    setKeyboardOpen(false);
                    setMenuOpen(false);
                  }}
                >
                  {tasksOpen ? "收起任务" : "任务"}
                </button>
                {human && (
                  <button
                    data-tv-focus
                    onClick={() => {
                      setKeyboardOpen((v) => !v);
                      setTasksOpen(false);
                      setMenuOpen(false);
                    }}
                  >
                    {keyboardOpen ? "收起输入" : "电脑键盘"}
                  </button>
                )}
                {!unifiedDesktop && (
                  <button
                    data-tv-focus
                    disabled={busy || !human}
                    onClick={() => {
                      setMenuOpen(false);
                      void input({ action: "home" });
                    }}
                  >
                    工作笔记
                  </button>
                )}
                <button
                  data-tv-focus
                  onClick={() => {
                    setSteering(false);
                    setMenuOpen(false);
                    updateMinimized(true);
                  }}
                >
                  收起电脑窗口
                </button>
                {state?.running && (
                  <button
                    data-tv-focus
                    disabled={busy}
                    onClick={() => {
                      setMenuOpen(false);
                      autoStarted.current = true;
                      void run(() => computerRequest("stop", {}));
                    }}
                  >
                    停止会话
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {human && keyboardOpen && (
          <div className="tv-computer-inputs">
              <div className="tv-computer-drawer-title">
                <h3>输入到电脑</h3>
                <button
                  data-tv-focus
                  aria-label="收起输入"
                  onClick={() => {
                    setKeyboardOpen(false);
                    moreButton.current?.focus();
                  }}
                >
                  <X />
                </button>
              </div>
              <TVTextField label="输入到电脑" value={text} onChange={setText} />
              <button
                data-tv-focus
                disabled={busy || !text}
                onClick={() => void input({ action: "text", text })}
              >
                输入
              </button>
              {[
                ["Tab", "下一项"],
                ["Enter", "确认"],
                ["SelectAll", "全选"],
                ["Backspace", "退格"],
              ].map(([key, title]) => (
                <button
                  key={key}
                  data-tv-focus
                  disabled={busy}
                  onClick={() => void input({ action: "key", key })}
                >
                  {title}
                </button>
              ))}
              <TVTextField label="网页地址" value={url} onChange={setURL} />
              <button
                data-tv-focus
                disabled={busy || !url}
                onClick={() => void input({ action: "navigate", url })}
              >
                打开
              </button>
            </div>
        )}
        <aside hidden={!tasksOpen} className="tv-computer-tasks">
          <div className="tv-computer-drawer-title">
            <h3>任务</h3>
            <button
              data-tv-focus
              aria-label="收起任务"
              onClick={() => {
                setTasksOpen(false);
                moreButton.current?.focus();
              }}
            >
              <X />
            </button>
          </div>
          <TVTextField
            label="交给 Echo"
            value={draft}
            onChange={setDraft}
            placeholder="在电脑里做点什么…"
          />
          <button
            data-tv-focus
            disabled={busy || !draft.trim() || opening}
            onClick={() =>
              void run(async () => {
                if (unifiedDesktop) {
                  await startEchoTask(draft, undefined, true);
                  setDraft("");
                  projection.refresh();
                  return;
                }
                let current = await computerRequest<ComputerState>("status");
                if (!current.running)
                  current = await computerRequest<ComputerState>("start", {});
                if (current.controller !== "agent")
                  await computerRequest("control", {
                    controller: "agent",
                    generation: current.generation,
                  });
                await startEchoTask(draft, undefined, true);
                setDraft("");
                projection.refresh();
              })
            }
          >
            开始任务
          </button>
          {tasks.map((t) => (
            <button
              className="tv-computer-task"
              key={t.id}
              data-tv-focus
              onClick={() => onThread(t.threadId!)}
            >
              <strong>{t.title}</strong>
              <small>{tvStatus(t.displayStatus || t.status)} · 查看对话</small>
            </button>
          ))}
          {!tasks.length && (
            <p className="tv-muted">这里会显示此电脑的真实任务进度。</p>
          )}
          <div
            className="tv-computer-activity"
            data-tv-focus
            data-tv-scroll
            tabIndex={0}
            aria-label="电脑操作记录"
          >
            {state?.activity
              .slice(-5)
              .reverse()
              .map((a) => (
                <p key={a.id}>{a.label}</p>
              ))}
          </div>
        </aside>
      </div>
      {(error || (!unifiedDesktop && (connectionError || steering))) && (
        <footer>
          {error || (!unifiedDesktop && connectionError) ? (
            <span role="alert">
              {error || (!unifiedDesktop ? connectionError : "")}
            </span>
          ) : (
            <span>
              {steering
                ? "方向键移动指针 · 确认点击 · 返回退出指针"
                : "悬浮工作窗口 · 遥控器焦点与 Echo 操作分离"}
            </span>
          )}
        </footer>
      )}
    </section>
  );
}
