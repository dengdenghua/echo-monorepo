import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { TVAgentPanel } from "./agent-panel";

const api = vi.hoisted(() => ({
  profile: vi.fn(),
  start: vi.fn(),
  tv: vi.fn(),
}));
vi.mock("@/core/tv/api", () => ({ tvRequest: api.tv }));
vi.mock("@/core/coder/api", () => ({ getCoderModelProfile: api.profile }));
vi.mock("@/appliance/task-space", () => ({
  startEchoTask: api.start,
  useEchoTaskProjection: () => ({ refresh: vi.fn() }),
}));
vi.mock("./thread", () => ({
  TVThread: ({ threadId }: { threadId: string }) => (
    <output>电视对话 {threadId}</output>
  ),
  tvStatus: (value: string) => value,
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-test" } }),
}));
beforeEach(() => {
  api.profile.mockReset();
  api.start.mockReset();
  api.tv.mockReset();
  api.tv.mockImplementation(async (url: string) =>
    url.endsWith("/models")
      ? { models: ["hy4std", "hy4free"] }
      : { available: true },
  );
});

it("blocks an unconfigured model, then admits a task after readiness recovers", async () => {
  api.profile
    .mockResolvedValueOnce({
      execution_available: false,
      execution_unavailable_reason: "model_incompatible",
    })
    .mockResolvedValue({ execution_available: true });
  api.start.mockResolvedValue({ thread_id: "tv-task" });
  renderWithProviders(<TVAgentPanel onClose={() => {}} />);
  expect(
    await screen.findByText(/请先在娱乐模式的模型设置中接入可用模型/),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "检索中文资料" },
  });
  expect(screen.getByRole("button", { name: "发送任务" })).toBeDisabled();
  expect(api.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送任务" }));
  expect(await screen.findByText("电视对话 tv-task")).toBeInTheDocument();
  expect(api.start).toHaveBeenCalledExactlyOnceWith(
    "检索中文资料",
    undefined,
    false,
    "codex",
    undefined,
  );
});

it("reports service failure without accepting a task", async () => {
  api.profile.mockRejectedValue(new Error("offline"));
  renderWithProviders(<TVAgentPanel onClose={() => {}} />);
  expect(
    await screen.findByText("暂时无法检查助手状态，请重试。"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "发送任务" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "打开模型设置" })).toBeVisible();
});

it("opens a selected work-computer task after the panel was already mounted", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  const view = renderWithProviders(<TVAgentPanel onClose={() => {}} />);
  view.rerender(
    <TVAgentPanel onClose={() => {}} initialThread="computer-task" />,
  );
  expect(await screen.findByText("电视对话 computer-task")).toBeInTheDocument();
  expect(api.start).not.toHaveBeenCalled();
});

it("starts the explicitly selected CodeBuddy engine", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  api.start.mockResolvedValue({ thread_id: "buddy-task" });
  renderWithProviders(<TVAgentPanel initialPrompt="你好" onClose={() => {}} />);
  await screen.findByRole("button", { name: "CodeBuddy" });
  fireEvent.click(screen.getByRole("button", { name: "CodeBuddy" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送任务" }));
  expect(await screen.findByText("电视对话 buddy-task")).toBeInTheDocument();
  expect(api.start).toHaveBeenCalledWith(
    "你好",
    undefined,
    false,
    "codebuddy",
    undefined,
  );
});

it("offers the official models and submits the selected CodeBuddy model", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  api.start.mockResolvedValue({ thread_id: "buddy-model" });
  renderWithProviders(<TVAgentPanel initialPrompt="你好" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "CodeBuddy" }));
  const models = await screen.findByRole("combobox", {
    name: "CodeBuddy 模型",
  });
  fireEvent.change(models, { target: { value: "hy4std" } });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送任务" }));
  expect(await screen.findByText("电视对话 buddy-model")).toBeInTheDocument();
  expect(api.start).toHaveBeenCalledWith(
    "你好",
    undefined,
    false,
    "codebuddy",
    "codebuddy/hy4std",
  );
});

it("syncs engines and roles from /api/engines/catalog and /api/roles/catalog", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  api.start.mockResolvedValue({ thread_id: "dsh-role-task" });
  api.tv.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/engines/catalog")) {
      return {
        schema: "echo.ecosystem_catalog.v1",
        revision: "rev1",
        engines: [
          {
            id: "codex",
            display_name: "Codex",
            available: true,
            models: [],
          },
          {
            id: "dsh",
            display_name: "DeepSeek DSH",
            available: true,
            models: ["deepseek-chat", "deepseek-reasoner"],
          },
          {
            id: "gemini",
            display_name: "Google Gemini",
            available: true,
            models: ["gemini-2.5-pro"],
          },
        ],
      };
    }
    if (url.startsWith("/api/roles/catalog")) {
      return {
        schema: "echo.role_catalog.v1",
        revision: "v1:abc",
        count: 1,
        roles: [
          {
            id: "coder",
            name: "coder",
            display_name: "研发工程师",
            description: "负责架构设计与代码修改",
            default_engine: "dsh",
          },
        ],
      };
    }
    return { available: true };
  });

  renderWithProviders(<TVAgentPanel initialPrompt="优化运行时" onClose={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "DeepSeek DSH" }));
  const roleSelect = await screen.findByRole("combobox", { name: "执行角色" });
  fireEvent.change(roleSelect, { target: { value: "coder" } });
  const modelSelect = await screen.findByRole("combobox", { name: "引擎模型" });
  fireEvent.change(modelSelect, { target: { value: "deepseek-reasoner" } });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "发送任务" }));
  expect(await screen.findByText("电视对话 dsh-role-task")).toBeInTheDocument();
  expect(api.start).toHaveBeenCalledWith(
    "优化运行时",
    "coder",
    false,
    "dsh",
    "deepseek-reasoner",
  );
});

it("auto-selects the first available engine and collapses unconfigured engines", async () => {
  api.profile.mockResolvedValue({ execution_available: false });
  api.start.mockResolvedValue({ thread_id: "auto-dsh" });
  api.tv.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/engines/catalog")) {
      return {
        schema: "echo.ecosystem_catalog.v1",
        revision: "rev2",
        engines: [
          {
            id: "opencode",
            display_name: "OpenCode",
            available: false,
            models: [],
          },
          {
            id: "codex",
            display_name: "Codex",
            available: false,
            models: [],
          },
          {
            id: "dsh",
            display_name: "DeepSeek DSH",
            available: true,
            models: ["deepseek-chat"],
          },
        ],
      };
    }
    return { available: false };
  });

  renderWithProviders(<TVAgentPanel initialPrompt="你好" onClose={() => {}} />);

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "DeepSeek DSH" }),
    ).toHaveAttribute("aria-pressed", "true"),
  );
  expect(screen.queryByText(/接入可用模型/)).toBeNull();
  expect(screen.queryByRole("button", { name: "OpenCode" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Codex" })).toBeNull();

  const toggle = screen.getByRole("button", { name: "更多引擎 (2)" });
  fireEvent.click(toggle);
  expect(screen.getByRole("button", { name: "OpenCode" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Codex" })).toBeVisible();

  const sendButton = screen.getByRole("button", { name: "发送任务" });
  expect(sendButton).toBeEnabled();
  fireEvent.click(sendButton);
  expect(await screen.findByText("电视对话 auto-dsh")).toBeInTheDocument();
  expect(api.start).toHaveBeenCalledWith(
    "你好",
    undefined,
    false,
    "dsh",
    undefined,
  );
});

it("refreshes engine catalog on recheck and recovers readiness", async () => {
  api.profile.mockResolvedValue({ execution_available: false });
  let catalogReady = false;
  api.tv.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/engines/catalog")) {
      return {
        schema: "echo.ecosystem_catalog.v1",
        revision: catalogReady ? "rev-ready" : "rev-empty",
        engines: [
          {
            id: "codex",
            display_name: "Codex",
            available: false,
            models: [],
          },
          {
            id: "dsh",
            display_name: "DeepSeek DSH",
            available: catalogReady,
            models: ["deepseek-chat"],
          },
        ],
      };
    }
    return { available: false };
  });

  renderWithProviders(<TVAgentPanel initialPrompt="测试检查" onClose={() => {}} />);
  expect(
    await screen.findByText(/请先在娱乐模式的模型设置中接入可用模型/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "发送任务" })).toBeDisabled();

  catalogReady = true;
  fireEvent.click(screen.getByRole("button", { name: "重新检查" }));

  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );
  expect(
    screen.getByRole("button", { name: "DeepSeek DSH" }),
  ).toHaveAttribute("aria-pressed", "true");
});

it("submits non-empty prompt on Enter, keeps Shift+Enter newline, and opens screen keyboard when empty", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  api.start.mockResolvedValue({ thread_id: "enter-task" });

  renderWithProviders(<TVAgentPanel onClose={() => {}} />);
  const textbox = screen.getByRole("textbox", { name: "给 Agent 的任务" });

  // Empty prompt + Enter -> opens TVKeyboard instead of failing silently.
  fireEvent.keyDown(textbox, { key: "Enter" });
  expect(
    await screen.findByRole("dialog", { name: "给 Agent 的任务屏幕键盘" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "取消输入" }));
  expect(
    screen.queryByRole("dialog", { name: "给 Agent 的任务屏幕键盘" }),
  ).toBeNull();

  // Wait for readiness before testing direct Enter submit vs Shift+Enter.
  fireEvent.change(textbox, { target: { value: "帮我总结新闻" } });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "发送任务" })).toBeEnabled(),
  );

  fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });
  expect(api.start).not.toHaveBeenCalled();

  fireEvent.keyDown(textbox, { key: "Enter" });
  expect(await screen.findByText("电视对话 enter-task")).toBeInTheDocument();
  expect(
    screen.queryByRole("dialog", { name: "给 Agent 的任务屏幕键盘" }),
  ).toBeNull();
  expect(api.start).toHaveBeenCalledOnce();
});

it("hides generic quick intents for contextual prefill and restores them on clear", async () => {
  api.profile.mockResolvedValue({ execution_available: true });

  renderWithProviders(
    <TVAgentPanel
      initialPrompt="介绍一下《辛特尔·寻龙记》"
      onClose={() => {}}
    />,
  );
  await screen.findByRole("button", { name: "发送任务" });

  expect(screen.queryByRole("group", { name: "快捷指令" })).toBeNull();
  expect(
    screen.getByText(/已带入当前场景提问，按 Enter 可直接发送或继续补充/),
  ).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "清空输入" }));
  expect(
    screen.getByRole("textbox", { name: "给 Agent 的任务" }),
  ).toHaveValue("");
  expect(screen.getByRole("group", { name: "快捷指令" })).toBeVisible();
});

it("triggers TV-to-Desktop handoff with current prompt", async () => {
  api.profile.mockResolvedValue({ execution_available: true });
  const onHandoffToDesktop = vi.fn();

  renderWithProviders(
    <TVAgentPanel
      initialPrompt="分析 Q4 财报并继续写汇报"
      onClose={() => {}}
      onHandoffToDesktop={onHandoffToDesktop}
    />,
  );

  const btn = await screen.findByTestId("tv-handoff-to-desktop");
  fireEvent.click(btn);
  expect(onHandoffToDesktop).toHaveBeenCalledWith({
    prompt: "分析 Q4 财报并继续写汇报",
    threadId: null,
  });
});
