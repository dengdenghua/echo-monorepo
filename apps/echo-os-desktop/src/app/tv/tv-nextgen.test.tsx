import { useRef } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CinemaItem } from "@/core/tv/cinema";
import { readTVPreferences } from "@/core/tv/preferences";
import {
  extractAgentTVActions,
  isKidsAllowedItem,
  parseTVVoiceCommand,
  stripWakePhrase,
} from "@/core/tv/tv-os";
import { renderWithProviders } from "@/test/harness";
import { TVAgentPanel } from "./agent-panel";
import { TVAssSubtitleOverlay } from "./ass-overlay";
import { TVPlayer } from "./player";
import { TVRemotePairModal } from "./remote-pair-modal";
import { TVScreensaver } from "./screensaver";
import { TVSettings } from "./settings";

const mocks = vi.hoisted(() => ({
  tvRequest: vi.fn(),
  startEchoTask: vi.fn(),
  getCoderModelProfile: vi.fn(),
  listCapabilities: vi.fn(),
}));

vi.mock("@/core/tv/api", () => ({ tvRequest: mocks.tvRequest }));
vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: mocks.getCoderModelProfile,
  updateCoderModelProfile: async () => ({}),
}));
vi.mock("@/appliance/task-space", () => ({
  startEchoTask: mocks.startEchoTask,
  useEchoTaskProjection: () => ({ projection: { tasks: [] }, refresh: vi.fn(), decideApproval: vi.fn() }),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-test" } }),
  useOptionalAuth: () => ({ user: { actor_id: "tv-test" } }),
}));
vi.mock("@/core/plugins/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/plugins/api")>()),
  hubListPlugins: async () => [],
}));
vi.mock("@/core/agents/agent-world-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/agents/agent-world-api")>()),
  listCapabilities: mocks.listCapabilities,
}));
vi.mock("@/core/models/api", () => ({ loadModels: async () => [] }));

function makeItem(overrides: Partial<CinemaItem>): CinemaItem {
  return {
    id: "item-1",
    source_id: "local",
    source_kind: "local",
    source_name: "本地 NAS",
    media_type: "movie",
    title: "测试影片",
    overview: "",
    badges: [],
    genres: ["动画"],
    directors: [],
    cast: [],
    episodes: [],
    subtitles: [],
    duration_seconds: 1200,
    resume_seconds: 0,
    completed: false,
    progress_ratio: 0,
    stream_url: "/media/test.mp4",
    is_live: false,
    is_favorite: false,
    scraped: false,
    ...overrides,
  };
}

describe("Next-gen ECHO TV OS capabilities", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.tvRequest.mockReset().mockImplementation(async (url: string) => {
      if (url === "/api/appliance/tv-os/state") {
        return {
          schema: "echo.tv_os.v1",
          active_profile: "owner",
          active_scene: "bright",
          profiles: [],
          scenes: [
            {
              id: "cinema",
              name: "观影模式",
              description: "影院暗场氛围",
              ambience: "cinema",
              display_brightness: 45,
              auto_on_play: false,
              webhook_url: "",
              webhook_method: "POST",
              has_webhook_token: false,
              webhook_body: {},
            },
          ],
          runtime: {
            mpv_path: null,
            ffmpeg_path: "/usr/bin/ffmpeg",
            cec_client_path: null,
            mpv_available: false,
            ffmpeg_available: true,
            cec_available: false,
          },
        };
      }
      if (url.includes("/trigger")) {
        return {
          ok: true,
          scene: { id: "cinema", ambience: "cinema", display_brightness: 45 },
          webhook: { configured: false, ok: true },
        };
      }
      return { ok: true };
    });
    mocks.startEchoTask.mockReset().mockResolvedValue({ thread_id: "tv-nextgen" });
    mocks.getCoderModelProfile.mockReset().mockResolvedValue({ execution_available: true });
    mocks.listCapabilities.mockReset().mockResolvedValue({ capabilities: [], total: 0 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("parses wake phrases, living-room voice commands, agent TV actions, and kids content filters", () => {
    expect(stripWakePhrase("你好回芽，快进两分钟")).toEqual({
      woke: true,
      remainder: "快进两分钟",
    });
    expect(stripWakePhrase("Hey Echo switch subtitles")).toEqual({
      woke: true,
      remainder: "switch subtitles",
    });

    const catalog = [makeItem({ id: "sintel", title: "辛特尔·寻龙记" })];
    expect(parseTVVoiceCommand("快进两分钟", { isPlaying: true, catalogItems: catalog })).toEqual({
      type: "player.seek_by",
      deltaSeconds: 120,
    });
    expect(parseTVVoiceCommand("切换到长辈模式", { catalogItems: catalog })).toEqual({
      type: "profile.switch",
      profileId: "elder",
    });
    expect(parseTVVoiceCommand("进入观影模式", { catalogItems: catalog })).toEqual({
      type: "scene.trigger",
      sceneId: "cinema",
    });
    expect(parseTVVoiceCommand("播放 辛特尔", { catalogItems: catalog })).toEqual({
      type: "cinema.play_title",
      query: "辛特尔",
      itemId: "sintel",
    });

    const actions = extractAgentTVActions(
      "好的，这就为你切换。\n```echo-tv-action\n{\"type\":\"scene.trigger\",\"sceneId\":\"cinema\"}\n```",
    );
    expect(actions).toEqual([{ type: "scene.trigger", sceneId: "cinema" }]);

    expect(isKidsAllowedItem(makeItem({ title: "大雄兔", genres: ["动画", "喜剧"] }))).toBe(true);
    expect(isKidsAllowedItem(makeItem({ title: "惊悚夜", genres: ["恐怖", "惊悚"] }))).toBe(false);
    expect(isKidsAllowedItem(makeItem({ title: "卫视直播", source_kind: "iptv" }))).toBe(false);
  });

  it("renders positioned styled ASS subtitle cues in sync with video currentTime", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          play_res_x: 1920,
          play_res_y: 1080,
          events: [
            {
              start: 2,
              end: 6,
              style: "Default",
              text: "双语特效台词",
              alignment: 8,
              pos: [960, 200],
              color: "#00ff88",
              bold: true,
              italic: false,
              fontsize: 60,
            },
          ],
        }),
      }),
    );

    function Harness() {
      const videoRef = useRef<HTMLVideoElement | null>(null);
      return (
        <div>
          <video ref={videoRef} />
          <TVAssSubtitleOverlay
            styledUrl="/api/appliance/cinema/subtitles?path=demo.ass&format=ass-json"
            videoRef={videoRef}
            subSize="lg"
          />
        </div>
      );
    }

    const { container } = render(<Harness />);
    const video = container.querySelector("video")!;
    Object.defineProperty(video, "currentTime", { value: 3.5, configurable: true });
    fireEvent(video, new Event("timeupdate"));

    const overlay = await screen.findByTestId("tv-ass-overlay");
    expect(overlay).toHaveTextContent("双语特效台词");
    const cue = overlay.querySelector(".tv-ass-cue") as HTMLElement;
    expect(cue.style.color).toBe("rgb(0, 255, 136)");
    expect(cue.style.fontWeight).toBe("700");
  });

  it("captures X-Ray frame context with multimodal attachments from TVPlayer into TVAgentPanel", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

    let captured: import("@/core/tv/tv-os").TVCapturedFrame | null = null;
    render(
      <TVPlayer
        media={{
          id: "sintel",
          title: "辛特尔·寻龙记",
          url: "/media/sintel.mp4",
          badges: ["4K", "HEVC"],
        }}
        actor="tv-test"
        onClose={() => {}}
        onAgent={() => {}}
        onXRayCapture={(frame) => {
          captured = frame;
        }}
        covered={false}
      />,
    );

    expect(screen.getByLabelText("媒体规格")).toHaveTextContent("HEVC");
    fireEvent.click(screen.getByRole("button", { name: "识图" }));
    await waitFor(() => expect(captured).not.toBeNull());
    expect(captured!.mediaTitle).toBe("辛特尔·寻龙记");

    const enrichedFrame: import("@/core/tv/tv-os").TVCapturedFrame = {
      ...captured!,
      id: "snap1234",
      path: "/data/tv_snapshots/snap1234.jpg",
      previewUrl: "data:image/jpeg;base64,/9j/4AAQ",
      subtitleCue: "Find Scales",
    };

    renderWithProviders(
      <TVAgentPanel initialFrame={enrichedFrame} onClose={() => {}} />,
    );

    const preview = await screen.findByTestId("tv-xray-frame-preview");
    expect(preview).toHaveTextContent("辛特尔·寻龙记");
    expect(preview).toHaveTextContent("Find Scales");

    fireEvent.click(within(preview).getByRole("button", { name: "识别当前画面人物与场景细节" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "发送任务" }));

    await waitFor(() => expect(mocks.startEchoTask).toHaveBeenCalledOnce());
    const submittedPrompt = mocks.startEchoTask.mock.calls[0]![0] as string;
    const submittedAttachments = mocks.startEchoTask.mock.calls[0]![5] as Array<{
      filename: string;
      data_url?: string;
      path?: string;
    }>;
    expect(submittedPrompt).toContain("/data/tv_snapshots/snap1234.jpg");
    expect(submittedPrompt).toContain("Find Scales");
    expect(submittedAttachments).toHaveLength(1);
    expect(submittedAttachments[0]!.data_url).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(submittedAttachments[0]!.path).toBe("/data/tv_snapshots/snap1234.jpg");
  });

  it("switches Elder/Kids family profiles with dynamic parent gate and renders HA setup & scenes in TVSettings", async () => {
    renderWithProviders(<TVSettings onClose={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "画面与操作" }));
    fireEvent.click(screen.getByRole("tab", { name: "成员与守护" }));
    const profileGroup = screen.getByRole("group", { name: "家庭成员模式" });
    const elderBtn = within(profileGroup).getByRole("button", { name: /长辈关怀/ });
    fireEvent.click(elderBtn);

    await waitFor(() => expect(readTVPreferences().profile).toBe("elder"));
    expect(readTVPreferences().largeText).toBe(true);
    expect(readTVPreferences().voiceTtsEnabled).toBe(true);

    const kidsBtn = within(profileGroup).getByRole("button", { name: /儿童守护/ });
    fireEvent.click(kidsBtn);
    await waitFor(() => expect(readTVPreferences().profile).toBe("kids"));

    // Exiting Kids mode requires dynamic arithmetic verification (or configured PIN)
    fireEvent.click(within(profileGroup).getByRole("button", { name: /标准模式/ }));
    const gate = await screen.findByRole("dialog", { name: "家长验证" });
    const match = gate.textContent?.match(/(\d+)\s*\+\s*(\d+)/);
    expect(match).not.toBeNull();
    const expected = Number.parseInt(match![1]!, 10) + Number.parseInt(match![2]!, 10);

    fireEvent.change(within(gate).getByLabelText("家长验证码"), {
      target: { value: "999" },
    });
    fireEvent.click(within(gate).getByRole("button", { name: "确认" }));
    expect(within(gate).getByRole("alert")).toHaveTextContent("验证答案错误");
    expect(readTVPreferences().profile).toBe("kids");

    fireEvent.change(within(gate).getByLabelText("家长验证码"), {
      target: { value: String(expected) },
    });
    fireEvent.click(within(gate).getByRole("button", { name: "确认" }));
    await waitFor(() => expect(readTVPreferences().profile).toBe("owner"));

    expect(screen.getByRole("button", { name: /设置 PIN 码/ })).toBeInTheDocument();

    // Switch directly via 2-column sidebar to Smart Home settings, verify HA card & trigger Cinema scene
    fireEvent.click(screen.getByRole("button", { name: "智能家居" }));
    expect(await screen.findByTestId("tv-ha-setup")).toBeInTheDocument();

    const execCinema = await screen.findByRole("button", { name: "执行观影模式" });
    fireEvent.click(execCinema);

    await waitFor(() =>
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/tv-os/scenes/cinema/trigger",
        "POST",
        {},
      ),
    );
    expect(readTVPreferences().ambience).toBe("cinema");
  });

  it("renders Ambient Screensaver waking on keydown and QR Remote pairing modal", async () => {
    const onWake = vi.fn();
    render(
      <TVScreensaver
        slides={[{ id: "s1", url: "/tv/wallpapers/alpine.webp", title: "雪山晨光" }]}
        profile="owner"
        activeSceneLabel="观影模式"
        activeTaskCount={2}
        onWake={onWake}
      />,
    );
    const saver = screen.getByTestId("tv-screensaver");
    expect(saver).toHaveTextContent("雪山晨光");
    expect(saver).toHaveTextContent("2 项 Echo 任务运行中");
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onWake).toHaveBeenCalledOnce();

    mocks.tvRequest.mockImplementation(async (url: string) => {
      if (url === "/api/appliance/tv-os/remote/session") {
        return {
          ok: true,
          session: {
            token: "tok1234567890abcd",
            lan_ip: "192.168.1.88",
            port: 13000,
            remote_path: "/api/appliance/tv-os/remote/app?token=tok1234567890abcd",
            lan_url: "http://192.168.1.88:13000/api/appliance/tv-os/remote/app?token=tok1234567890abcd",
            expires_in_seconds: 1800,
            expires_at: 9999999999,
          },
        };
      }
      return { ok: true };
    });

    render(<TVRemotePairModal onClose={() => {}} />);
    const modal = await screen.findByTestId("tv-remote-pair-modal");
    expect(modal.querySelector("svg")).not.toBeNull();
    expect(modal).toHaveTextContent("192.168.1.88");
  });
});
