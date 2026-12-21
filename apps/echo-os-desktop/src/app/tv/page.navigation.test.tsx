import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";
import { showTVCompanion } from "./use-tv-companion";
import { rememberPhoto } from "@/core/tv/continuity";
import { registerTVVisibleThread } from "@/core/ambient";
import { saveWatchProgress, loadTrackedVideo, type PlaybackAdapter } from "@/core/tv/playback";
import { resolveNextPlayerMedia, type TVMedia } from "./player";
import { Link, Route, Routes } from "react-router-dom";

const list = vi.hoisted(() => vi.fn());
const taskProjection = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ actor: "tv-test" }));
vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: list,
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));
vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "unavailable" }),
}));
vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: taskProjection,
  startEchoTask: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: session.actor } }),
}));
vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({ execution_available: true }),
}));
beforeEach(() => {
  session.actor = "tv-test";
  localStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
  list.mockReset();
  list.mockResolvedValue([]);
  taskProjection.mockReset();
  taskProjection.mockReturnValue({});
});

it("lets the remote move up one app row on a wrapped launcher", () => {
  renderWithProviders(<TVPage />);
  const echo = screen.getByRole("button", { name: "呼出 Echo" });
  const lowerTile = screen.getByRole("button", { name: "应用", exact: true });
  for (const [top, item] of [
    [100, echo],
    [200, lowerTile],
  ] as const) {
    const bounds = DOMRect.fromRect({ x: 0, y: top, width: 100, height: 80 });
    Object.defineProperty(item, "offsetTop", { value: top });
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(bounds);
    vi.spyOn(item, "getClientRects").mockReturnValue([
      bounds,
    ] as unknown as DOMRectList);
    item.scrollIntoView = vi.fn();
  }
  act(() => lowerTile.focus());
  fireEvent.keyDown(lowerTile, { key: "ArrowUp" });
  expect(echo).toHaveFocus();
});

it.each([
  [6, false],
  [3, false],
  [3, true],
] as const)(
  "stops horizontal remote navigation at each physical row edge with %i columns and rtl=%s",
  (columns, rtl) => {
    renderWithProviders(<TVPage />);
    const grid = screen.getByLabelText("常用应用");
    if (rtl) grid.dir = "rtl";
    const cards = within(grid).getAllByRole("button");
    const office = screen.getByRole("button", { name: "办公模式" });
    function place(item: HTMLElement, x: number, y: number) {
      const rect = DOMRect.fromRect({ x, y, width: 90, height: 65 });
      Object.defineProperties(item, {
        offsetTop: { value: y },
        offsetLeft: { value: x },
      });
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue(rect);
      vi.spyOn(item, "getClientRects").mockReturnValue([
        rect,
      ] as unknown as DOMRectList);
      item.scrollIntoView = vi.fn();
    }
    place(office, columns * 110 + 40, 0);
    cards.forEach((item, i) => {
      const column = rtl ? columns - 1 - (i % columns) : i % columns;
      place(item, column * 110, 100 + Math.floor(i / columns) * 80);
    });
    for (let start = 0; start < cards.length; start += columns) {
      const row = cards.slice(start, start + columns);
      if (rtl) row.reverse();
      const left = row[0]!,
        right = row.at(-1)!;
      act(() => right.focus());
      fireEvent.keyDown(right, { key: "ArrowRight" });
      expect(right).toHaveFocus();
      fireEvent.keyDown(right, { key: "ArrowLeft" });
      expect(row.at(-2)).toHaveFocus();
      act(() => left.focus());
      fireEvent.keyDown(left, { key: "ArrowLeft" });
      expect(left).toHaveFocus();
      fireEvent.keyDown(left, { key: "ArrowRight" });
      expect(row[1]).toHaveFocus();
    }
    act(() => cards.at(-1)!.focus());
    fireEvent.keyDown(cards.at(-1)!, { key: "Tab" });
    expect(office).toHaveFocus();
  },
);

it("scrolls a partially visible recent item inside its horizontal rail", () => {
  rememberPhoto("tv-test", { path: "湖.jpeg", title: "湖.jpeg" });
  const view = renderWithProviders(<TVPage />);
  const card = screen.getByRole("button", { name: "查看照片 湖.jpeg" });
  const rail = view.container.querySelector<HTMLElement>(".tv-resume-list")!;
  vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 400, width: 370, height: 80 }),
  );
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 234, y: 405, width: 209, height: 65 }),
  );
  card.scrollIntoView = vi.fn();
  act(() => card.focus());
  expect(card.scrollIntoView).toHaveBeenCalledWith({
    block: "nearest",
    inline: "nearest",
    behavior: "instant",
  });
});

it("opens a desktop resume link at the matching authorized movie", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  list.mockResolvedValue([
    { asset_id: "one", name: "山间.mp4", extension: ".mp4" },
    { asset_id: "two", name: "潮汐.mp4", extension: ".mp4" },
  ]);
  saveWatchProgress("tv-test", {
    id: "two",
    position: 17,
    duration: 100,
    updatedAt: 1,
  });
  const view = renderWithProviders(<TVPage />, {
    initialRoute: "/tv?resumeVideo=two",
  });
  const player = await screen.findByRole("dialog", { name: "播放：潮汐.mp4" });
  const movie = player.querySelector("video")!;
  await waitFor(() => expect(movie.src).toContain("/files/two/content"));
  Object.defineProperty(movie, "duration", { value: 100, configurable: true });
  fireEvent.loadedMetadata(movie);
  expect(movie.currentTime).toBe(17);
  const back = within(player).getByRole("button", { name: "返回" });
  expect(fireEvent.keyDown(back, { key: " ", code: "Space" })).toBe(true);
  expect(fireEvent.keyDown(back, { key: "MediaPlayPause" })).toBe(false);
  view.unmount();
  vi.restoreAllMocks();
});

it("recovers in the library when the requested movie cannot be found", async () => {
  renderWithProviders(<TVPage />, { initialRoute: "/tv?resumeVideo=removed" });
  expect(
    await screen.findByRole("heading", { name: "我的影视库" }),
  ).toBeVisible();
  expect(screen.getByText("这部视频已移出当前媒体库。")).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

function indexedMovies(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    asset_id: `movie-${i + 1}`,
    name: `影片 ${i + 1}.mp4`,
    extension: ".mp4",
  }));
}

it("requests the expanded desktop index only for a resume target beyond the first 100 entries", async () => {
  const movies = indexedMovies(499);
  list.mockImplementation((_kind, limit) =>
    Promise.resolve(movies.slice(0, limit)),
  );
  const home = renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "影视库", exact: true }));
  expect(await screen.findByText("影片 100.mp4")).toBeVisible();
  expect(list.mock.calls).toEqual([["video", 100]]);
  home.unmount();
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const view = renderWithProviders(<TVPage />, {
    initialRoute: "/tv?resumeVideo=movie-499",
  });
  const player = await screen.findByRole("dialog", {
    name: "播放：影片 499.mp4",
  });
  await waitFor(() =>
    expect(player.querySelector("video")!.src).toContain(
      "/files/movie-499/content",
    ),
  );
  expect(list.mock.calls).toEqual([
    ["video", 100],
    ["video", 100],
    ["video", 500],
  ]);
  view.unmount();
  vi.restoreAllMocks();
});

it("discards a pending expansion when the viewer changes accounts", async () => {
  const movies = indexedMovies(101);
  let resolveFirstAccount!: (rows: typeof movies) => void;
  list
    .mockResolvedValueOnce(movies.slice(0, 100))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstAccount = resolve;
        }),
    )
    .mockResolvedValue([]);
  const view = renderWithProviders(<TVPage />, {
    initialRoute: "/tv?resumeVideo=movie-101",
  });
  await waitFor(() => expect(list).toHaveBeenCalledWith("video", 500));
  session.actor = "second-account";
  view.rerender(<TVPage />);
  expect(await screen.findByText("这部视频已移出当前媒体库。")).toBeVisible();
  await act(async () => resolveFirstAccount(movies));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it.each([true, false])(
  "returns a desktop resume request to its origin, available = %s",
  async (available) => {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    list.mockResolvedValue(
      available
        ? [{ asset_id: "one", name: "山间.mp4", extension: ".mp4" }]
        : [],
    );
    renderWithProviders(
      <Routes>
        <Route
          path="/desktop"
          element={
            <Link to="/tv?resumeVideo=one" state={{ resumeFrom: "desktop" }}>
              继续播放
            </Link>
          }
        />
        <Route path="/tv" element={<TVPage />} />
      </Routes>,
      { initialRoute: "/desktop" },
    );
    fireEvent.click(screen.getByRole("link", { name: "继续播放" }));
    if (available) {
      const player = await screen.findByRole("dialog", {
        name: "播放：山间.mp4",
      });
      fireEvent.keyDown(player, { key: "Escape" });
      fireEvent.keyUp(player, { key: "Escape" });
    } else {
      fireEvent.click(
        await screen.findByRole("button", { name: "返回办公模式" }),
      );
    }
    expect(await screen.findByRole("link", { name: "继续播放" })).toBeVisible();
    vi.restoreAllMocks();
  },
);

it("opens the television conversation from the desktop companion", () => {
  renderWithProviders(<TVPage />);
  fireEvent(
    window,
    new CustomEvent("echo:companion-chat", {
      detail: { threadId: "" },
    }),
  );
  expect(screen.getByRole("dialog", { name: "Echo 对话" })).toBeInTheDocument();
  expect(screen.getByTestId("tv-shell")).toBeInTheDocument();
});

it("shows real unavailable media state and a recovery route instead of fictional content", async () => {
  list.mockRejectedValue(new Error("service unavailable"));
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "影视库", exact: true }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "媒体库暂时不可用",
  );
  expect(
    screen.getByRole("button", { name: "管理媒体来源" }),
  ).toBeInTheDocument();
});

it("filters actual library entries by Chinese title and can clear an empty search", async () => {
  list.mockResolvedValue([
    { asset_id: "one", name: "旅行记录.mp4", extension: ".mp4" },
    { asset_id: "two", name: "家庭录像.webm", extension: ".webm" },
  ]);
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "影视库", exact: true }));
  expect(await screen.findByText("旅行记录.mp4")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索影视库" }), {
    target: { value: "旅行" },
  });
  expect(screen.queryByText("家庭录像.webm")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索影视库" }), {
    target: { value: "不存在" },
  });
  fireEvent.click(screen.getByRole("button", { name: "清除搜索" }));
  expect(screen.getByText("家庭录像.webm")).toBeInTheDocument();
});

it("closes the Agent on Back without leaving TV mode", async () => {
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
  const dialog = screen.getByRole("dialog", { name: "Echo 对话" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.keyUp(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByTestId("tv-shell")).toBeInTheDocument();
});

it("keeps settings entirely inside TV and restores the home on Back", () => {
  renderWithProviders(<TVPage />);
  expect(screen.getByRole("button", { name: "办公模式" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
  const dialog = screen.getByRole("dialog", { name: "娱乐模式设置" });
  expect(
    within(dialog).queryByRole("button", { name: "办公模式" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "模型与账号" })).toBeVisible();
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.keyUp(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "娱乐模式首页" })).toBeVisible();
});

it("previews family photos on home focus and opens knowledge queries within the TV Apps directory", async () => {
  rememberPhoto("tv-test", { path: "旅行/山.jpeg", title: "山.jpeg" });
  renderWithProviders(<TVPage />);
  const photosTile = screen.getByRole("button", { name: "家庭相册", exact: true });
  fireEvent.focus(photosTile);
  expect(
    screen.getByRole("heading", { name: "家庭相册", exact: true }),
  ).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "应用", exact: true }));
  const appsGrid = document.querySelector(".tv-apps-page") as HTMLElement;
  const knowledge = within(appsGrid).getByRole("button", { name: /^知识库/ });
  fireEvent.click(knowledge);
  expect(screen.getByRole("textbox", { name: "给 Agent 的任务" })).toHaveValue(
    "请在我的知识库中查找：",
  );
  expect(await screen.findByRole("button", { name: "发送任务" })).toBeVisible();
  expect(screen.getByTestId("tv-shell")).toBeVisible();
});

it("returns from a settings detail to categories before leaving TV settings", () => {
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "画面与操作", exact: true }),
  );
  expect(screen.getByRole("button", { name: "海岸日落" })).toBeVisible();
  // JSDOM has no geometric visibility; real remote Back is covered in browser tests.
  fireEvent.click(
    screen.getByRole("button", { name: "返回设置", exact: true }),
  );
  expect(screen.getByRole("navigation", { name: "设置分类" })).toBeVisible();
  expect(screen.getByRole("dialog", { name: "娱乐模式设置" })).toBeVisible();
  fireEvent.keyDown(screen.getByRole("dialog", { name: "娱乐模式设置" }), {
    key: "Escape",
  });
  fireEvent.keyUp(screen.getByRole("dialog", { name: "娱乐模式设置" }), {
    key: "Escape",
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps the chosen wallpaper after remounting the actual TV shell", async () => {
  const view = renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "画面与操作", exact: true }),
  );
  fireEvent.click(screen.getByRole("button", { name: "地球夜弧" }));
  await vi.waitFor(() =>
    expect(screen.getByTestId("tv-shell")).toHaveAttribute(
      "data-wallpaper",
      "orbit",
    ),
  );
  view.unmount();
  renderWithProviders(<TVPage />);
  expect(screen.getByTestId("tv-shell")).toHaveAttribute(
    "data-wallpaper",
    "orbit",
  );
});

it("saves a folder and a cross-row move, then releases the held selection without opening the app", async () => {
  const view = renderWithProviders(<TVPage />);
  const library = screen.getByRole("button", { name: "影视库", exact: true });
  act(() => library.focus());
  vi.useFakeTimers();
  try {
    fireEvent.keyDown(library, { key: "Enter" });
    expect(library).toHaveAttribute("data-tv-pressed");
    act(() => vi.advanceTimersByTime(650));
    expect(library).not.toHaveAttribute("data-tv-pressed");
    const repeat = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    document.activeElement!.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    fireEvent.keyUp(document.activeElement!, { key: "Enter" });
  } finally {
    vi.useRealTimers();
  }
  fireEvent.click(screen.getByRole("button", { name: "新建文件夹" }));
  fireEvent.change(screen.getByRole("textbox", { name: "文件夹名称" }), {
    target: { value: "周末" },
  });
  fireEvent.click(screen.getByRole("button", { name: "完成" }));
  const folder = screen.getByRole("button", { name: "周末" });
  expect(folder).toHaveFocus();
  expect(folder.querySelector('[data-tile="folder"] svg[data-art="liquid-glass"]')).toBeInTheDocument();
  fireEvent.contextMenu(folder);
  fireEvent.click(screen.getByRole("button", { name: "移动位置" }));
  fireEvent.click(screen.getByRole("button", { name: "8 · 本地播放" }));
  view.unmount();
  renderWithProviders(<TVPage />);
  const moved = within(screen.getByLabelText("常用功能")).getByRole("button", {
    name: "周末",
  });
  fireEvent.click(moved);
  expect(
    within(screen.getByRole("dialog", { name: "周末" })).getByRole("button", {
      name: "影视库",
    }),
  ).toHaveFocus();
});

it("long Back from settings returns directly to the first tile", () => {
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "声音与设备",
      exact: true,
    }),
  );
  vi.useFakeTimers();
  try {
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    act(() => vi.advanceTimersByTime(650));
    fireEvent.keyUp(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "呼出 Echo" })).toHaveFocus();
    expect(screen.getByTestId("tv-shell").scrollTo).toHaveBeenCalledWith({
      top: 0,
      behavior: "instant",
    });
  } finally {
    vi.useRealTimers();
  }
});

it("previews the focused movie silently and switches titles in full screen", async () => {
  list.mockResolvedValue([
    { asset_id: "a", extension: ".mp4", name: "甲.mp4" },
    { asset_id: "b", extension: ".mp4", name: "乙.mp4" },
  ]);
  const view = renderWithProviders(<TVPage />);
  const library = screen.getByRole("button", { name: "影视库", exact: true });
  act(() => library.focus());
  await screen.findByRole("heading", { name: "甲" });
  await waitFor(
    () =>
      expect(
        view.container.querySelector("video.tv-shelf-media"),
      ).toHaveProperty("muted", true),
    { timeout: 2000 },
  );
  fireEvent.keyDown(library, { key: "ArrowUp" });
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(screen.getByRole("dialog", { name: "乙预览" })).toBeVisible();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(library).toHaveFocus();
});

it("starts in 4K ambient picture-frame mode, wakes on remote or pointer input, and returns on Escape or idle", () => {
  vi.useFakeTimers();
  const view = renderWithProviders(<TVPage />);
  try {
    const home = screen.getByRole("region", { name: "娱乐模式首页" });
    const echo = screen.getByRole("button", { name: "呼出 Echo" });
    expect(home).toHaveAttribute("data-ambient", "true");
    expect(echo).toHaveFocus();

    // Keyboard input wakes the single-row launcher rail.
    fireEvent.keyDown(echo, { key: "ArrowRight" });
    expect(home).toHaveAttribute("data-ambient", "false");

    // Pressing Escape on the bare home rail returns to the 4K picture frame.
    const active = document.activeElement ?? echo;
    fireEvent.keyDown(active, { key: "Escape" });
    fireEvent.keyUp(active, { key: "Escape" });
    expect(home).toHaveAttribute("data-ambient", "true");

    // Moving the pointer wakes the launcher rail again.
    fireEvent.pointerMove(home, { clientX: 240, clientY: 180 });
    expect(home).toHaveAttribute("data-ambient", "false");

    // After 15 seconds of inactivity on home, it gently drifts back to ambient mode.
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(home).toHaveAttribute("data-ambient", "true");
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("shows only the chosen picture frame during idle, then restores the last photo on wake", () => {
  vi.useFakeTimers();
  rememberPhoto("tv-test", {path:"晨光.jpeg",title:"晨光.jpeg"});
  const view = renderWithProviders(<TVPage />);
  try {
    const home = screen.getByRole("region", {name:"娱乐模式首页"});
    const card = screen.getByRole("button",{name:"查看照片 晨光.jpeg"});
    fireEvent.pointerMove(home, {clientX:180,clientY:230});
    act(()=>card.focus());
    expect(home.querySelector(".tv-shelf-media")).toBeInTheDocument();
    act(()=>vi.advanceTimersByTime(15000));
    expect(home).toHaveAttribute("data-ambient","true");
    expect(home.querySelector(".tv-shelf-scene[data-active]")).toHaveAttribute("data-scene","echo");
    expect(home.querySelector(".tv-shelf-media, video")).toBeNull();
    expect(card).toHaveFocus();
    fireEvent.keyDown(card,{key:"Enter"});
    fireEvent.keyUp(card,{key:"Enter"});
    expect(home.querySelector(".tv-shelf-media")).toBeInTheDocument();
    expect(card).toHaveFocus();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("uses the first OK to wake without launching or editing the last selected tile", () => {
  vi.useFakeTimers();
  const view = renderWithProviders(<TVPage />);
  try {
    const home = screen.getByRole("region", { name: "娱乐模式首页" });
    const library = screen.getByRole("button", { name: "影视库", exact: true });
    act(() => library.focus());
    act(() => vi.advanceTimersByTime(15_000));
    expect(home).toHaveAttribute("data-ambient", "true");
    expect(library).toHaveFocus();
    fireEvent.keyDown(library, { key: "Enter" });
    expect(library).not.toHaveAttribute("data-tv-pressed");
    act(() => vi.advanceTimersByTime(650));
    fireEvent.keyDown(library, { key: "Enter", repeat: true });
    fireEvent.keyUp(library, { key: "Enter" });
    expect(home).toHaveAttribute("data-ambient", "false");
    expect(library).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(library, { key: "Enter" });
    expect(library).toHaveAttribute("data-tv-pressed");
    fireEvent.keyUp(library, { key: "Enter" });
    expect(library).not.toHaveAttribute("data-tv-pressed");
    expect(home).not.toBeInTheDocument();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("reaches the status strip by remote and returns to the selected app", () => {
  renderWithProviders(<TVPage />);
  const library = screen.getByRole("button", { name: "影视库", exact: true });
  act(() => library.focus());
  const up = () => fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  up();
  expect(screen.getByTestId("tv-preview-hint")).toHaveTextContent("↑ 快捷操作");
  up();
  up();
  expect(document.activeElement).toHaveClass("tv-preview-back");
  up();
  expect(document.activeElement?.closest("[data-tv-status]")).not.toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(library).toHaveFocus();
});

it("shows 10-foot remote quick-intent pills and live background task status in Echo overlay", async () => {
  registerTVVisibleThread("thread-live-1", "tv-test");
  taskProjection.mockReturnValue({
    projection: {
      tasks: [
        {
          id: "task-1",
          threadId: "thread-live-1",
          title: "整理家庭旅行相册",
          status: "running",
          displayStatus: "running",
        },
      ],
    },
    refresh: vi.fn(),
  });
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "呼出 Echo" }));
  const dialog = screen.getByRole("dialog", { name: "Echo 对话" });
  expect(within(dialog).getByText("1 个后台任务正在运行")).toBeInTheDocument();

  const intents = within(dialog).getByRole("group", { name: "快捷指令" });
  const pill = within(intents).getByRole("button", {
    name: "总结最近新增的家庭照片",
  });
  expect(
    within(intents).getByRole("button", { name: "检查存储空间与设备健康" }),
  ).toBeInTheDocument();
  expect(
    within(intents).getByRole("button", {
      name: "帮我找一部适合今晚看的影片",
    }),
  ).toBeInTheDocument();

  const sendButton = await within(dialog).findByRole("button", {
    name: "发送任务",
  });
  await waitFor(() => expect(sendButton).toBeDisabled());
  fireEvent.click(pill);
  expect(
    within(dialog).getByRole("textbox", { name: "给 Agent 的任务" }),
  ).toHaveValue("总结最近新增的家庭照片");
  await waitFor(() => expect(sendButton).toBeEnabled());
  expect(sendButton).toHaveFocus();
});

it("opens the unified TV app market from Apps and returns cleanly on Escape", () => {
  renderWithProviders(<TVPage />);
  const echo = () => screen.getByRole("button", { name: "呼出 Echo" });
  expect(document.documentElement.dataset.tvOverlayOpen).toBe("1");
  fireEvent.keyDown(echo(), { key: "Enter" });
  fireEvent.keyUp(echo(), { key: "Enter" });
  expect(document.documentElement.dataset.tvOverlayOpen).toBe("0");

  fireEvent.click(screen.getByRole("button", { name: "应用", exact: true }));
  expect(
    screen.getByRole("heading", { name: "应用市场", level: 1 }),
  ).toBeVisible();
  expect(screen.getByRole("tab", { name: "精选" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(document.documentElement.dataset.tvOverlayOpen).toBe("1");

  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });
  fireEvent.keyUp(document.activeElement ?? document.body, {
    key: "Escape",
  });
  expect(screen.queryByRole("heading", { name: "应用市场", level: 1 })).toBeNull();
  act(() => echo().focus());
  expect(document.documentElement.dataset.tvOverlayOpen).toBe("0");
});

it("keeps the companion off photos, movies, full-screen previews and cinema", () => {
  const view = renderWithProviders(<TVPage />);
  const visible = () => document.documentElement.dataset.tvOverlayOpen === "0";
  const focus = (name: string) =>
    act(() => screen.getByRole("button", { name, exact: true }).focus());
  expect(visible()).toBe(false);
  for (const name of ["影视库", "家庭相册", "应用", "艺术屏保"]) {
    focus(name);
    expect(visible()).toBe(false);
    focus("呼出 Echo");
    expect(visible()).toBe(true);
  }
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(visible()).toBe(false);
  fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
  expect(visible()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "一键影院画质" }));
  expect(visible()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "影院画质 · 已开启" }));
  expect(visible()).toBe(true);
  view.unmount();
  expect(document.documentElement.dataset.tvOverlayOpen).toBeUndefined();
});

it("allows active voice but never standby, media or cinema to summon the companion", () => {
  expect(showTVCompanion("voice-only", "wake-standby", false)).toBe(false);
  expect(showTVCompanion("voice-only", "feedback", false)).toBe(false);
  for (const mode of ["awake", "listening"] as const) {
    expect(showTVCompanion("voice-only", mode, false)).toBe(true);
    expect(showTVCompanion("quiet", mode, false)).toBe(false);
    expect(showTVCompanion("echo", mode, true)).toBe(false);
  }
});

it("marks 影视库 (not 首页) with initial focus when entering cinema library", () => {
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "影视库", exact: true }));
  const nav = screen.getByRole("navigation", { name: "娱乐模式导航" });
  const homeNavBtn = within(nav).getByRole("button", { name: "首页" });
  const libNavBtn = within(nav).getByRole("button", { name: "影视库" });
  expect(libNavBtn).toHaveAttribute("aria-current", "page");
  expect(libNavBtn).toHaveAttribute("data-tv-initial", "true");
  expect(homeNavBtn).not.toHaveAttribute("aria-current");
  expect(homeNavBtn).not.toHaveAttribute("data-tv-initial");
});

it("resumes loadTrackedVideo from max(local, external) and resolves dynamic nextEpisode", () => {
  const loaded: Array<{ url: string; position?: number }> = [];
  const fakeAdapter: PlaybackAdapter = {
    kind: "browser",
    load(url, position) {
      loaded.push({ url, position });
    },
    play: async () => {},
    pause: () => {},
    seek: () => {},
    subscribe: () => () => {},
    dispose: () => {},
  };

  const stop1 = loadTrackedVideo(fakeAdapter, "tv-test", {
    id: "ep1",
    title: "E1",
    url: "/ep1.mp4",
    resumePosition: 320,
  });
  expect(loaded[0]).toEqual({ url: "/ep1.mp4", position: 320 });
  stop1();

  saveWatchProgress("tv-test", {
    id: "ep2",
    title: "E2",
    position: 450,
    duration: 1200,
    updatedAt: Date.now(),
  });
  const stop2 = loadTrackedVideo(fakeAdapter, "tv-test", {
    id: "ep2",
    title: "E2",
    url: "/ep2.mp4",
    resumePosition: 120,
  });
  expect(loaded[1]).toEqual({ url: "/ep2.mp4", position: 450 });
  stop2();

  const episodes: TVMedia[] = [
    { id: "e1", title: "E1", url: "/1.mp4" },
    { id: "e2", title: "E2", url: "/2.mp4" },
    { id: "e3", title: "E3", url: "/3.mp4" },
  ];
  const prev: TVMedia = { ...episodes[0]!, episodes, nextEpisode: episodes[1]! };
  const afterE2 = resolveNextPlayerMedia(prev, episodes[1]!);
  expect(afterE2.nextEpisode?.id).toBe("e3");
  expect(afterE2.episodes).toHaveLength(3);

  const afterE3 = resolveNextPlayerMedia(afterE2, episodes[2]!);
  expect(afterE3.nextEpisode).toBeNull();
});

it("opens the TV Family Photos gallery empty state and full-screen viewer with slideshow", () => {
  const view = renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "家庭相册", exact: true }));
  const emptyGallery = screen.getByRole("dialog", { name: "家庭相册" });
  expect(
    within(emptyGallery).getByText("还没有发现家庭照片"),
  ).toBeVisible();
  expect(
    within(emptyGallery).getByRole("button", { name: "管理媒体来源" }),
  ).toBeVisible();
  fireEvent.click(within(emptyGallery).getByRole("button", { name: "返回" }));
  expect(screen.queryByRole("dialog", { name: "家庭相册" })).toBeNull();
  view.unmount();

  rememberPhoto("tv-test", { path: "家庭/晚霞.jpg", title: "晚霞.jpg" });
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "家庭相册", exact: true }));
  const gallery = screen.getByRole("dialog", { name: "家庭相册" });
  const card = within(gallery).getByRole("button", {
    name: "查看照片 晚霞.jpg",
  });
  expect(card).toBeVisible();
  fireEvent.click(card);
  const viewer = screen.getByRole("dialog", { name: "最近查看的照片" });
  expect(within(viewer).getByRole("heading", { name: "晚霞.jpg" })).toBeVisible();
  fireEvent.click(within(viewer).getByRole("button", { name: "返回" }));
  expect(screen.queryByRole("dialog", { name: "最近查看的照片" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "家庭相册" })).toBeVisible();

  const slideBtn = within(gallery).getByRole("button", {
    name: "幻灯片播放",
  });
  fireEvent.click(slideBtn);
  expect(screen.getByRole("dialog", { name: "最近查看的照片" })).toBeVisible();
});

it("updates tv-shell CSS picture filter and tint live when adjusting settings", () => {
  renderWithProviders(<TVPage />);
  const shell = screen.getByTestId("tv-shell");
  expect(shell.style.getPropertyValue("--tv-picture-filter")).toBe("none");
  expect(shell.style.getPropertyValue("--tv-picture-tint")).toBe("transparent");

  fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
  const panel = screen.getByRole("dialog", { name: "娱乐模式设置" });
  fireEvent.click(within(panel).getByRole("button", { name: "画面与操作", exact: true }));
  fireEvent.click(within(panel).getByRole("button", { name: "电影" }));

  expect(shell.style.getPropertyValue("--tv-picture-filter")).toContain("contrast(1.12)");
  expect(shell.style.getPropertyValue("--tv-picture-tint")).toContain("rgba(255, 168, 88");

  fireEvent.click(within(panel).getByRole("button", { name: "重置画质" }));
  expect(shell.style.getPropertyValue("--tv-picture-filter")).toBe("none");
  expect(shell.style.getPropertyValue("--tv-picture-tint")).toBe("transparent");
});
