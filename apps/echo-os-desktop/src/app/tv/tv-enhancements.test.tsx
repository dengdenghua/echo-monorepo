import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pushCrossScreenHandoff } from "@/core/ambient";
import { saveWatchProgress } from "@/core/tv/playback";
import { formatTVActionLabel, parseTVVoiceCommand } from "@/core/tv/tv-os";
import { renderWithProviders } from "@/test/harness";
import { TVPlayer } from "./player";
import { TVRecentPhotos, type RecentPhoto } from "./recent-photos";
import { TVThread } from "./thread";
import TVPage from "./page";
import { TVHome } from "./home";

const mocks = vi.hoisted(() => ({
  listNASFiles: vi.fn(),
  liveThread: vi.fn(),
  startTurn: vi.fn(),
  taskProjection: vi.fn(),
}));

vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: mocks.listNASFiles,
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));

vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "ready" }),
}));

vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: mocks.taskProjection,
  startEchoTask: vi.fn(),
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-test" } }),
  useOptionalAuth: () => ({ user: { actor_id: "tv-test" } }),
}));

vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({ execution_available: true }),
}));

vi.mock("@/core/realtime/use-realtime-thread", () => ({
  useRealtimeThread: mocks.liveThread,
}));

describe("TV mode living-room enhancements", () => {
  beforeEach(() => {
    localStorage.clear();
    HTMLElement.prototype.scrollTo = vi.fn();
    mocks.listNASFiles.mockReset().mockResolvedValue([]);
    mocks.startTurn.mockReset().mockResolvedValue(undefined);
    mocks.taskProjection.mockReset().mockReturnValue({
      projection: { tasks: [] },
      refresh: vi.fn(),
      decideApproval: vi.fn(),
    });
    mocks.liveThread.mockReset().mockReturnValue({
      connected: true,
      state: {
        resumeState: "resumed",
        hasMoreTurns: false,
        pendingApprovals: [],
        turns: [
          {
            id: "turn-1",
            status: "completed",
            items: [
              {
                id: "msg-1",
                type: "agentMessage",
                text: "已整理客厅影音接力内容",
                status: "completed",
              },
            ],
          },
        ],
      },
      startTurn: mocks.startTurn,
      resolveApproval: vi.fn(),
      interrupt: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("auto-hides player HUD while playing, seeks with arrows + toast, and toggles mute/rate/scrubber", () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

    const view = render(
      <TVPlayer
        media={{ id: "m1", title: "深蓝海岸.mp4", url: "/media/ocean.mp4" }}
        actor="tv-test"
        onClose={() => {}}
        onAgent={() => {}}
        covered={false}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "播放：深蓝海岸.mp4" });
    const video = dialog.querySelector("video")!;
    Object.defineProperty(video, "duration", { value: 200, configurable: true });
    let pos = 50;
    Object.defineProperty(video, "currentTime", {
      configurable: true,
      get: () => pos,
      set: (v: number) => {
        pos = v;
      },
    });
    Object.defineProperty(video, "paused", { value: false, configurable: true });

    fireEvent(video, new Event("playing"));
    expect(dialog).toHaveAttribute("data-hud", "visible");

    act(() => {
      vi.advanceTimersByTime(3600);
    });
    expect(dialog).toHaveAttribute("data-hud", "hidden");

    // When HUD is hidden, ArrowRight / ArrowLeft seek directly with centered toast feedback.
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(pos).toBe(60);
    expect(screen.getByTestId("tv-player-toast")).toHaveTextContent("+10 秒");
    expect(dialog).toHaveAttribute("data-hud", "visible");

    act(() => {
      vi.advanceTimersByTime(3600);
    });
    expect(dialog).toHaveAttribute("data-hud", "hidden");

    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(pos).toBe(50);
    expect(screen.getByTestId("tv-player-toast")).toHaveTextContent("-10 秒");

    // Mute shortcut & rate cycling button
    fireEvent.keyDown(dialog, { key: "m" });
    expect(video.muted).toBe(true);
    expect(screen.getByTestId("tv-player-toast")).toHaveTextContent("已静音");

    const rateBtn = screen.getByRole("button", { name: "播放倍速" });
    expect(rateBtn).toHaveTextContent("1x");
    fireEvent.click(rateBtn);
    expect(rateBtn).toHaveTextContent("1.25x");
    expect(video.playbackRate).toBe(1.25);

    // Interactive range scrubber
    const scrubber = screen.getByRole("slider", { name: "播放进度" });
    fireEvent.change(scrubber, { target: { value: "125" } });
    expect(pos).toBe(125);

    view.unmount();
  });

  it("supports multi-photo navigation and timed slideshow in TVRecentPhotos", () => {
    vi.useFakeTimers();
    const photos: RecentPhoto[] = [
      { kind: "photo", path: "/photos/1.jpg", title: "日落.jpg", updatedAt: 2 },
      { kind: "photo", path: "/photos/2.jpg", title: "雪山.jpg", updatedAt: 1 },
    ];
    let selected = photos[0]!;
    const onSelect = vi.fn((next: RecentPhoto) => {
      selected = next;
    });

    const view = render(
      <TVRecentPhotos
        photo={selected}
        photos={photos}
        actor="tv-test"
        covered={false}
        onSelect={onSelect}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一张" }));
    expect(onSelect).toHaveBeenCalledWith(photos[1]);

    view.rerender(
      <TVRecentPhotos
        photo={photos[1]!}
        photos={photos}
        actor="tv-test"
        covered={false}
        onSelect={onSelect}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    const img = screen.getByRole("img", { name: "雪山.jpg" });
    fireEvent.load(img);
    fireEvent.click(screen.getByRole("button", { name: "幻灯片轮播" }));
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(onSelect).toHaveBeenLastCalledWith(photos[0]);

    view.unmount();
  });

  it("provides follow-up voice dictation and floating 最新消息 button in TVThread", () => {
    const speechControl: {
      emitResult: ((event: unknown) => void) | null;
      emitEnd: (() => void) | null;
    } = { emitResult: null, emitEnd: null };

    class MockSpeechRecognition {
      lang = "zh-CN";
      continuous = false;
      interimResults = true;
      onstart: (() => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((event: { error?: string }) => void) | null = null;
      onresult: ((event: unknown) => void) | null = null;
      start() {
        speechControl.emitResult = (event) => this.onresult?.(event);
        speechControl.emitEnd = () => this.onend?.();
        this.onstart?.();
      }
      stop() {
        this.onend?.();
      }
      abort() {}
    }
    vi.stubGlobal("webkitSpeechRecognition", MockSpeechRecognition);

    render(
      <TVThread
        threadId="th-voice"
        decideApproval={vi.fn()}
        onBack={() => {}}
        onHistory={() => {}}
      />,
    );

    // At bottom initially -> "最新消息" is NOT cluttering header
    expect(screen.queryByRole("button", { name: "最新消息" })).toBeNull();

    const transcript = screen.getByLabelText("对话内容");
    Object.defineProperty(transcript, "scrollHeight", { value: 900, configurable: true });
    Object.defineProperty(transcript, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(transcript, "scrollTop", { value: 50, writable: true, configurable: true });
    fireEvent.scroll(transcript);

    const jumpLatest = screen.getByRole("button", { name: "最新消息" });
    expect(jumpLatest).toBeInTheDocument();
    fireEvent.click(jumpLatest);
    expect(screen.queryByRole("button", { name: "最新消息" })).toBeNull();

    // Voice follow-up populates textbox and focuses send button
    fireEvent.click(screen.getByTestId("tv-thread-voice-button"));
    act(() => {
      speechControl.emitResult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: {
            isFinal: true,
            length: 1,
            0: { transcript: "帮我继续查明天的天气" },
          },
        },
      });
      speechControl.emitEnd?.();
    });

    expect(screen.getByRole("textbox", { name: "继续对话" })).toHaveValue(
      "帮我继续查明天的天气",
    );
    expect(screen.getByRole("button", { name: "发送消息" })).toHaveFocus();
  });

  it("bounds ShelfScenes blur layers to <=2, opens handoff directly, adds library progress filter & apps computer entries", async () => {
    vi.useFakeTimers();
    mocks.listNASFiles.mockResolvedValue([
      {
        asset_id: "vid-1",
        name: "深海奇观.mp4",
        path: "/videos/deep.mp4",
        extension: ".mp4",
      },
      {
        asset_id: "vid-2",
        name: "未观看风景.mp4",
        path: "/videos/scenic.mp4",
        extension: ".mp4",
      },
    ]);
    saveWatchProgress("tv-test", {
      id: "vid-1",
      title: "深海奇观.mp4",
      position: 75,
      duration: 300,
      updatedAt: 10,
    });
    pushCrossScreenHandoff(
      {
        direction: "desktop-to-tv",
        threadId: "thread-direct-handoff",
        title: "周日行程规划",
        summary: "已列出交通与餐饮",
      },
      "tv-test",
    );

    const view = renderWithProviders(<TVPage />, { initialRoute: "/tv" });

    // Footer preview label removed
    expect(screen.queryByText("娱乐模式预览")).toBeNull();

    // ShelfScenes double-buffer check across multiple tile switches
    const sceneCount = () =>
      view.container.querySelectorAll(".tv-shelf-scene").length;
    expect(sceneCount()).toBe(1);
    fireEvent.focus(screen.getByRole("button", { name: "影视库", exact: true }));
    expect(sceneCount()).toBeLessThanOrEqual(2);
    fireEvent.focus(screen.getByRole("button", { name: "家庭相册", exact: true }));
    fireEvent.focus(screen.getByRole("button", { name: "设置", exact: true }));
    expect(sceneCount()).toBeLessThanOrEqual(2);
    act(() => {
      vi.advanceTimersByTime(750);
    });
    expect(sceneCount()).toBe(1);

    // Media library resume indicator + "继续观看" filter
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "影视库", exact: true }));
    expect(await screen.findByText("继续播放 · 1:15 / 5:00")).toBeInTheDocument();
    expect(view.container.querySelector(".tv-media-progress")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "继续观看" }));
    expect(screen.getByText("深海奇观.mp4")).toBeInTheDocument();
    expect(screen.queryByText("未观看风景.mp4")).toBeNull();

    // Apps page exposes Echo's computer & local file playback without duplicating desktop-mode switch
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    const appsGrid = view.container.querySelector(
      ".tv-apps-page",
    ) as HTMLElement;
    expect(
      within(appsGrid).getByRole("button", { name: /^Echo 的电脑/ }),
    ).toBeInTheDocument();
    expect(
      within(appsGrid).getByRole("button", { name: /^本地播放/ }),
    ).toBeInTheDocument();
    expect(
      within(appsGrid).queryByRole("button", { name: /^工作模式桌面/ }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "办公模式" }),
    ).toBeInTheDocument();

    // Back to Home and 1-click "打开 Echo 接力" goes straight into TVThread!
    fireEvent.click(screen.getByRole("button", { name: "首页" }));
    const handoffStrip = screen.getByTestId("tv-home-handoff-strip");
    fireEvent.click(
      within(handoffStrip).getByRole("button", { name: "打开 Echo 接力" }),
    );
    expect(
      await screen.findByText("已整理客厅影音接力内容"),
    ).toBeInTheDocument();
  });

  it("renders Living-Room Ambient Moment Bar with voice trigger and instant cinema picture toggle", () => {
    const onOpen = vi.fn();
    const onShortcut = vi.fn();
    const onAskEcho = vi.fn();
    const onQuickPicturePreset = vi.fn();

    const { rerender } = render(
      <TVHome
        returnTile=""
        actor="tv-test"
        reduceMotion={false}
        onOpen={onOpen}
        onShortcut={onShortcut}
        onAskEcho={onAskEcho}
        activePicturePreset="standard"
        onQuickPicturePreset={onQuickPicturePreset}
        unavailable={false}
        recent={[]}
        movies={[
          {
            key: "vid-demo",
            name: "星际穿越.mp4",
            path: "/videos/interstellar.mp4",
            kind: "video",
          },
        ]}
        covered={false}
      />,
    );

    expect(screen.getByTestId("tv-moment-eyebrow")).toBeInTheDocument();
    const bar = screen.getByTestId("tv-moment-bar");

    fireEvent.click(within(bar).getByRole("button", { name: /语音召唤 Echo/ }));
    expect(onAskEcho).toHaveBeenCalledTimes(1);

    fireEvent.click(within(bar).getByRole("button", { name: /播放：星际穿越/ }));
    expect(onOpen).toHaveBeenCalledWith("library");

    const cinemaBtn = within(bar).getByRole("button", {
      name: "一键影院画质",
    });
    expect(cinemaBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(cinemaBtn);
    expect(onQuickPicturePreset).toHaveBeenCalledWith("cinema");

    rerender(
      <TVHome
        returnTile=""
        actor="tv-test"
        reduceMotion={false}
        onOpen={onOpen}
        onShortcut={onShortcut}
        onAskEcho={onAskEcho}
        activePicturePreset="cinema"
        onQuickPicturePreset={onQuickPicturePreset}
        unavailable={false}
        recent={[]}
        movies={[]}
        covered={false}
      />,
    );

    const activeCinemaBtn = screen.getByRole("button", {
      name: "影院画质 · 已开启",
    });
    expect(activeCinemaBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(activeCinemaBtn);
    expect(onQuickPicturePreset).toHaveBeenLastCalledWith("standard");
  });

  it("syncs moment eyebrow from currentHour and supports 10-foot remote ArrowUp -> ArrowRight navigation across expanded moment pills", () => {
    const onOpen = vi.fn();
    const onShortcut = vi.fn();
    const onAskEcho = vi.fn();
    const onQuickPicturePreset = vi.fn();

    render(
      <TVHome
        returnTile=""
        actor="tv-test"
        reduceMotion={false}
        onOpen={onOpen}
        onShortcut={onShortcut}
        onAskEcho={onAskEcho}
        activePicturePreset="standard"
        onQuickPicturePreset={onQuickPicturePreset}
        currentHour={9}
        unavailable={false}
        recent={[]}
        movies={[]}
        covered={false}
      />,
    );

    expect(screen.getByTestId("tv-moment-eyebrow")).toHaveTextContent("早安");

    const echoTile = screen.getByRole("button", { name: "呼出 Echo" });
    act(() => echoTile.focus());
    fireEvent.keyDown(echoTile, { key: "ArrowUp" });

    const preview = screen.getByRole("dialog", { name: "Echo预览" });
    const primaryAction = within(preview).getByRole("button", {
      name: "和 Echo 聊聊",
    });
    expect(primaryAction).toHaveFocus();

    const expandedBar = screen.getByTestId("tv-moment-bar-expanded");
    const voicePill = within(expandedBar).getByRole("button", {
      name: /语音召唤 Echo/,
    });
    const cinemaPill = within(expandedBar).getByRole("button", {
      name: "一键影院画质",
    });

    fireEvent.keyDown(primaryAction, { key: "ArrowRight" });
    expect(voicePill).toHaveFocus();

    fireEvent.keyDown(voicePill, { key: "ArrowRight" });
    expect(cinemaPill).toHaveFocus();
    fireEvent.click(cinemaPill);
    expect(onQuickPicturePreset).toHaveBeenCalledWith("cinema");

    fireEvent.keyDown(cinemaPill, { key: "ArrowDown" });
    expect(primaryAction).toHaveFocus();
    expect(preview).toBeVisible();
    fireEvent.keyDown(primaryAction, { key: "ArrowDown" });
    expect(echoTile).toHaveFocus();
  });

  it("supports ArrowUp navigation from multi-movie expanded CTA into moment bar and back button", () => {
    const movieOne = {
      key: "m1",
      kind: "video" as const,
      name: "甲.mp4",
      duration: 3600,
      open: vi.fn(),
    };
    const movieTwo = {
      key: "m2",
      kind: "video" as const,
      name: "乙.mp4",
      duration: 4200,
      open: vi.fn(),
    };
    render(
      <TVHome
        returnTile=""
        actor="tv-test"
        reduceMotion={false}
        onOpen={vi.fn()}
        onShortcut={vi.fn()}
        onAskEcho={vi.fn()}
        activePicturePreset="standard"
        onQuickPicturePreset={vi.fn()}
        currentHour={20}
        unavailable={false}
        movie={movieOne}
        recent={[]}
        movies={[movieOne, movieTwo]}
        covered={false}
      />,
    );

    const libraryTile = screen.getByRole("button", { name: "影视库", exact: true });
    act(() => libraryTile.focus());
    fireEvent.keyDown(libraryTile, { key: "ArrowUp" });

    expect(screen.getByRole("dialog", { name: "甲预览" })).toBeVisible();
    const actionBtn = document.activeElement as HTMLButtonElement;
    expect(actionBtn).toHaveClass("tv-shelf-action");

    fireEvent.keyDown(actionBtn, { key: "ArrowRight" });
    expect(screen.getByRole("dialog", { name: "乙预览" })).toBeVisible();
    expect(screen.getByTestId("tv-preview-hint")).toHaveTextContent("2 / 2");

    fireEvent.keyDown(actionBtn, { key: "ArrowUp" });
    const expandedBar = screen.getByTestId("tv-moment-bar-expanded");
    expect(expandedBar.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(screen.getByRole("button", { name: "退出全屏预览" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(expandedBar.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(libraryTile).toHaveFocus();
  });

  it("parses picture.preset and navigate.desktop TV voice commands", () => {
    const cinema = parseTVVoiceCommand("影院画质", {});
    expect(cinema).toEqual({ type: "picture.preset", presetId: "cinema" });
    expect(formatTVActionLabel(cinema!)).toBe("切换影院画质预设");

    const standard = parseTVVoiceCommand("恢复标准画质", {});
    expect(standard).toEqual({ type: "picture.preset", presetId: "standard" });
    expect(formatTVActionLabel(standard!)).toBe("恢复标准画质预设");

    const desktop = parseTVVoiceCommand("回到工作桌面", {});
    expect(desktop).toEqual({ type: "navigate.desktop" });
    expect(formatTVActionLabel(desktop!)).toBe("返回工作桌面");
  });
});
