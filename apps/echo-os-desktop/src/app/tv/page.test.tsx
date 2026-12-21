import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/harness";
import { readDesktopWallpaperUrl } from "@/appliance/use-desktop-appearance";
import { displayArtwork } from "@/appliance/desktop-wallpaper";
import { readTVPreferences, saveTVPreferences } from "@/core/tv/preferences";
import TVPage from "./page";
import { rememberPhoto, readContinueItems } from "@/core/tv/continuity";
import { saveWatchProgress } from "@/core/tv/playback";
import { useLocation } from "react-router-dom";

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

it("starts on the starry sky and gives each TV app a decorative tile", () => {
  renderWithProviders(<TVPage />);
  const shell = screen.getByTestId("tv-shell");
  expect(shell).toHaveAttribute("data-wallpaper", "universe");
  expect(shell.style.getPropertyValue("--tv-wallpaper")).toContain(
    "wallpaper-universe-",
  );
  expect(shell.querySelector(".tv-shelf-scene[data-active]")?.getAttribute("style"))
    .toContain("wallpaper-universe-");
  const tiles = within(screen.getByLabelText("常用应用")).getAllByRole(
    "button",
  );
  expect(tiles).toHaveLength(6);
  for (const tile of tiles) {
    expect(tile).toHaveAccessibleName();
    expect(tile.textContent).toBe("");
    expect(tile.querySelector(".tv-app-tile")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(
      tile.querySelector(".tv-tile-art svg, .tv-tile-art img"),
    ).toBeInTheDocument();
  }
});

it("still follows the desktop when the viewer explicitly selected shared", () => {
  saveTVPreferences({ ...readTVPreferences(), wallpaper: "shared" });
  renderWithProviders(<TVPage />);
  const shell = screen.getByTestId("tv-shell");
  expect(shell).toHaveAttribute("data-wallpaper", "shared");
  expect(shell.style.getPropertyValue("--tv-wallpaper")).toContain(
    displayArtwork(readDesktopWallpaperUrl()),
  );
});

it("falls back to the starry sky for a missing legacy photo without rewriting the choice", () => {
  saveTVPreferences({ ...readTVPreferences(), wallpaper: "custom" });
  renderWithProviders(<TVPage />);
  expect(screen.getByTestId("tv-shell")).toHaveAttribute("data-wallpaper", "universe");
  expect(readTVPreferences().wallpaper).toBe("custom");
});

it("switches to the desktop by an explicit remote control", () => {
  function Path() {
    return <output>{useLocation().pathname}</output>;
  }
  renderWithProviders(
    <>
      <TVPage />
      <Path />
    </>,
    { initialRoute: "/tv" },
  );
  expect(screen.getByText("娱乐模式", { exact: true })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "办公模式" }));
  expect(screen.getByRole("status")).toHaveTextContent("/desktop");
});

it("shows six icon-only shortcuts on an empty home, links both rows by column and restores the shelf", () => {
  renderWithProviders(<TVPage />);
  const launcher = screen.getByLabelText("常用应用");
  const row = screen.getByLabelText("常用功能");
  const apps = within(launcher).getAllByRole("button");
  const shortcuts = within(row).getAllByRole("button");
  expect(shortcuts.map((button) => button.getAttribute("aria-label"))).toEqual([
    "影片搜索",
    "本地播放",
    "手机遥控",
    "智能场景",
    "艺术屏保",
    "媒体来源",
  ]);
  const shell = screen.getByTestId("tv-shell");
  shortcuts.forEach((shortcut, i) => {
    expect(shortcut.textContent).toBe("");
    expect(shortcut.querySelector("svg")).toBeInTheDocument();
    shortcut.scrollIntoView = vi.fn();
    const app = apps[i]!;
    act(() => app.focus());
    fireEvent.keyDown(app, { key: "ArrowDown" });
    expect(shortcut).toHaveFocus();
    expect(shortcut.scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
    fireEvent.keyDown(shortcut, { key: "ArrowUp" });
    expect(app).toHaveFocus();
  });
  expect(shell.scrollTo).toHaveBeenCalledTimes(6);
  fireEvent.keyDown(apps[5]!, { key: "ArrowUp" });
  expect(row).toHaveAttribute("hidden");
  expect(row).toHaveAttribute("inert");
});

it("opens movie search at its input and returns to the search shortcut", () => {
  renderWithProviders(<TVPage />);
  fireEvent.click(screen.getByRole("button", { name: "影片搜索" }));
  const search = screen.getByRole("textbox", { name: "搜索影视库" });
  expect(search).toHaveFocus();
  fireEvent.keyDown(search, { key: "Escape" });
  fireEvent.keyUp(search, { key: "Escape" });
  expect(screen.getByRole("button", { name: "影片搜索" })).toHaveFocus();
});

it.each([
  ["智能场景", "智能家居"],
  ["媒体来源", "资料来源"],
])("opens the %s shortcut directly in its detail page", (label, heading) => {
  renderWithProviders(<TVPage />);
  const tile = screen.getByRole("button", { name: label, exact: true });
  act(() => tile.focus());
  fireEvent.click(tile);
  const panel = screen.getByRole("dialog", { name: "娱乐模式设置" });
  expect(panel).toHaveAttribute("data-overview", "false");
  expect(
    within(panel).getByRole("heading", { name: heading, level: 2 }),
  ).toBeVisible();
  if (label === "智能场景") {
    const scenesBlock = screen.getByTestId("tv-smart-home-scenes");
    expect(scenesBlock).toBeVisible();
    expect(scenesBlock.contains(document.activeElement)).toBe(true);
  }
  fireEvent.click(within(panel).getByRole("button", { name: "返回" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(tile).toBeVisible();
});

it("opens QR remote pairing and ambient screensaver directly from home shortcuts", () => {
  renderWithProviders(<TVPage />);
  const shortcutsRow = screen.getByLabelText("常用功能");
  const remoteTile = within(shortcutsRow).getByRole("button", {
    name: "手机遥控",
    exact: true,
  });
  act(() => remoteTile.focus());
  fireEvent.click(remoteTile);
  expect(screen.getByTestId("tv-remote-pair-modal")).toBeVisible();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: "Escape" });
  expect(screen.queryByTestId("tv-remote-pair-modal")).toBeNull();

  const saverTile = within(shortcutsRow).getByRole("button", {
    name: "艺术屏保",
    exact: true,
  });
  act(() => saverTile.focus());
  fireEvent.click(saverTile);
  expect(screen.getByTestId("tv-screensaver")).toBeVisible();
  expect(screen.getByTestId("tv-screensaver").querySelector(".tv-screensaver-media")?.getAttribute("src"))
    .toContain("wallpaper-universe-");
  fireEvent.keyDown(window, { key: "Enter" });
  expect(screen.queryByTestId("tv-screensaver")).toBeNull();
});

it("opens the home file picker synchronously and plays its chosen local video", async () => {
  const create = vi.fn(() => "blob:local-video");
  const release = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = release;
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const view = renderWithProviders(<TVPage />);
  try {
    const picker = screen.getByLabelText("选择视频文件");
    const pick = vi.spyOn(picker, "click");
    fireEvent.click(screen.getByRole("button", { name: "本地播放" }));
    expect(pick).toHaveBeenCalledOnce();
    const file = new File(["video"], "这片海.webm", { type: "video/webm" });
    fireEvent.change(picker, { target: { files: [file] } });
    const player = await screen.findByRole("dialog", {
      name: "播放：这片海.webm",
    });
    expect(create).toHaveBeenCalledWith(file);
    expect(player.querySelector("video")?.src).toBe("blob:local-video");
    fireEvent.keyDown(player, { key: "Escape" });
    fireEvent.keyUp(player, { key: "Escape" });
    expect(release).toHaveBeenCalledWith("blob:local-video");
    expect(screen.getByRole("button", { name: "本地播放" })).toBeVisible();
  } finally {
    view.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("restricts the native companion to visible hero artwork and releases its desktop position on exit", async () => {
  const setTVHomeRegion = vi.fn(async () => {});
  vi.stubGlobal("echo", { desktopCompanion: { setTVHomeRegion } });
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("innerHeight", 800);
  let heroTop = 94,
    copyRight = 837;
  const geometry = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.matches(".tv-top-shelf"))
        return DOMRect.fromRect({
          x: 61,
          y: heroTop,
          width: 1158,
          height: 416,
        });
      if (this.matches(".tv-shelf-copy"))
        return DOMRect.fromRect({
          x: 61,
          y: heroTop,
          width: copyRight - 61,
          height: 200,
        });
      if (this.matches(".tv-header"))
        return DOMRect.fromRect({ x: 61, y: 20, width: 1158, height: 50 });
      return DOMRect.fromRect({});
    });
  const hidden = { x: 0, y: 0, width: 0, height: 0 };
  const view = renderWithProviders(<TVPage />);
  try {
    const echo = () => screen.getByRole("button", { name: "呼出 Echo" });
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(hidden);
    fireEvent.keyDown(echo(), { key: "Enter" });
    fireEvent.keyUp(echo(), { key: "Enter" });
    expect(setTVHomeRegion).toHaveBeenLastCalledWith({
      x: 847,
      y: 104,
      width: 362,
      height: 396,
    });
    heroTop = -90;
    fireEvent.scroll(view.container.querySelector(".tv-home")!);
    await waitFor(() =>
      expect(setTVHomeRegion).toHaveBeenLastCalledWith({
        x: 847,
        y: 80,
        width: 362,
        height: 236,
      }),
    );
    vi.stubGlobal("innerWidth", 780);
    fireEvent(window, new Event("resize"));
    await waitFor(() =>
      expect(setTVHomeRegion).toHaveBeenLastCalledWith(hidden),
    );
    copyRight = 425;
    act(() =>
      screen.getByRole("button", { name: "影视库", exact: true }).focus(),
    );
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(hidden);
    act(() => echo().focus());
    const resized = { x: 435, y: 80, width: 335, height: 236 };
    await waitFor(() =>
      expect(setTVHomeRegion).toHaveBeenLastCalledWith(resized),
    );
    fireEvent.click(screen.getByRole("button", { name: "设置", exact: true }));
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(hidden);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.keyUp(screen.getByRole("dialog"), { key: "Escape" });
    act(() => echo().focus());
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(resized);
    fireEvent.click(
      screen.getByRole("button", { name: "影视库", exact: true }),
    );
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(hidden);
    fireEvent.click(screen.getByRole("button", { name: "首页" }));
    act(() => echo().focus());
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(resized);
    view.unmount();
    expect(setTVHomeRegion).toHaveBeenLastCalledWith(null);
  } finally {
    view.unmount();
    geometry.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("opens the same authorized photo on the TV and returns to the home rail", async () => {
  rememberPhoto("tv-test", { path: "旅行/湖.jpeg", title: "湖.jpeg" });
  renderWithProviders(<TVPage />);
  const card = screen.getByRole("button", { name: "查看照片 湖.jpeg" });
  card.focus();
  fireEvent.click(card);
  const dialog = screen.getByRole("dialog", { name: "最近查看的照片" });
  const photo = within(dialog).getByRole("img", { name: "湖.jpeg" });
  const original = new URL(photo.getAttribute("src")!, location.origin);
  expect(original.pathname).toBe("/api/appliance/photos/original");
  expect(original.searchParams.get("path")).toBe("旅行/湖.jpeg");
  fireEvent.load(photo);
  expect(readContinueItems("tv-test")[0]?.title).toBe("湖.jpeg");
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.keyUp(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(card).toHaveFocus());
});

it("previews a recent photo immediately and upgrades only while focus stays on it", async () => {
  rememberPhoto("tv-test", { path: "旅行/湖.jpeg", title: "湖.jpeg" });
  const view = renderWithProviders(<TVPage />);
  const card = screen.getByRole("button", { name: "查看照片 湖.jpeg" });
  const echo = screen.getByRole("button", { name: "呼出 Echo" });
  const thumbnail = () =>
    view.container.querySelector<HTMLImageElement>(
      ".tv-shelf-media[src*='thumbnail']",
    );
  const original = () =>
    view.container.querySelector<HTMLImageElement>(
      ".tv-shelf-media[src*='original']",
    );
  vi.useFakeTimers();
  try {
    act(() => card.focus());
    expect(screen.getByRole("heading", { name: "湖" })).toBeVisible();
    const url = new URL(thumbnail()!.src);
    expect(url.searchParams.get("path")).toBe("旅行/湖.jpeg");
    expect(url.searchParams.get("size")).toBe("512");
    act(() => {
      vi.advanceTimersByTime(200);
      echo.focus();
      vi.advanceTimersByTime(600);
    });
    expect(original()).toBeNull();
    act(() => card.focus());
    expect(original()).toBeNull();
    act(() => vi.advanceTimersByTime(600));
    expect(new URL(original()!.src).searchParams.get("path")).toBe(
      "旅行/湖.jpeg",
    );
    fireEvent.error(original()!);
    expect(thumbnail()).toBeVisible();
    act(() => echo.focus());
    act(() => card.focus());
    act(() => vi.advanceTimersByTime(600));
    fireEvent.load(original()!);
    expect(original()).toBeVisible();
    expect(thumbnail()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "全屏预览" }));
    expect(screen.getByRole("button", { name: "打开照片" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "打开照片" }));
    expect(
      screen.getByRole("dialog", { name: "最近查看的照片" }),
    ).toBeVisible();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("keeps a HEIC photo on its decoded thumbnail", () => {
  rememberPhoto("tv-test", { path: "湖.heic", title: "湖.heic" });
  const view = renderWithProviders(<TVPage />);
  vi.useFakeTimers();
  try {
    act(() => screen.getByRole("button", { name: "查看照片 湖.heic" }).focus());
    act(() => vi.advanceTimersByTime(1000));
    expect(
      view.container.querySelector(".tv-shelf-media[src*='thumbnail']"),
    ).toBeVisible();
    expect(
      view.container.querySelector(".tv-shelf-media[src*='original']"),
    ).toBeNull();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("opens the latest authorized movie directly from its preview and restores its position", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  list.mockResolvedValue([
    { asset_id: "first", name: "晨光.mp4", extension: ".mp4" },
    { asset_id: "movie", name: "海岸.mp4", extension: ".mp4" },
  ]);
  saveWatchProgress("tv-test", {
    id: "movie",
    title: "旧名字.mp4",
    position: 18,
    duration: 120,
    updatedAt: 2,
  });
  // The six newest history records may all point to removed files.
  for (let i = 0; i < 6; i++) {
    saveWatchProgress("tv-test", {
      id: `removed-${i}`,
      position: 10,
      duration: 100,
      updatedAt: i + 3,
    });
  }
  const view = renderWithProviders(<TVPage />);
  try {
    const tile = screen.getByRole("button", { name: "影视库", exact: true });
    act(() => tile.focus());
    expect(await screen.findByRole("heading", { name: "海岸" })).toBeVisible();
    fireEvent.keyDown(tile, { key: "ArrowUp" });
    const action = screen.getByRole("button", { name: "从 0:18 继续" });
    expect(action).toHaveFocus();
    fireEvent.keyDown(action, { key: "ArrowDown" });
    expect(tile).toHaveFocus();
    fireEvent.keyDown(tile, { key: "ArrowUp" });
    await userEvent.keyboard("{Enter}");
    const player = await screen.findByRole("dialog", {
      name: "播放：海岸.mp4",
    });
    const movie = player.querySelector("video")!;
    await waitFor(() => expect(movie.src).toContain("/files/movie/content"));
    Object.defineProperty(movie, "duration", {
      value: 120,
      configurable: true,
    });
    fireEvent.loadedMetadata(movie);
    expect(movie.currentTime).toBe(18);
    fireEvent.keyDown(player, { key: "Escape" });
    fireEvent.keyUp(player, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "播放：海岸.mp4" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "海岸预览" })).toBeVisible();
    await waitFor(() => expect(action).toHaveFocus());
    fireEvent.keyDown(action, { key: "Escape" });
    fireEvent.keyUp(action, { key: "Escape" });
    expect(tile).toHaveFocus();
  } finally {
    view.unmount();
    vi.restoreAllMocks();
  }
});

it("keeps the full-screen preview focus in its own controls and returns to the originating card", () => {
  rememberPhoto("tv-test", { path: "旅行/湖.jpeg", title: "湖.jpeg" });
  renderWithProviders(<TVPage />);
  const home = screen.getByRole("region", { name: "娱乐模式首页" });
  const launcher = screen.getByLabelText("常用应用");
  const recent = screen.getByRole("region", { name: "继续上次" });
  const tile = screen.getByRole("button", { name: "家庭相册", exact: true });
  const photo = screen.getByRole("button", { name: "查看照片 湖.jpeg" });
  expect(home).toHaveAttribute("data-preview-expanded", "false");
  expect(screen.queryByRole("button", { name: "和 Echo 聊聊" })).toBeNull();
  act(() => tile.focus());
  for (const key of ["Escape", "BrowserBack", "ArrowDown"]) {
    fireEvent.keyDown(tile, { key: "ArrowUp" });
    const preview = screen.getByRole("dialog", { name: "家庭相册预览" });
    const action = within(preview).getByRole("button", { name: "打开家庭相册" });
    expect(action).toHaveFocus();
    expect(home).toHaveAttribute("data-preview-expanded", "true");
    expect(launcher).toHaveAttribute("inert");
    expect(recent).not.toBeVisible();
    fireEvent.keyDown(action, { key });
    fireEvent.keyUp(action, { key });
    expect(home).toHaveAttribute("data-preview-expanded", "false");
    expect(tile).toHaveFocus();
  }
  act(() => photo.focus());
  fireEvent.click(screen.getByRole("button", { name: "全屏预览" }));
  const preview = screen.getByRole("dialog", { name: "湖预览" });
  fireEvent.click(
    within(preview).getByRole("button", { name: "退出全屏预览" }),
  );
  expect(photo).toHaveFocus();
});

it("takes one paused frame at the resume point for the shelf and the recent card", async () => {
  const create = vi.spyOn(document, "createElement");
  const drawImage = vi.fn();
  const frame = "data:image/jpeg;base64,Zm9v";
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(frame);
  list.mockResolvedValue([
    { asset_id: "lake", name: "湖面.mp4", extension: ".mp4" },
  ]);
  saveWatchProgress("tv-test", {
    id: "lake",
    position: 42,
    duration: 150,
    updatedAt: 1,
  });
  const view = renderWithProviders(<TVPage />);
  try {
    act(() =>
      screen.getByRole("button", { name: "影视库", exact: true }).focus(),
    );
    await screen.findByRole("heading", { name: "湖面" });
    // The heading commits before useTVVideoStills starts its passive effect.
    // The decoder is detached, so the heading alone cannot signal readiness.
    const videos = await waitFor(() => {
      const decoders = create.mock.results
        .map((result) => result.value)
        .filter(
          (node): node is HTMLVideoElement =>
            node instanceof HTMLVideoElement &&
            node.src.endsWith("/files/lake/content"),
        );
      expect(decoders).not.toHaveLength(0);
      return decoders;
    });
    expect(videos).toHaveLength(1);
    const video = videos[0]!;
    expect(video.isConnected).toBe(false);
    Object.defineProperties(video, {
      duration: { value: 150 },
      readyState: { value: 2 },
      videoWidth: { value: 3840 },
      videoHeight: { value: 2160 },
    });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(42);
    fireEvent.seeked(video);
    await waitFor(() =>
      expect(view.container.querySelector(".tv-shelf-media")).toHaveAttribute(
        "src",
        frame,
      ),
    );
    expect(view.container.querySelector(".tv-resume-art img")).toHaveAttribute(
      "src",
      frame,
    );
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(video, 0, 0, 1280, 720);
    expect(video).not.toHaveAttribute("src");
    expect(play).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    vi.restoreAllMocks();
  }
});
