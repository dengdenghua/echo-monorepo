import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { queueComposerImageEntry } from "@/core/composer-image-inbox";

import type * as UploadsApiModule from "@/core/uploads/api";
import type * as ComputerApiModule from "@/core/computer/api";

import { ChatInputBox } from "./chat-input-box";
import { dataUrlToFile } from "./chat-input-box/helpers";
import { DesktopShellContext } from "./desktop-shell-context";
import type { GroupTaskStrategy } from "./group-task-strategy";
import type { AgentModeName } from "./mode-selector";

import {
  openAgentSettings,
  openToolsMenu,
  setupChatInputBoxBeforeEach,
  textarea,
  uploadedInfo,
} from "./chat-input-box.test-helpers";

vi.mock("./chat-input-box/helpers", { spy: true });

const uploadFilesMock = vi.fn();
const uploadWithProgressMock = vi.fn();
const captureComputerAppshotMock = vi.hoisted(() => vi.fn());
const previewResearchDraftMock = vi.hoisted(() => vi.fn());
const previewDesktopDraftMock = vi.hoisted(() => vi.fn());
const routeDesktopMock = vi.hoisted(() => vi.fn());
const modelCatalog = vi.hoisted(() => ({
  current: [] as Array<Record<string, unknown>>,
}));
const capabilityCatalog = vi.hoisted(() => ({
  pluginOptions: [] as Array<{ enabled?: boolean } | undefined>,
  skillOptions: [] as Array<{ enabled?: boolean } | undefined>,
  plugins: [
    {
      id: "seedance",
      name: "Seedance",
      description: "Generate videos",
      enabled: true,
      state: "running",
    },
    {
      id: "disabled-plugin",
      name: "Disabled plugin",
      description: "Hidden",
      enabled: false,
      state: "stopped",
    },
  ],
  skills: [
    {
      name: "video-generate",
      description: "Generate a video from a prompt",
      enabled: true,
      category: "media",
    },
    {
      name: "disabled-skill",
      description: "Hidden",
      enabled: false,
      category: "other",
    },
  ],
}));

// Only the transport is stubbed — ``useAttachmentUploads`` runs for real so the
// progress/gating tests exercise the actual state machine. The hook imports
// from ``./api`` directly, so that module is what has to be mocked; the barrel
// re-exports it.
vi.mock("@/core/uploads/api", async (importOriginal) => {
  const actual = await importOriginal<UploadsApiModule>();
  return {
    ...actual,
    uploadFiles: (...args: unknown[]) => uploadFilesMock(...args),
    uploadFilesWithProgress: (...args: unknown[]) =>
      uploadWithProgressMock(...args),
  };
});

vi.mock("@/core/computer/api", async (importOriginal) => {
  const actual = await importOriginal<ComputerApiModule>();
  return {
    ...actual,
    captureComputerAppshot: captureComputerAppshotMock,
    previewResearchDraft: previewResearchDraftMock,
    previewDesktopFileDraft: previewDesktopDraftMock,
    previewComputerUseRoute: routeDesktopMock,
  };
});

vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({
    models: modelCatalog.current,
  }),
}));

vi.mock("@/core/plugins/hooks", () => ({
  usePlugins: (options?: { enabled?: boolean }) => {
    capabilityCatalog.pluginOptions.push(options);
    return {
      plugins: capabilityCatalog.plugins,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/core/skills/hooks", () => ({
  useSkills: (options?: { enabled?: boolean }) => {
    capabilityCatalog.skillOptions.push(options);
    return {
      skills: capabilityCatalog.skills,
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    isLoading: false,
    authStatus: { enabled: false, allow_registration: false },
    user: null,
    isAuthenticated: false,
    login: vi.fn(),
    smsLogin: vi.fn(),
    guestLogin: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("./evolution-indicator", () => ({
  EvolutionIndicator: () => null,
}));

vi.mock("./file-activity-indicator", () => ({
  FileActivityIndicator: () => null,
}));

vi.mock("./preview-refresh-indicator", () => ({
  PreviewRefreshIndicator: () => null,
}));

beforeEach(() =>
  setupChatInputBoxBeforeEach({
    modelCatalog,
    uploadFilesMock,
    uploadWithProgressMock,
    captureComputerAppshotMock,
    capabilityCatalog,
  }),
);

it("keeps desktop workspace controls below the editor and preserves their actions", () => {
  const pick = vi.fn();
  renderWithProviders(
    <DesktopShellContext.Provider value={true}>
      <ChatInputBox
        threadId="desktop-context"
        workspaceControl={<button onClick={pick}>Choose workspace</button>}
      />
    </DesktopShellContext.Provider>,
  );
  const composer = screen.getByTestId("chat-composer");
  expect(within(composer).queryByTestId("chat-status-strip")).toBeNull();
  expect(composer.nextElementSibling).toBe(
    screen.getByTestId("chat-status-strip"),
  );
  expect(
    screen.getAllByRole("button", { name: "Choose workspace" }),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Choose workspace" }));
  expect(pick).toHaveBeenCalledOnce();
});
it("resumes an interrupted task directly from the empty composer", () => {
  const resume = vi.fn();
  const submit = vi.fn();
  renderWithProviders(
    <ChatInputBox
      mode="react"
      threadId="resume-test"
      onResume={resume}
      onSubmit={submit}
    />,
  );
  fireEvent.click(screen.getByTestId("chat-resume-button"));
  expect(resume).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
});
it("keeps normal draft submission when a resumable task has typed input", () => {
  renderWithProviders(
    <ChatInputBox
      mode="react"
      threadId="resume-draft"
      defaultValue="new direction"
      onResume={vi.fn()}
    />,
  );
  expect(screen.queryByTestId("chat-resume-button")).toBeNull();
  expect(screen.getByTestId("chat-send-button")).toBeInTheDocument();
});

it("keeps the plus entry visually lightweight when focused", () => {
  renderWithProviders(<ChatInputBox mode="react" threadId="thread-plus" />);

  expect(screen.getByTestId("chat-tools-trigger")).toHaveClass(
    "focus-visible:outline-none",
    // Lightweight, but keyboard focus still needs a visible core ring.
    "focus-visible:ring-2",
    "focus-visible:ring-ring/30",
  );
});

it("keeps an accepted mode suggestion reflected in the status strip", async () => {
  window.localStorage.setItem(
    "echo:modeOverride",
    JSON.stringify({ "/workspace/mode-suggestion": { mode: "develop" } }),
  );
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/agent-modes/detect")) {
        return new Response(
          JSON.stringify({
            recommended_mode: "coder",
            confidence: 0.9,
            reason: "test",
            signals: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ modes: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

  function Harness() {
    const [projectMode, setProjectMode] = useState<AgentModeName>("develop");
    return (
      <ChatInputBox
        mode="code"
        threadId="thread-mode-suggestion"
        workDir="/workspace/mode-suggestion"
        showWorkDirSelector
        projectAgentMode={projectMode}
        onProjectAgentModeChange={setProjectMode}
        modeIntentSuggestion={{ mode: "uxui", label: "Design" }}
        onAcceptModeIntent={async (next) => setProjectMode(next)}
      />
    );
  }

  const user = userEvent.setup();
  renderWithProviders(<Harness />);
  await user.click(screen.getByTestId("mode-intent-accept"));

  await waitFor(() =>
    expect(screen.getByTestId("chat-status-strip")).toHaveTextContent(
      /Design|设计|UX\/UI/,
    ),
  );
  fetchSpy.mockRestore();
});

describe("web research in the composer", () => {
  const goal = "https://manual.example/ 找到“钢笔工具”并核对标题";
  const plan = {
    ok: true,
    executed: false,
    scope: "reading",
    count: 0,
    topics: ["钢笔工具"],
    hosts: ["manual.example"],
    model_calls: 1,
    duration_ms: 800,
    can_report: true,
    task: "https://manual.example/ 为“钢笔工具”找一页，核对标题并保留来源。",
  };
  beforeEach(() => {
    previewResearchDraftMock.mockReset().mockResolvedValue(plan);
  });
  async function review() {
    const menu = await openToolsMenu();
    await userEvent.click(within(menu).getByTestId("chat-plan-web-research"));
    return screen.findByLabelText("调研目标");
  }

  it.each(["site", "page"] as const)(
    "previews the first rows in the original order for a single %s heading",
    async (area) => {
      const isSite = area === "site";
      const example =
        "https://softwaresolutions.net/reference/ 帮我在站内找带“Width x height (in)”这一列的表，按原顺序给我前五行，所有列都保留。";
      const raw = isSite ? example : example.replace("在站内", "在本页");
      const task = `https://softwaresolutions.net/reference/ 在${isSite ? "站内" : "本页"}找到一张包含“Width x height (in)”列的数据表，取前 5 行，保留全部列。`;
      previewResearchDraftMock.mockResolvedValueOnce({
        ...plan,
        task,
        scope: "table_rows",
        area,
        heading: "Width x height (in)",
        order: "first",
        count: 5,
        hosts: ["softwaresolutions.net"],
      });
      const send = vi.fn();
      renderWithProviders(
        <ChatInputBox allowAgentModes threadId="row-plan" onSubmit={send} />,
      );
      const box = await review();
      await userEvent.click(screen.getByRole("button", { name: "按列找表" }));
      expect(box).toHaveValue(example);
      expect(previewResearchDraftMock).not.toHaveBeenCalled();
      if (!isSite) fireEvent.change(box, { target: { value: raw } });
      expect(
        screen.getByRole("checkbox", { name: "让 Echo 选指标" }),
      ).not.toBeChecked();
      await userEvent.click(screen.getByText("拟定调研计划"));
      expect(await screen.findByText(task, { selector: "p" })).toBeVisible();
      const steps = screen.getByRole("list", { name: "拟定步骤" });
      expect(steps).toHaveTextContent(
        isSite ? "最多跟随 4 个链接" : "只在当前页",
      );
      expect(steps).toHaveTextContent("Width x height (in)");
      expect(steps).toHaveTextContent(
        "按网页原顺序取前 5 行，保留全部列和来源",
      );
      expect(steps).not.toHaveTextContent(/从低到高|从高到低|排名/);
      await userEvent.click(screen.getByText("填入输入框"));
      expect(textarea()).toHaveValue(task);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "previews the first rows with both headings on one table (across sections %s)",
    async (across) => {
      const example =
        "https://cosmoszoom.com/ 在站内找同时包含“Planet”和“Diameter (miles)”两列的数据表，按原顺序给我前三行，保留所有列。";
      const raw = across ? example.replace("在站内", "在本站跨目录") : example;
      const normal =
        "https://cosmoszoom.com/ 在站内找到一张同时包含“Planet”和“Diameter (miles)”两列的数据表，取前 3 行，保留全部列。";
      const task = across ? normal.replace("在站内", "在本站跨目录") : normal;
      previewResearchDraftMock.mockResolvedValueOnce({
        ...plan,
        task,
        scope: "table_rows",
        area: "site",
        heading: "Planet",
        ...(across ? { across_sections: true } : {}),
        other_heading: "Diameter (miles)",
        order: "first",
        count: 3,
        hosts: ["cosmoszoom.com"],
      });
      const send = vi.fn();
      renderWithProviders(
        <ChatInputBox
          allowAgentModes
          threadId="both-headers"
          onSubmit={send}
        />,
      );
      const box = await review();
      await userEvent.click(screen.getByRole("button", { name: "双列找表" }));
      expect(box).toHaveValue(example);
      expect(previewResearchDraftMock).not.toHaveBeenCalled();
      if (across) fireEvent.change(box, { target: { value: raw } });
      await userEvent.click(screen.getByText("拟定调研计划"));
      expect(await screen.findByText(task, { selector: "p" })).toBeVisible();
      const steps = screen.getByRole("list", { name: "拟定步骤" });
      expect(steps).toHaveTextContent(
        across ? "在同一网站跨目录" : "在入口目录内",
      );
      expect(steps).toHaveTextContent("最多跟随 4 个链接");
      expect(steps).toHaveTextContent(
        "同时含「Planet」和「Diameter (miles)」两列",
      );
      expect(steps).toHaveTextContent(
        "按网页原顺序取前 3 行，保留全部列和来源",
      );
      await userEvent.click(screen.getByText("填入输入框"));
      expect(textarea()).toHaveValue(task);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it("keeps both units and the explicit section scope in the example", async () => {
    const task =
      "https://sahahesap.com/en/tables/ 在本站跨目录找到一张同时包含“T temperature °C”和“μ dynamic viscosity mPa·s”两列的数据表，取前 3 行，保留全部列。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "table_rows",
      area: "site",
      heading: "T temperature °C",
      other_heading: "μ dynamic viscosity mPa·s",
      across_sections: true,
      order: "first",
      count: 3,
      hosts: ["sahahesap.com"],
    });
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="wide-table" onSubmit={send} />,
    );
    const box = await review();
    await userEvent.click(screen.getByRole("button", { name: "跨目录找表" }));
    expect(box).toHaveValue(task);
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("在同一网站跨目录");
    expect(steps).toHaveTextContent(
      "同时含「T temperature °C」和「μ dynamic viscosity mPa·s」两列",
    );
    await userEvent.click(screen.getByText("填入输入框"));
    expect(textarea()).toHaveValue(task);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps model tables as a separate scope in the preview", async () => {
    const task =
      "https://www.ricoh-imaging.com.cn/china/products/binoculars/s-series/spec.html 合并本页全部型号对照表，我希望实际视场更大，帮我选 3 款型号，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "model_tables",
      entity: "型号",
      hosts: ["www.ricoh-imaging.com.cn"],
      objective: "我希望实际视场更大",
      measure: "实际视场",
      order: "highest",
      count: 3,
      model_calls: 1,
    });
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="model-plan" onSubmit={send} />,
    );
    await review();
    await userEvent.click(screen.getByRole("button", { name: "多表选型" }));
    expect(screen.getByLabelText("调研目标")).toHaveValue(task);
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(
      await screen.findByText(task, { selector: "p" }),
    ).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("合并本页全部型号对照表，挑选 3 项");
    expect(steps).toHaveTextContent("参数顺序不同或型号重复时暂停");
    expect(steps).not.toHaveTextContent("尝试识别成组卡片");
    expect(send).not.toHaveBeenCalled();
  });

  it("limits the plan to the displayed cards and leaves navigation disabled", async () => {
    const raw =
      "https://catalog.example.org/ 只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？";
    const task =
      "https://catalog.example.org/ 只比较本页显示的卡片，我想搭载更多乘客，帮我选 3 艘渡轮，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "cards",
      inferred_purpose: true,
      entity: "渡轮",
      hosts: ["catalog.example.org"],
      objective: "我想搭载更多乘客",
      measure: "载客量",
      order: "highest",
      count: 3,
      model_calls: 2,
    });
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="card-plan" onSubmit={send} />,
    );
    fireEvent.change(textarea(), { target: { value: raw } });
    await review();
    await userEvent.click(
      screen.getByRole("checkbox", { name: "让 Echo 选指标" }),
    );
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("只从本页已显示的卡片中挑选 3 项");
    expect(steps).toHaveTextContent("不会打开卡片、翻页或加载更多");
    expect(send).not.toHaveBeenCalled();
  });

  it("prefills the card example without visiting the site or starting a task", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="card-example" onSubmit={send} />,
    );
    const input = await review();
    await userEvent.click(screen.getByRole("button", { name: "卡片推荐" }));
    expect(input).toHaveValue(
      "https://www.ferryscanner.com/en/ferry-vessels 只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？",
    );
    const infer = screen.getByRole("checkbox", { name: "让 Echo 选指标" });
    expect(infer).toBeChecked();
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "单页排名" }));
    expect(infer).not.toBeChecked();
    expect(send).not.toHaveBeenCalled();
  });

  it("separates the page count from the number of picks in a draft", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="pages-pick" onSubmit={send} />,
    );
    const input = await review();
    await userEvent.click(screen.getByRole("button", { name: "跨页推荐" }));
    const raw = (input as HTMLTextAreaElement).value;
    expect(raw).toBe(
      "https://www.scrapethissite.com/pages/ 在站内，比较前 3 页，只看年份为“1992”且负场少于 35 的记录，我更看重赢球次数，你推荐哪 3 支球队？",
    );
    const task =
      'https://www.scrapethissite.com/pages/ 在站内，比较前 3 页，只考虑"年份" = "1992" 且 "负场" < 35，我更看重赢球次数，帮我选 2 支球队，指标你来定。';
    await userEvent.clear(input);
    await userEvent.type(input, raw.replace("3 支球队", "2 支球队"));
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "site",
      inferred_purpose: true,
      entity: "球队",
      hosts: ["www.scrapethissite.com"],
      bounds: [
        ["年份", "=", "1992"],
        ["负场", "<", "35"],
      ],
      objective: "我更看重赢球次数",
      measure: "Wins",
      order: "highest",
      pages: 3,
      count: 2,
      model_calls: 2,
    });
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(
      raw.replace("3 支球队", "2 支球队"),
      true,
    );
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("在站内挑选 2 项");
    expect(steps).toHaveTextContent("逐页核对前 3 页的页码和表头");
    expect(steps).not.toHaveTextContent("只看当前页");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps both the directory scope and the literal filter when drafting", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="directory-pick"
        onSubmit={send}
      />,
    );
    const input = await review();
    await userEvent.click(screen.getByRole("button", { name: "站内筛选" }));
    const raw = (input as HTMLTextAreaElement).value;
    expect(raw).toBe(
      "https://telescopesetup.com/ 在站内，只看类型为“Schmidt-Cassegrain”的记录，我希望携带时更轻，你推荐哪 3 款望远镜？",
    );
    const task =
      'https://telescopesetup.com/ 在站内，只考虑"类型" = "Schmidt-Cassegrain"，我希望携带时更轻，帮我选 3 款望远镜，指标你来定。';
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "site",
      inferred_purpose: true,
      entity: "望远镜",
      hosts: ["telescopesetup.com"],
      bounds: [["类型", "=", "Schmidt-Cassegrain"]],
      objective: "我希望携带时更轻",
      measure: "Weight",
      order: "lowest",
      count: 3,
      model_calls: 2,
    });
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(raw, true);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("只保留类型为“Schmidt-Cassegrain”的记录");
    expect(steps).toHaveTextContent("在站内挑选 3 项");
    expect(steps).toHaveTextContent("最多跟随 4 个站内链接找表");
    expect(steps).not.toHaveTextContent("只看当前页");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the filter visible when drafting a spoken recommendation", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="filtered-pick" onSubmit={send} />,
    );
    const input = await review();
    await userEvent.click(screen.getByRole("button", { name: "带条件推荐" }));
    const raw = (input as HTMLTextAreaElement).value;
    expect(raw).toContain("只看大洲为“EU”的记录");
    const task =
      'https://www.geonames.org/countries/ 只考虑"大洲" = "EU"，我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。';
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "page",
      inferred_purpose: true,
      entity: "国家",
      hosts: ["www.geonames.org"],
      bounds: [["大洲", "=", "EU"]],
      objective: "我想让宣传覆盖更多居民",
      measure: "Population",
      order: "highest",
      count: 4,
      model_calls: 2,
    });
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(raw, true);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("只保留大洲为“EU”的记录");
    expect(steps).toHaveTextContent("从本页挑选 4 项");
    expect(steps).toHaveTextContent("尝试识别成组卡片");
    expect(
      screen.getByText("请核对筛选条件、用途和数量再发送。"),
    ).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("previews explicit discovery from two roots without switching either site or sending", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="site-pair-preview"
        onSubmit={send}
      />,
    );
    const input = await review();
    await userEvent.click(screen.getByRole("button", { name: "两站找表" }));
    const raw = (input as HTMLTextAreaElement).value;
    const roots = "https://visittokyoguide.com/ https://visitlisbonguide.com/";
    expect(raw).toContain(roots + " 在两个站内分别找表对比");
    const task =
      roots +
      " 分别在两个站内找表，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "pair",
      inferred_purpose: true,
      explore_sites: true,
      entity: "月份",
      hosts: ["visittokyoguide.com", "visitlisbonguide.com"],
      sections: ["", ""],
      can_peer_lookup: true,
      objective: "想尽量少碰到雨天",
      measure: "Rainy days",
      order: "lowest",
      count: 3,
      model_calls: 2,
    });
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(raw, true);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("从两站分别选出 3 项");
    expect(steps).toHaveTextContent("每站最多跟随 4 个站内链接");
    expect(steps).not.toHaveTextContent("从两页");
    await userEvent.click(
      screen.getByRole("checkbox", { name: "补查另一表的完整排名" }),
    );
    expect(
      screen.getByText(task + "补查入选项在另一张完整表中的名次和原值。"),
    ).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("binds each address and count in a conversational comparison without sending it", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="pair-spoken-draft"
        onSubmit={send}
      />,
    );
    const input = await review();
    expect(
      screen.getByRole("group", { name: "调研目标示例" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "两站口语推荐" }));
    const raw = (input as HTMLTextAreaElement).value;
    expect(raw).toContain("每站推荐 3 个月份");
    expect(
      screen.getByRole("checkbox", { name: "让 Echo 选指标" }),
    ).toBeChecked();
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
    const task =
      raw.split(" ").slice(0, 2).join(" ") +
      " 分别在两个页面，我想少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "pair",
      inferred_purpose: true,
      entity: "月份",
      hosts: ["visittokyoguide.com", "visitlisbonguide.com"],
      sections: ["", ""],
      rank_gap: false,
      can_peer_lookup: true,
      objective: "我想少碰到雨天",
      measure: "Rainy days",
      order: "lowest",
      count: 3,
      model_calls: 2,
    });
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(raw, true);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    for (const piece of [
      "A · visittokyoguide.com",
      "B · visitlisbonguide.com",
      "Rainy days",
      "分别选出 3 项",
      "分站选表",
    ]) {
      expect(steps).toHaveTextContent(piece);
    }
    const check = screen.getByRole("checkbox", {
      name: "补查另一表的完整排名",
    });
    expect(check).not.toBeChecked();
    await userEvent.click(check);
    expect(
      screen.getByText(task + "补查入选项在另一张完整表中的名次和原值。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(task)).toBeNull();
    await userEvent.click(check);
    expect(screen.getByText(task)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it("proposes a criterion for a conversational question only on request", async () => {
    const raw = "https://test.example/ 希望能容纳更多球迷，推荐 3 座球场。";
    const rewritten =
      "https://test.example/ 希望能容纳更多球迷，帮我选 3 座球场，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task: rewritten,
      scope: "shortlist",
      inferred_purpose: true,
      entity: "球场",
      objective: "希望能容纳更多球迷",
      area: "page",
      measure: "Capacity",
      order: "highest",
      count: 3,
      model_calls: 2,
    });
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="spoken-draft" onSubmit={send} />,
    );
    fireEvent.change(textarea(), { target: { value: raw } });
    const input = await review();
    const mode = screen.getByRole("checkbox", { name: "让 Echo 选指标" });
    expect(mode).not.toBeChecked();
    await userEvent.click(mode);
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("拟定调研计划"));
    expect(await screen.findByText(rewritten)).toBeInTheDocument();
    expect(previewResearchDraftMock).toHaveBeenCalledWith(raw, true);
    expect(input).toHaveValue(raw);
    expect(screen.getByRole("list", { name: "拟定步骤" })).toHaveTextContent(
      "Capacity",
    );
    await userEvent.click(mode);
    expect(screen.queryByText(rewritten)).toBeNull();
    expect(input).toHaveValue(raw);
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps an explicitly named section visible in the recommendation preview", async () => {
    const title = "西区场馆";
    const goal =
      "https://test.example/ 在本页的“西区场馆”部分，希望能容纳更多球迷，推荐 3 座球场。";
    const task =
      "https://test.example/ 在本页的“西区场馆”部分，希望能容纳更多球迷，帮我选 3 座球场，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      inferred_purpose: true,
      section: title,
      entity: "球场",
      objective: "希望能容纳更多球迷",
      area: "page",
      measure: "Capacity",
      order: "highest",
      count: 3,
      model_calls: 2,
    });
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="section-draft" onSubmit={send} />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    const input = await review();
    await userEvent.click(
      screen.getByRole("checkbox", { name: "让 Echo 选指标" }),
    );
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("从本页「西区场馆」部分挑选 3 项");
    expect(steps).not.toHaveTextContent("在站内挑选");
    expect(input).toHaveValue(goal);
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the user's goal while expanding and closing examples", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-examples" />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    const input = await review();
    expect(screen.queryByRole("group", { name: "调研目标示例" })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "查看示例", expanded: false }),
    );
    expect(
      screen.getByRole("group", { name: "调研目标示例" }),
    ).toHaveTextContent("站内自主挑选");
    expect(input).toHaveValue(goal);
    await userEvent.click(
      screen.getByRole("button", { name: "收起示例", expanded: true }),
    );
    expect(screen.queryByRole("group", { name: "调研目标示例" })).toBeNull();
    expect(input).toHaveValue(goal);
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
  });

  it("shows examples for a blank request and frees the space for a preview", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-examples-empty" />,
    );
    const input = await review();
    expect(input).toHaveValue("");
    expect(
      screen.getByRole("group", { name: "调研目标示例" }),
    ).toBeInTheDocument();
    fireEvent.change(input, { target: { value: goal } });
    await userEvent.click(screen.getByRole("button", { name: "拟定调研计划" }));
    await screen.findByRole("list", { name: "拟定步骤" });
    expect(screen.getByRole("button", { name: "查看示例" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(input).toHaveValue(goal);
    expect(previewResearchDraftMock).toHaveBeenCalledOnce();
  });

  it("previews only on request and can restore the exact unsent draft", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-review"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    expect(await review()).toHaveValue(goal);
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "拟定调研计划" }));
    expect(previewResearchDraftMock).toHaveBeenCalledWith(goal);
    await userEvent.click(await screen.findByText("替换输入框原文"));
    expect(textarea()).toHaveValue(plan.task);
    await userEvent.click(screen.getByText("恢复原文"));
    expect(textarea()).toHaveValue(goal);
    expect(screen.queryByText("恢复原文")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it("describes a proposed criterion while preserving the delegated purpose", async () => {
    const task =
      "https://manual.example/ 想少花时间赶路，帮我选 3 条路线，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "page",
      count: 3,
      entity: "路线",
      objective: "想少花时间赶路",
      measure: "Duration",
      order: "lowest",
    });
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-shortlist"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: task } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("想少花时间赶路");
    expect(steps).toHaveTextContent(
      "初步建议比较「路线」的 Duration，从低到高排列。",
    );
    expect(steps).toHaveTextContent("发送后按原目标重新选指标");
    expect(textarea()).toHaveValue(task);
    expect(submit).not.toHaveBeenCalled();
  });

  it("keeps each site and section in the delegated comparison and does not submit a draft", async () => {
    const task =
      "https://one.example/ https://two.example/ 分别在两个页面，第一站只看“资料甲”，第二站只看“资料乙”，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。找出名次差最大的同名项，保留所有并列项。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "pair",
      hosts: ["one.example", "two.example"],
      sections: ["资料甲", "资料乙"],
      count: 3,
      entity: "月份",
      objective: "想尽量少碰到雨天",
      measure: "Rainy days",
      order: "lowest",
      rank_gap: true,
    });
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-comparison-choice"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: task } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    const items = within(steps).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("从两页分别选出 3 项");
    expect(items[1]).toHaveTextContent("A · one.example · 资料甲");
    expect(items[2]).toHaveTextContent("B · two.example · 资料乙");
    expect(items[3]).toHaveTextContent("口径或排序方向不同会暂停");
    expect(items[4]).toHaveTextContent("所有并列项");
    expect(steps).toHaveTextContent("Rainy days，从低到高");
    expect(textarea()).toHaveValue(task);
    expect(submit).not.toHaveBeenCalled();
  });

  it("shows hard filters before a delegated metric without changing or sending them", async () => {
    const task =
      "https://manual.example/ 只看地区为“North”且票价不高于 25，想少花时间赶路，帮我选 2 条路线，指标你来定。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "shortlist",
      area: "page",
      bounds: [
        ["地区", "=", "North"],
        ["票价", "<=", "25"],
      ],
      count: 2,
      entity: "路线",
      objective: "想少花时间赶路",
      measure: "Duration",
      order: "lowest",
    });
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-bounded-shortlist"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: task } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    const items = within(steps).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent(
      "只保留地区为“North” 且 票价 <= 25的记录。",
    );
    expect(items[2]).toHaveTextContent("Duration，从低到高");
    expect(textarea()).toHaveValue(task);
    expect(submit).not.toHaveBeenCalled();
  });

  it("shows all requested constraints before ranking and preserves literal text in the draft", async () => {
    const task =
      "https://manual.example/ 只看大洲为“EU”且面积大于 100 的记录，找出人口最多的 4 个国家。";
    previewResearchDraftMock.mockResolvedValueOnce({
      ...plan,
      task,
      scope: "page",
      bounds: [
        ["大洲", "=", "EU"],
        ["面积", ">", "100"],
      ],
      count: 4,
      order: "highest",
      entity: "国家",
      measure: "人口",
      reduction: "",
      rank_gap: false,
    });
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-bounds"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: task } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    const steps = await screen.findByRole("list", { name: "拟定步骤" });
    const items = within(steps).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent(
      "只保留大洲为“EU” 且 面积 > 100的记录。",
    );
    expect(items[2]).toHaveTextContent("比较国家的人口。从高到低取前 4 项。");
    expect(submit).not.toHaveBeenCalled();
  });

  it("drops undo once the inserted plan is changed", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-edits" />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    await userEvent.click(await screen.findByText("替换输入框原文"));
    fireEvent.change(textarea(), { target: { value: "My changes" } });
    expect(screen.queryByText("恢复原文")).toBeNull();
    expect(textarea()).toHaveValue("My changes");
  });

  it("closes on thread change and discards a late plan", async () => {
    let finish!: (value: typeof plan) => void;
    previewResearchDraftMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { rerender } = renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-previous" />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    await review();
    await userEvent.click(screen.getByText("拟定调研计划"));
    rerender(<ChatInputBox allowAgentModes threadId="research-current" />);
    expect(screen.queryByLabelText("调研目标")).toBeNull();
    fireEvent.change(textarea(), { target: { value: "Unrelated question" } });
    await act(async () => finish(plan));
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(textarea()).toHaveValue("Unrelated question");
  });

  it("cancels without touching either the draft or the model", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-cancel" />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    fireEvent.change(await review(), { target: { value: "Another idea" } });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByLabelText("调研目标")).toBeNull();
    expect(textarea()).toHaveValue(goal);
    expect(previewResearchDraftMock).not.toHaveBeenCalled();
  });

  it("hides the planner in group threads", async () => {
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="research-group"
        isGroupConversation
      />,
    );
    const menu = await openToolsMenu();
    expect(within(menu).queryByTestId("chat-plan-web-research")).toBeNull();
    expect(within(menu).queryByTestId("chat-plan-desktop")).toBeNull();
    expect(within(menu).queryByTestId("chat-plan-form")).toBeNull();
  });
  it.each([
    { projectAgentMode: "uxui" as const },
    { executionEngine: "codex" as const },
    { allowAgentModes: false },
    { draftStorageKey: "team:shared" },
  ])("does not offer an incompatible destination %j", async (props) => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="research-scope" {...props} />,
    );
    const menu = await openToolsMenu();
    expect(within(menu).queryByTestId("chat-plan-web-research")).toBeNull();
    expect(within(menu).queryByTestId("chat-plan-desktop")).toBeNull();
    expect(within(menu).queryByTestId("chat-plan-form")).toBeNull();
  });
});

describe("linked forms in the composer", () => {
  const url = "https://forms.example.test/query";
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  async function openForm() {
    const menu = await openToolsMenu();
    await userEvent.click(within(menu).getByTestId("chat-plan-form"));
    await screen.findByLabelText("表单网址");
  }
  async function complete(download = false) {
    change("表单网址", url);
    change("字段名 1", "City");
    change("字段值 1", "North Shore");
    change("字段名 2", "Group");
    change("字段值 2", "003");
    change("提交按钮原名", "Apply");
    if (download) {
      change("如何确认结果", "file");
      change("新文件名", "selection.csv");
      change("完整列名，按顺序用逗号分隔", "City， Group");
    } else change("预期提示原文", "Recorded");
  }
  it("keeps the live English draft scoped to the current dialog", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="form-en" onSubmit={vi.fn()} />,
      { locale: "en-US" },
    );
    const menu = await openToolsMenu();
    await userEvent.click(within(menu).getByTestId("chat-plan-form"));
    expect(await screen.findByLabelText("Form URL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review form" })).toBeDisabled();
    await userEvent.click(screen.getByText("Cancel"));
    expect(textarea()).toHaveValue("");
  });
  it("allows one reviewed set of literal fields, never sends, and can restore the original", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="form-plan" onSubmit={send} />,
      { locale: "zh-CN" },
    );
    fireEvent.change(textarea(), { target: { value: url } });
    await openForm();
    expect(screen.getByLabelText("表单网址")).toHaveValue(url);
    await complete();
    await userEvent.click(screen.getByText("添加字段"));
    change("字段名 3", "Include totals");
    change("填写方式 3", "unchecked");
    expect(screen.queryByLabelText("字段值 3")).toBeNull();
    await userEvent.click(screen.getByText("核对填写内容"));
    expect(screen.getByText("不勾选")).toBeInTheDocument();
    const put = () => screen.getByRole("button", { name: "放入输入框" });
    const agree = () =>
      screen.getByRole("checkbox", { name: /按以上内容提交一次/ });
    expect(put()).toBeDisabled();
    await userEvent.click(agree());
    await userEvent.click(screen.getByText("修改"));
    change("字段值 2", "004");
    await userEvent.click(screen.getByText("核对填写内容"));
    expect(agree()).not.toBeChecked();
    await userEvent.click(agree());
    await userEvent.click(put());
    const [header, ...lines] = textarea().value.split("\n");
    expect(header).toBe("在浏览器中按依赖填写以下表单，只提交一次。");
    expect(JSON.parse(lines.join("\n"))).toEqual({
      url,
      fields: { City: "North Shore", Group: "004", "Include totals": false },
      submit: "Apply",
      expected: {
        kind: "text",
        selector: 'output, [role="status"], [role="alert"]',
        equals: "Recorded",
      },
    });
    expect(send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("恢复原文"));
    expect(textarea()).toHaveValue(url);
    expect(send).not.toHaveBeenCalled();
  });
  it("checks names, credentials and download columns before building the task", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="form-csv" onSubmit={send} />,
      { locale: "zh-CN" },
    );
    await openForm();
    const check = () => screen.getByRole("button", { name: "核对填写内容" });
    expect(check()).toBeDisabled();
    await complete(true);
    expect(check()).toBeEnabled();
    for (const [label, value, correct] of [
      ["表单网址", "https://me@forms.example.test/query", url],
      ["字段名 1", "Group", "City"],
      ["字段名 2", "支付密码", "Group"],
      ["字段名 1", "City\u200b", "City"],
      ["字段值 1", "true ", "North Shore"],
      ["新文件名", "../summary.csv", "summary.csv"],
      ["完整列名，按顺序用逗号分隔", "City,City", "City, Group"],
    ] as const) {
      change(label, value);
      expect(check()).toBeDisabled();
      change(label, correct);
      expect(check()).toBeEnabled();
    }
    await userEvent.click(check());
    await userEvent.click(
      screen.getByRole("checkbox", { name: /按以上内容提交一次/ }),
    );
    await userEvent.click(screen.getByText("放入输入框"));
    const task = JSON.parse(
      textarea().value.slice(textarea().value.indexOf("\n")),
    );
    expect(task.expected).toEqual({
      kind: "file",
      path: "summary.csv",
      columns: ["City", "Group"],
      min_rows: 1,
    });
    expect(send).not.toHaveBeenCalled();
  });
  it("discards the review on cancellation without copying fields on reopen", async () => {
    const send = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="form-close" onSubmit={send} />,
      { locale: "zh-CN" },
    );
    fireEvent.change(textarea(), { target: { value: "保留原文" } });
    await openForm();
    await complete();
    await userEvent.click(screen.getByText("核对填写内容"));
    await userEvent.click(
      screen.getByRole("checkbox", { name: /按以上内容提交一次/ }),
    );
    await userEvent.keyboard("{Escape}");
    await openForm();
    expect(screen.getByLabelText("字段值 1")).toHaveValue("");
    expect(screen.getByLabelText("表单网址")).toHaveValue("");
    await userEvent.click(screen.getByText("取消"));
    expect(textarea()).toHaveValue("保留原文");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("desktop planning in the composer", () => {
  const goal = "准备华南 CSV，生成 DOCX 简报，再把简报导出成 PDF。";
  const draft = {
    ok: true,
    executed: false,
    model_calls: 3,
    duration_ms: 1150,
    reordered: false,
    steps: [
      { file: "华南.csv", requires: [] },
      { file: "简报.docx", requires: [1] },
      { file: "简报.pdf", requires: [2] },
    ],
  };
  const task = [
    "在已打开的 Windows 窗口中创建下列文件：华南.csv、简报.docx、简报.pdf。",
    "使用窗口「数据工坊」负责 CSV，「简报编辑器」负责 DOCX 和 PDF。",
    goal,
    "简报.docx 依赖 华南.csv。",
    "简报.pdf 依赖 简报.docx。",
  ].join("\n");
  beforeEach(() => {
    previewDesktopDraftMock.mockReset().mockResolvedValue(draft);
    routeDesktopMock.mockReset().mockImplementation(async (text: string) => ({
      goal: text,
      ok: true,
      preferred_tools: ["computer_use_loop"],
      desktop_outputs: 3,
    }));
  });

  async function openDraft() {
    const menu = await openToolsMenu();
    await userEvent.click(within(menu).getByTestId("chat-plan-desktop"));
    return screen.findByLabelText("交付目标");
  }
  function title(format: string, text: string) {
    fireEvent.change(screen.getByLabelText(format + " 窗口标题"), {
      target: { value: text },
    });
  }
  async function assign() {
    fireEvent.change(textarea(), { target: { value: goal } });
    expect(await openDraft()).toHaveValue(goal);
    expect(previewDesktopDraftMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("拟定文件计划"));
    expect(await screen.findByText("计划生成 3 份文件")).toBeVisible();
    expect(previewDesktopDraftMock).toHaveBeenCalledWith(goal);
    await userEvent.click(screen.getByRole("button", { name: "分配窗口" }));
    title("CSV", "数据工坊");
    title("PDF", "简报编辑器");
    title("DOCX", "简报编辑器");
    expect(routeDesktopMock).not.toHaveBeenCalled();
  }
  it("previews just the permitted inspection titles and rejects a stale or partial scope", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="survey" onSubmit={submit} />,
    );
    await assign();
    const toggle = screen.getByRole("checkbox", {
      name: "让 Echo 识别窗口分工",
    });
    await userEvent.click(toggle);
    expect(screen.queryByLabelText("CSV 窗口标题")).toBeNull();
    const update = (value: string) =>
      fireEvent.change(screen.getByLabelText("允许检查的窗口"), {
        target: { value },
      });
    for (const value of [
      "A1",
      "南区\n南区",
      "北仓\nX:/x",
      "南区\n北仓\nCOM1\n西区\n南楼\n北楼\n东区\n西楼\n外库",
    ]) {
      update(value);
      expect(screen.getByText("核对任务")).toBeDisabled();
      expect(screen.queryByLabelText("复制桌面任务")).toBeNull();
    }
    const names = ["蓝庭 3", "青禾 17"];
    update(names.join("\n"));
    const target = task.replace(
      "使用窗口「数据工坊」负责 CSV，「简报编辑器」负责 DOCX 和 PDF。",
      "在以下窗口逐一查看导出按钮，由 Echo 分配文件：「蓝庭 3」、「青禾 17」。",
    );
    expect(screen.getByLabelText("桌面任务原文").textContent).toBe(target);
    for (const rooms of [
      undefined,
      names.slice(0, 1),
      [...names].reverse(),
      [...names, "其他窗口"],
      names,
    ]) {
      routeDesktopMock.mockResolvedValueOnce({
        ok: true,
        goal: target,
        preferred_tools: ["computer_use_loop"],
        desktop_outputs: 3,
        desktop_inspection_windows: rooms,
      });
      await userEvent.click(screen.getByText("核对任务"));
      expect(routeDesktopMock).toHaveBeenCalledWith(target);
      if (rooms !== names)
        expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
    }
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    update("蓝庭 3\n其他窗口");
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByLabelText("桌面任务原文").textContent).toBe(task);
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
  it("binds sorted review points and requires an identical route preview", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="milestones" onSubmit={submit} />,
    );
    await assign();
    await userEvent.click(screen.getByText("分段暂停"));
    const group = within(screen.getByRole("group", { name: "暂停位置" }));
    const first = group.getByRole("button", {
      name: "核验完第 1 份文件后暂停",
    });
    const second = group.getByRole("button", {
      name: "核验完第 2 份文件后暂停",
    });
    expect(first).toHaveAttribute("aria-pressed", "false");
    expect(group.queryByRole("button", { name: /第 3 份/ })).toBeNull();
    await userEvent.click(second);
    await userEvent.click(first);
    expect(screen.getByText("第 1、2 份后")).toBeVisible();
    const expected = task + "\n核验完第 1、2 份文件后暂停，等我说继续。";
    expect(screen.getByLabelText("桌面任务原文").textContent).toBe(expected);
    const receipt = {
      goal: expected,
      ok: true,
      desktop_outputs: 3,
      preferred_tools: ["computer_use_loop"],
    };
    for (const desktop_pause_after of [undefined, [1], [2, 1], [1, 2, 3]]) {
      routeDesktopMock.mockResolvedValueOnce({
        ...receipt,
        desktop_pause_after,
      });
      await userEvent.click(screen.getByText("核对任务"));
      expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
      expect(screen.queryByText("替换输入框原文")).toBeNull();
    }
    routeDesktopMock.mockResolvedValueOnce({
      ...receipt,
      desktop_pause_after: [1, 2],
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    await userEvent.click(first);
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    await userEvent.click(second);
    expect(screen.getByLabelText("桌面任务原文").textContent).toBe(task);
    expect(submit).not.toHaveBeenCalled();
  });
  it("shows the exact scoped text before replacing the unsent message and keeps undo", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="file-draft" onSubmit={submit} />,
    );
    await assign();
    expect(screen.getByLabelText("桌面任务原文").textContent).toBe(task);
    await userEvent.click(screen.getByText("核对任务"));
    expect(routeDesktopMock).toHaveBeenCalledWith(task);
    expect(routeDesktopMock).toHaveBeenCalledTimes(1);
    expect(previewDesktopDraftMock).toHaveBeenCalledTimes(1);
    await userEvent.click(await screen.findByText("替换输入框原文"));
    expect(textarea()).toHaveValue(task);
    await userEvent.click(screen.getByText("恢复原文"));
    expect(textarea()).toHaveValue(goal);
    expect(submit).not.toHaveBeenCalled();
  });
  it("separates the unsaved merge pause from file counts and rechecks the exact import milestone", async () => {
    const submit = vi.fn();
    const names = ["华东.csv", "华西.csv", "华南.csv"];
    previewDesktopDraftMock.mockResolvedValueOnce({
      ...draft,
      steps: [
        ...names.map((file) => ({ file, requires: [] })),
        { file: "汇总.tsv", requires: [1, 2, 3] },
      ],
    });
    renderWithProviders(
      <ChatInputBox
        allowAgentModes
        threadId="partial-merge"
        onSubmit={submit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    await openDraft();
    await userEvent.click(screen.getByText("拟定文件计划"));
    await userEvent.click(
      await screen.findByRole("button", { name: "分配窗口" }),
    );
    title("CSV", "数据工坊");
    title("TSV", "合并窗口");
    await userEvent.click(screen.getByText("逐行核对"));
    await userEvent.click(screen.getByLabelText("逐行核对 汇总.tsv"));
    fireEvent.change(screen.getByLabelText("汇总.tsv 核对列"), {
      target: { value: "编号，金额" },
    });
    await userEvent.click(screen.getByText("分段暂停"));
    expect(screen.queryByLabelText("合并中途暂停")).toBeNull();
    const toggle = screen.getByLabelText("通过系统对话框导入来源表");
    await userEvent.click(toggle);
    const select = screen.getByLabelText("合并中途暂停");
    const preview = screen.getByLabelText("桌面任务原文");
    const third = screen.getByRole("button", {
      name: "核验完第 3 份文件后暂停",
    });
    expect(select).toHaveValue("0");
    expect(within(select).getAllByRole("option")).toHaveLength(3);
    expect(screen.queryByLabelText("重启 Echo 后继续")).toBeNull();
    await userEvent.click(third);
    expect(select).toBeDisabled();
    await userEvent.click(third);
    fireEvent.change(select, { target: { value: "2" } });
    expect(third).toBeDisabled();
    expect(preview.textContent).toContain(
      "\n生成最终汇总文件时，导入 2 份来源表后暂停，等我说继续。",
    );
    expect(preview.textContent).not.toContain("核验完第");
    expect(preview.textContent).not.toContain("加密暂存");
    await userEvent.click(screen.getByLabelText("重启 Echo 后继续"));
    const result = {
      ok: true,
      goal: preview.textContent,
      preferred_tools: ["computer_use_loop"],
      desktop_outputs: 4,
      desktop_table_dialogs: true,
      desktop_encrypted_review: true,
      desktop_row_checks: [
        { target: "汇总.tsv", sources: names, columns: ["编号", "金额"] },
      ],
    };
    for (const n of [undefined, 1, 3]) {
      routeDesktopMock.mockResolvedValueOnce({
        ...result,
        desktop_import_after: n,
      });
      await userEvent.click(screen.getByText("核对任务"));
      expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
      expect(screen.queryByText("替换输入框原文")).toBeNull();
    }
    routeDesktopMock.mockResolvedValueOnce({
      ...result,
      desktop_import_after: 2,
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    expect(screen.getByText(/暂停 1 次（含导入 2 份后）/)).toBeVisible();
    expect(screen.getByText(/若导入列表变短/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "核验完第 1 份文件后暂停" }),
    );
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(screen.queryByText(/若导入列表变短/)).toBeNull();
    routeDesktopMock.mockResolvedValueOnce({
      ...result,
      goal: preview.textContent,
      desktop_encrypted_review: false,
      desktop_pause_after: [1],
      desktop_import_after: 2,
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText(/暂停 2 次（含导入 2 份后）/)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "核验完第 1 份文件后暂停" }),
    );
    await userEvent.click(screen.getByLabelText("重启 Echo 后继续"));
    fireEvent.change(select, { target: { value: "1" } });
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(screen.getByLabelText("重启 Echo 后继续")).not.toBeChecked();
    expect(preview.textContent).not.toContain("加密暂存");
    await userEvent.click(toggle);
    expect(preview.textContent).not.toContain("暂停");
    await userEvent.click(toggle);
    expect(screen.getByLabelText("合并中途暂停")).toHaveValue("0");
    expect(submit).not.toHaveBeenCalled();
  });

  it("requires a separate, echoed opt-in for importing the newly checked source tables", async () => {
    const submit = vi.fn();
    previewDesktopDraftMock.mockResolvedValueOnce({
      ...draft,
      steps: [
        { file: "华东.csv", requires: [] },
        { file: "汇总.tsv", requires: [1] },
        { file: "复核.md", requires: [2] },
      ],
    });
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="row-import" onSubmit={submit} />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    await openDraft();
    await userEvent.click(screen.getByText("拟定文件计划"));
    await userEvent.click(
      await screen.findByRole("button", { name: "分配窗口" }),
    );
    title("CSV", "分区数据");
    title("TSV", "工作簿");
    title("MD", "复核表");
    await userEvent.click(screen.getByText("逐行核对"));
    const box = screen.getByLabelText("通过系统对话框导入来源表");
    expect(box).toBeDisabled();
    expect(box).not.toBeChecked();
    await userEvent.click(screen.getByLabelText("逐行核对 汇总.tsv"));
    fireEvent.change(screen.getByLabelText("汇总.tsv 核对列"), {
      target: { value: "编号，金额" },
    });
    expect(box).toBeDisabled();
    await userEvent.click(screen.getByText("同样核对其余 1 份未选文件"));
    expect(box).toBeEnabled();
    expect(box).not.toBeChecked();
    const preview = screen.getByLabelText("桌面任务原文");
    const expand = screen.getByRole("button", { name: "展开全文" });
    const original = preview.textContent;
    expect(expand).toHaveAttribute("aria-controls", preview.id);
    expect(preview).toHaveAttribute("tabindex", "0");
    await userEvent.click(expand);
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(preview).not.toHaveAttribute("tabindex");
    await userEvent.click(screen.getByRole("button", { name: "收起全文" }));
    expect(preview.textContent).toBe(original);
    expect(routeDesktopMock).not.toHaveBeenCalled();
    expect(preview).not.toHaveTextContent("系统文件对话框");
    await userEvent.click(box);
    expect(preview.textContent).toContain(
      "\n通过系统文件对话框逐一导入核对来源表，再另存为目标文件。\n逐行核对：",
    );
    const reply = {
      goal: preview.textContent,
      ok: true,
      desktop_outputs: 3,
      preferred_tools: ["computer_use_loop"],
      desktop_row_checks: [
        {
          target: "汇总.tsv",
          sources: ["华东.csv"],
          columns: ["编号", "金额"],
        },
        { target: "复核.md", sources: ["汇总.tsv"], columns: ["编号", "金额"] },
      ],
    };
    routeDesktopMock.mockResolvedValueOnce(reply);
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    routeDesktopMock.mockResolvedValueOnce({
      ...reply,
      desktop_table_dialogs: true,
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    await userEvent.click(screen.getByText("分段暂停"));
    const pauseAtOne = screen.getByRole("button", {
      name: "核验完第 1 份文件后暂停",
    });
    expect(screen.queryByLabelText("重启 Echo 后继续")).toBeNull();
    await userEvent.click(pauseAtOne);
    const persist = screen.getByRole("checkbox", { name: "重启 Echo 后继续" });
    expect(persist).not.toBeChecked();
    await userEvent.click(persist);
    expect(preview.textContent).toContain(
      "等我说继续。允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。",
    );
    const request = {
      ...reply,
      goal: preview.textContent,
      desktop_table_dialogs: true,
      desktop_pause_after: [1],
    };
    routeDesktopMock.mockResolvedValueOnce(request);
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
    routeDesktopMock.mockResolvedValueOnce({
      ...request,
      desktop_encrypted_review: true,
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    await userEvent.click(pauseAtOne);
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(preview.textContent).not.toContain("加密暂存");
    await userEvent.click(pauseAtOne);
    expect(screen.getByLabelText("重启 Echo 后继续")).not.toBeChecked();
    await userEvent.click(screen.getByLabelText("重启 Echo 后继续"));
    await userEvent.click(box);
    expect(screen.queryByLabelText("重启 Echo 后继续")).toBeNull();
    expect(preview.textContent).not.toContain("加密暂存");
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    expect(preview).not.toHaveTextContent("系统文件对话框");
    await userEvent.click(box);
    await userEvent.click(screen.getByLabelText("逐行核对 复核.md"));
    expect(box).toBeDisabled();
    expect(box).not.toBeChecked();
    expect(preview).not.toHaveTextContent("系统文件对话框");
    expect(submit).not.toHaveBeenCalled();
  });
  it("checks only selected tabular dependencies and invalidates changed columns", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="row-bind" onSubmit={submit} />,
    );
    await assign();
    await userEvent.click(screen.getByText("逐行核对"));
    expect(screen.queryByLabelText("通过系统对话框导入来源表")).toBeNull();
    expect(screen.queryByLabelText("逐行核对 简报.pdf")).toBeNull();
    await userEvent.click(screen.getByLabelText("逐行核对 简报.docx"));
    const columns = screen.getByLabelText("简报.docx 核对列");
    for (const value of [
      "",
      "编号，编号",
      "金额、",
      "a".repeat(65),
      '编号"和"备注',
      "A/B",
    ]) {
      fireEvent.change(columns, { target: { value } });
      expect(screen.getByText("核对任务")).toBeDisabled();
      expect(screen.queryByLabelText("复制桌面任务")).toBeNull();
    }
    const checked =
      task + "\n逐行核对：华南.csv → 简报.docx，列为“编号”、“金额”。";
    const scope = {
      target: "简报.docx",
      sources: ["华南.csv"],
      columns: ["编号", "金额"],
    };
    const reply = {
      goal: checked,
      ok: true,
      preferred_tools: ["computer_use_loop"],
      desktop_outputs: 3,
    };
    fireEvent.change(columns, { target: { value: " 编号，金额 " } });
    expect(screen.getByLabelText("桌面任务原文").textContent).toEqual(checked);
    expect(routeDesktopMock).not.toHaveBeenCalled();
    for (const desktop_row_checks of [
      undefined,
      [{ ...scope, columns: ["金额"] }],
      [{ ...scope, sources: ["外部.csv"] }],
    ]) {
      routeDesktopMock.mockResolvedValueOnce({ ...reply, desktop_row_checks });
      await userEvent.click(screen.getByText("核对任务"));
      expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
      expect(screen.queryByText("替换输入框原文")).toBeNull();
    }
    routeDesktopMock.mockResolvedValueOnce({
      ...reply,
      desktop_row_checks: [scope],
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    fireEvent.change(columns, { target: { value: "编号" } });
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    await userEvent.click(screen.getByLabelText("逐行核对 简报.docx"));
    expect(screen.getByLabelText("桌面任务原文").textContent).toEqual(task);
    expect(submit).not.toHaveBeenCalled();
  });

  it("copies columns only to unchecked supported files and keeps each row check editable", async () => {
    const submit = vi.fn();
    previewDesktopDraftMock.mockResolvedValueOnce({
      ...draft,
      steps: [
        { file: "原始.csv", requires: [] },
        { file: "摘要.docx", requires: [1] },
        { file: "存档.md", requires: [1] },
        { file: "复核.xlsx", requires: [1, 3] },
        { file: "交付.pdf", requires: [2] },
      ],
    });
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="row-copy" onSubmit={submit} />,
    );
    fireEvent.change(textarea(), { target: { value: goal } });
    await openDraft();
    await userEvent.click(screen.getByText("拟定文件计划"));
    await userEvent.click(
      await screen.findByRole("button", { name: "分配窗口" }),
    );
    await userEvent.click(screen.getByText("逐行核对"));
    await userEvent.click(screen.getByLabelText("逐行核对 摘要.docx"));
    expect(screen.queryByText(/同样核对其余/)).toBeNull();
    fireEvent.change(screen.getByLabelText("摘要.docx 核对列"), {
      target: { value: "订单号" },
    });
    expect(screen.getByText("同样核对其余 2 份未选文件")).toBeVisible();
    await userEvent.click(screen.getByLabelText("逐行核对 存档.md"));
    fireEvent.change(screen.getByLabelText("存档.md 核对列"), {
      target: { value: "金额、日期" },
    });
    await userEvent.click(
      screen.getByRole("button", {
        name: "按 存档.md 的列名，同样核对其余 1 份未选文件",
      }),
    );
    expect(screen.getByText("已选 3 份")).toBeVisible();
    expect(screen.queryByText(/同样核对其余/)).toBeNull();
    expect(screen.getByLabelText("摘要.docx 核对列")).toHaveValue("订单号");
    expect(screen.getByLabelText("复核.xlsx 核对列")).toHaveValue("金额、日期");
    expect(screen.queryByLabelText("逐行核对 交付.pdf")).toBeNull();
    await userEvent.click(screen.getByLabelText("逐行核对 存档.md"));
    expect(screen.queryByLabelText("存档.md 核对列")).toBeNull();
    expect(screen.getByLabelText("复核.xlsx 核对列")).toHaveValue("金额、日期");
    expect(routeDesktopMock).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("only fills the verified row check into the unsent draft", async () => {
    const submit = vi.fn();
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="row-apply" onSubmit={submit} />,
    );
    await assign();
    await userEvent.click(screen.getByText("逐行核对"));
    await userEvent.click(screen.getByLabelText("逐行核对 简报.docx"));
    fireEvent.change(screen.getByLabelText("简报.docx 核对列"), {
      target: { value: "标识,金额" },
    });
    const expected =
      task + "\n逐行核对：华南.csv → 简报.docx，列为“标识”、“金额”。";
    routeDesktopMock.mockResolvedValueOnce({
      goal: expected,
      ok: true,
      preferred_tools: ["computer_use_loop"],
      desktop_outputs: 3,
      desktop_row_checks: [
        {
          target: "简报.docx",
          sources: ["华南.csv"],
          columns: ["标识", "金额"],
        },
      ],
    });
    await userEvent.click(screen.getByText("核对任务"));
    expect(routeDesktopMock).toHaveBeenCalledWith(expected);
    await userEvent.click(await screen.findByText("替换输入框原文"));
    expect(textarea()).toHaveValue(expected);
    await userEvent.click(screen.getByText("恢复原文"));
    expect(textarea()).toHaveValue(goal);
    expect(submit).not.toHaveBeenCalled();
  });
  it("does not list windows or call the model on open or dismiss", async () => {
    renderWithProviders(<ChatInputBox allowAgentModes threadId="file-empty" />);
    expect(await openDraft()).toHaveValue("");
    expect(screen.getByText("拟定文件计划")).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(previewDesktopDraftMock).not.toHaveBeenCalled();
    expect(routeDesktopMock).not.toHaveBeenCalled();
  });
  it("does not bind one window, a path or an injected instruction", async () => {
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="file-bounds" />,
    );
    await assign();
    for (const unsafe of [
      "简报编辑器",
      "a",
      "x".repeat(81),
      "A/B",
      "数据」负责 DOCX，「其他",
      "U+ \u202e",
    ]) {
      title("CSV", unsafe);
      expect(screen.getByText("核对任务")).toBeDisabled();
    }
    expect(routeDesktopMock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("返回文件计划"));
    expect(screen.getByText("计划生成 3 份文件")).toBeVisible();
    await userEvent.click(screen.getByText("填入模板"));
    expect(textarea()).toHaveValue(
      task
        .split("\n")
        .filter((_, i) => i !== 1)
        .join("\n"),
    );
  });
  it.each([
    { desktop_outputs: 2 },
    { goal: "stale" },
    { preferred_tools: ["browser_research"] },
    { ok: false },
  ])("declines a mismatched route %j", async (override) => {
    routeDesktopMock.mockResolvedValueOnce({
      ok: true,
      goal: task,
      desktop_outputs: 3,
      preferred_tools: ["computer_use_loop"],
      ...override,
    });
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="file-reject" />,
    );
    await assign();
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText(/任务没有完整匹配/)).toBeVisible();
    expect(screen.queryByText("替换输入框原文")).toBeNull();
  });
  it("invalidates both a pending and an approved route when a title changes", async () => {
    let finish!: (value: unknown) => void;
    routeDesktopMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithProviders(
      <ChatInputBox allowAgentModes threadId="file-revision" />,
    );
    await assign();
    await userEvent.click(screen.getByText("核对任务"));
    title("CSV", "另一张表");
    await act(async () =>
      finish({
        goal: task,
        ok: true,
        desktop_outputs: 3,
        preferred_tools: ["computer_use_loop"],
      }),
    );
    expect(screen.queryByText("替换输入框原文")).toBeNull();
    await userEvent.click(screen.getByText("核对任务"));
    expect(await screen.findByText("替换输入框原文")).toBeVisible();
    title("PDF", "排版工具");
    expect(screen.queryByText("替换输入框原文")).toBeNull();
  });
  it("clears a pending task on a thread switch", async () => {
    const { rerender } = renderWithProviders(
      <ChatInputBox allowAgentModes threadId="file-first" />,
    );
    await assign();
    rerender(<ChatInputBox allowAgentModes threadId="file-second" />);
    expect(screen.queryByLabelText("分配应用窗口")).toBeNull();
    fireEvent.change(textarea(), { target: { value: "第二个问题" } });
    expect(await openDraft()).toHaveValue("第二个问题");
    expect(screen.queryByLabelText("CSV 窗口标题")).toBeNull();
  });
});

describe("<ChatInputBox /> cowork materials", () => {
  it("places the automation target picker inside the plus menu", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-target-menu"
        allowAgentModes
        automationTarget={{
          kind: "desktop_window",
          source: "computer",
          id: "window-7",
          title: "Project notes",
          app_name: "Notes",
        }}
        onAutomationTargetChange={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("automation-target-trigger")).toBeNull();
    expect(
      screen.getByTestId("automation-target-active-indicator"),
    ).toBeInTheDocument();

    const menu = await openToolsMenu();
    expect(
      within(menu).getByTestId("automation-target-submenu-trigger"),
    ).toHaveTextContent("Window · Project notes");
    expect(within(menu).queryByTestId("chat-add-appshot")).toBeNull();
    expect(within(menu).queryByTestId("chat-plan-web-research")).toBeNull();
  });

  it("renders the shared model profile control independently of agent role", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-unified-model-control"
        modelProfileControl
      />,
    );

    expect(screen.getByTestId("coder-engine-trigger")).toBeInTheDocument();
    expect(screen.queryByTestId("model-picker-trigger")).toBeNull();
  });

  it("replaces Inspiration with the response strategy in collaboration", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-response-mode"
        showInspirationToggle
        responseModeControl={
          <div data-testid="response-mode-control">Conversation type</div>
        }
      />,
    );

    const control = screen.getByTestId("response-mode-control");
    expect(control.closest(".composer-footer")).toBeInTheDocument();
    expect(control.closest(".composer-footer__response")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("model-picker-trigger")
        .closest(".composer-footer__model"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("chat-mode-toggle")).toBeNull();
    expect(screen.getByTestId("chat-send-button")).toBeInTheDocument();
  });

  it("uses the same two-mode selector in personal group space", async () => {
    const onStrategyChange = vi.fn();
    const onSubmit = vi.fn();

    function ControlledGroupComposer() {
      const [strategy, setStrategy] = useState<GroupTaskStrategy>("auto");
      return (
        <ChatInputBox
          mode="react"
          threadId="thread-group-strategy"
          isGroupConversation
          showWorkDirSelector
          groupTaskStrategy={strategy}
          onGroupTaskStrategyChange={(next) => {
            onStrategyChange(next);
            setStrategy(next);
          }}
          onSubmit={onSubmit}
        />
      );
    }

    renderWithProviders(<ControlledGroupComposer />);

    expect(
      screen.getByRole("button", { name: "Add content" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));

    await waitFor(() =>
      expect(onStrategyChange).toHaveBeenLastCalledWith("uxui"),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("group-task-strategy-chip")).toBeNull();
    expect(screen.queryByTestId("group-task-strategy-indicator")).toBeNull();
    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();
  });

  it("offers the same general and design modes with or without a folder", async () => {
    const first = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-personal"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getByRole("option", { name: /General/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Design/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    first.unmount();

    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-group-project"
        workDir="/workspace/project"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getByRole("option", { name: /General/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Design/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("shows the mode selector without a folder inside Design Canvas", () => {
    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-embedded-design"
        showModeSelector
        showWorkDirSelector={false}
        projectAgentMode="uxui"
        onProjectAgentModeChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();
    expect(screen.queryByTestId("workdir-selector")).toBeNull();
  });

  it("keeps project planning separate from the per-turn task strategy", async () => {
    const onProjectCapabilityAction = vi.fn();
    const onStrategyChange = vi.fn();
    const unbound = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-project-plan"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onStrategyChange}
        onProjectCapabilityAction={onProjectCapabilityAction}
      />,
    );

    let menu = await openToolsMenu();
    fireEvent.click(
      within(menu).getByTestId("group-project-capability-action"),
    );
    expect(onProjectCapabilityAction).toHaveBeenCalledTimes(1);
    expect(onStrategyChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("group-task-strategy-chip")).toBeNull();
    unbound.unmount();

    const onBoundStrategyChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-group-bound-project"
        workDir="/workspace/project"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onBoundStrategyChange}
        projectCapabilityEnabled
        onProjectCapabilityAction={onProjectCapabilityAction}
        responseModeControl={
          <div data-testid="bound-project-response-mode">AI participation</div>
        }
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));
    menu = await openToolsMenu();
    expect(
      within(menu).getByText("Open project workbench"),
    ).toBeInTheDocument();
    expect(within(menu).queryByText("Create project plan")).toBeNull();
    expect(within(menu).queryByTestId("group-task-strategy-audit")).toBeNull();
    expect(onBoundStrategyChange).toHaveBeenCalledWith("uxui");
    expect(onProjectCapabilityAction).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId("bound-project-response-mode"),
    ).toBeInTheDocument();
  });

  it("keeps personal/project status visible in groups and hides only default permission chrome", async () => {
    const onGroupTaskStrategyChange = vi.fn();
    const group = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-clean-footer"
        isGroupConversation
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onGroupTaskStrategyChange}
        showWorkDirSelector
        statusTrailing={<span data-testid="group-roster-inline">avatars</span>}
        permissionMode="default"
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("chat-status-strip")
        .contains(screen.getByTestId("group-roster-inline")),
    ).toBe(true);
    expect(screen.getByTitle("Personal space")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));
    await waitFor(() =>
      expect(onGroupTaskStrategyChange).toHaveBeenCalledWith("uxui"),
    );
    expect(screen.queryByTestId("permission-mode-trigger")).toBeNull();
    group.unmount();

    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-risk-warning"
        isGroupConversation
        permissionMode="bypassPermissions"
      />,
    );

    expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
      "Permissions: Full access",
    );
  });

  it("keeps the existing private composer controls unchanged", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-private-controls"
        showWorkDirSelector
        permissionMode="default"
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
      "Permissions: Ask for approval",
    );
    expect(
      screen.getByRole("button", { name: "Insert into input" }),
    ).toBeInTheDocument();

    const menu = await openToolsMenu();
    expect(within(menu).queryByText("Start a task")).toBeNull();
    expect(within(menu).queryByTestId("group-task-strategy-auto")).toBeNull();
  });

  it("returns the selected row id when two endpoints share one wire model", async () => {
    modelCatalog.current = [
      {
        id: "deepseek-v4-flash",
        name: "deepseek-v4-flash",
        model: "deepseek-v4-flash",
        display_name: "DeepSeek primary",
        entry_id: "deepseek-primary",
        selection_id: "selection-deepseek-primary-default",
        reasoning_efforts: ["off", "high"],
        context_window: 256_000,
        context_profile: "default",
        supports_thinking: true,
        supports_vision: false,
        supports_tool_use: true,
      },
      {
        id: "deepseek-v4-flash",
        name: "deepseek-v4-flash",
        model: "deepseek-v4-flash",
        display_name: "DeepSeek backup",
        entry_id: "deepseek-backup",
        selection_id: "selection-deepseek-backup-default",
        reasoning_efforts: ["off", "high", "xhigh"],
        context_window: 128_000,
        context_profile: "default",
        supports_thinking: true,
        supports_vision: true,
        supports_tool_use: false,
      },
    ];
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-duplicate-models"
        modelName="selection-deepseek-primary-default"
        onModelChange={onModelChange}
      />,
    );

    await user.click(screen.getByTestId("model-picker-trigger"));
    const menu = await screen.findByTestId("model-picker-menu");
    await user.click(
      within(menu).getByText("DeepSeek backup").closest("button")!,
    );

    expect(onModelChange).toHaveBeenCalledWith(
      "selection-deepseek-backup-default",
    );
  });

  it("gives the composer a persistent accessible name", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-accessible-name"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-composer-input")).toHaveAttribute(
      "aria-label",
      "Describe what you need — @ to cite a file, / for skills",
    );
  });

  it("keeps the add menu focused on user-facing context and task controls", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={vi.fn()}
      />,
    );

    // Scope the negative assertions to the menu: the composer status strip
    // always renders a permission-mode label ("Default"), so a document-wide
    // queryByText would fail on chrome that has nothing to do with the menu.
    const menu = await openToolsMenu();
    const inMenu = within(menu);

    expect(screen.getByText("Research settings")).toBeInTheDocument();
    expect(screen.getByText("Upload images")).toBeInTheDocument();
    expect(screen.getByText("Project files")).toBeInTheDocument();
    expect(screen.getByText("Commands")).toBeInTheDocument();
    expect(screen.getByText("Plugins")).toBeInTheDocument();
    expect(screen.getByText("Skills")).toBeInTheDocument();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    expect(await screen.findByText("Spec")).toBeInTheDocument();
    expect(screen.getByText("Plan")).toBeInTheDocument();
    expect(screen.getByText("Goal").closest('[role="menuitem"]')).toContainHTML(
      "lucide-target",
    );
    expect(screen.getByText("Milestone")).toBeInTheDocument();
    expect(screen.getByText("Browser")).toBeInTheDocument();
    expect(screen.getByText("Chrome")).toBeInTheDocument();
    expect(screen.queryByText("Add material")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Add image (paste / drag / select)"),
    ).not.toBeInTheDocument();
    expect(inMenu.queryByText("Default")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Web search")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Create PPT")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Create page")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Format table")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Generate image")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Scheduled Task")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Project Files")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Research context")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Web Search Research")).not.toBeInTheDocument();
  });

  it("inserts user-facing plan and goal modes without switching the model mode", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        allowAgentModes
        onModeChange={onModeChange}
        onDeepResearch={vi.fn()}
      />,
    );

    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Plan"));

    expect(textarea().value).toBe("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Plan",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(onModeChange).not.toHaveBeenCalled();

    fireEvent.change(textarea(), {
      target: { value: "Audit this repo" },
    });
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Goal"));

    expect(textarea().value).toBe("Audit this repo");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Goal",
    );
    expect(screen.getByTestId("composer-command-prefix")).toContainHTML(
      "lucide-target",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveAttribute(
      "aria-label",
      "Goal mode · click to leave",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveClass(
      "text-muted-foreground",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toContainHTML(
      "lucide-target",
    );
    const longTaskIndicator = screen.getByTestId(
      "composer-long-task-indicator",
    );
    const permissionTrigger = screen.getByTestId("permission-mode-trigger");
    expect(longTaskIndicator.closest(".ml-auto")).toBeNull();
    expect(
      permissionTrigger.compareDocumentPosition(longTaskIndicator) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it("keeps marker-only Codex drafts unsent until the task is written", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={onSubmit}
        onDeepResearch={vi.fn()}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "/mode plan\n" } });

    expect(screen.getByTitle("Send")).toBeDisabled();
    fireEvent.click(screen.getByTitle("Send"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea().value).toBe("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Plan",
    );
  });

  it("shows Milestone as a mode and sends through the Project OS command", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-project-mode"
        onSubmit={onSubmit}
      />,
    );

    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Milestone"));

    expect(textarea()).toHaveValue("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(textarea()).toHaveClass("pl-[7.5rem]");
    expect(screen.getByTitle("Send")).toBeDisabled();

    fireEvent.change(textarea(), { target: { value: "Ship the release" } });
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "/project run\nShip the release",
      }),
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveAttribute(
      "aria-label",
      "Milestone mode · click to leave",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );
    expect(textarea()).toHaveValue("");

    fireEvent.click(screen.getByTestId("composer-long-task-indicator"));
    expect(screen.queryByTestId("composer-long-task-indicator")).toBeNull();
    expect(screen.queryByTestId("composer-command-prefix")).toBeNull();
  });

  it("suggests Project OS for project-creation drafts", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-project-intent"
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(textarea(), {
      target: { value: "开一个智能床笠项目" },
    });
    expect(screen.getByTestId("project-intent-suggestion")).toBeInTheDocument();

    await user.click(screen.getByTestId("project-intent-accept"));
    expect(screen.queryByTestId("project-intent-suggestion")).toBeNull();
    expect(textarea()).toHaveValue("开一个智能床笠项目");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );

    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "/project run\n开一个智能床笠项目",
      }),
    );
  });
});
