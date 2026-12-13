import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { apiGet } from "@/core/api/request";
import { hubChangeLifecycle } from "@/core/plugins/api";
import { startNASService } from "@/core/storage/api";
import { KnowledgePluginCard } from "./knowledge-plugin-card";

vi.mock("@/core/api/request", () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));
vi.mock("@/core/plugins/api", () => ({ hubChangeLifecycle: vi.fn() }));
vi.mock("@/core/storage/api", () => ({ startNASService: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
});

it("requires an explicit install and reports failures without changing state", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    up: false,
    installed: false,
    enabled: false,
  });
  vi.mocked(hubChangeLifecycle).mockRejectedValueOnce(new Error("组件缺失"));
  const onChange = vi.fn();
  renderWithProviders(<KnowledgePluginCard onChange={onChange} />, {
    locale: "zh-CN",
  });
  const install = await screen.findByRole("button", { name: "安装知识库插件" });
  expect(screen.getByText("知识库插件未安装")).toBeInTheDocument();
  expect(screen.getAllByText(/未安装/)).toHaveLength(1);
  expect(hubChangeLifecycle).not.toHaveBeenCalled();
  expect(startNASService).not.toHaveBeenCalled();
  fireEvent.click(install);
  expect(await screen.findByRole("alert")).toHaveTextContent("组件缺失");
  expect(onChange).not.toHaveBeenCalled();
  expect(install).toBeEnabled();
});

it("offers uninstall with retained data and refreshes the page after success", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    up: true,
    installed: true,
    enabled: true,
    version: "0.2.0",
  });
  vi.mocked(hubChangeLifecycle).mockResolvedValue(undefined);
  const onChange = vi.fn().mockResolvedValue(true);
  renderWithProviders(<KnowledgePluginCard onChange={onChange} />, {
    locale: "zh-CN",
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "卸载并保留数据" }),
  );
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  expect(hubChangeLifecycle).toHaveBeenCalledWith(
    "knowledge_storage",
    "uninstall",
  );
});

it("recovers a stopped process without reinstalling", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    up: false,
    installed: true,
    enabled: true,
  });
  const onChange = vi.fn().mockResolvedValue(true);
  renderWithProviders(<KnowledgePluginCard onChange={onChange} />, {
    locale: "zh-CN",
  });
  fireEvent.click(await screen.findByRole("button", { name: "启动服务" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  expect(startNASService).toHaveBeenCalledOnce();
  expect(hubChangeLifecycle).not.toHaveBeenCalled();
});

it("renders en-US copy and hides verbose onboarding hint once running", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    up: true,
    installed: true,
    enabled: true,
    version: "0.2.0",
  });
  renderWithProviders(<KnowledgePluginCard />, { locale: "en-US" });
  expect(await screen.findByText("Running · 0.2.0")).toBeVisible();
  expect(screen.getByRole("button", { name: "Disable" })).toBeVisible();
  expect(screen.queryByText(/Indexing stays strictly local/)).toBeNull();
});
