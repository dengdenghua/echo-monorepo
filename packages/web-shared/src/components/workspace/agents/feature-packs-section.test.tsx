import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PluginPresetsResponse } from "@/core/plugins/types";
import { renderWithProviders } from "@/test/harness";

import { FeaturePacksSection } from "./feature-packs-section";

const apiMocks = vi.hoisted(() => ({
  fetchPluginPresets: vi.fn(),
  applyPluginPreset: vi.fn(),
  installFeaturePack: vi.fn(),
  uninstallFeaturePack: vi.fn(),
}));

vi.mock("@/core/plugins/api", () => apiMocks);

function samplePayload(includePro = false): PluginPresetsResponse {
  return {
    default_preset: "echo_os_desktop",
    presets: [
      {
        id: "echo_ai_lite",
        name: "Echo AI 轻量版",
        description: "PC 通用 AI 工作台",
        target_hosts: ["echo-ai-web"],
        core_plugins: ["browser_control"],
        recommended_packs: ["knowledge_local"],
        optional_packs: ["dev_tools"],
      },
      {
        id: "echo_os_desktop",
        name: "Echo OS 办公桌面版",
        description: "桌面多窗口 AI OS",
        target_hosts: ["echo-os-windows"],
        core_plugins: ["browser_control"],
        recommended_packs: ["knowledge_local"],
        optional_packs: ["dev_tools"],
      },
    ],
    packs: [
      {
        id: "dev_tools",
        name: "开发者工具包",
        description: "GitHub 与 Project Wiki",
        tier: "optional",
        runtime_plugins: ["github", "project_wiki"],
        workbench_apps: [],
        codex_plugins: [],
        os_capabilities: [],
        requires_elevated_permissions: false,
        installed_runtime_plugins: [],
        available_runtime_plugins: ["github", "project_wiki"],
        total_runtime_plugins: 2,
        status: "available",
      },
      {
        id: "desktop_automation",
        name: "桌面键鼠自动化",
        description: "高权限桌面视觉接管",
        tier: "os_feature_pack",
        runtime_plugins: ["computer_control"],
        workbench_apps: [],
        codex_plugins: [],
        os_capabilities: [],
        requires_elevated_permissions: true,
        installed_runtime_plugins: ["computer_control"],
        available_runtime_plugins: [],
        total_runtime_plugins: 1,
        status: "installed",
      },
      ...(includePro
        ? [
            {
              id: "pro_engineering",
              name: "专业工程插件源（光学 / CAD / EDA）",
              description: "Zemax / KiCad / SolidWorks",
              tier: "pro_engineering" as const,
              runtime_plugins: [],
              workbench_apps: [],
              codex_plugins: ["zemax-control", "kicad-control"],
              os_capabilities: [],
              requires_elevated_permissions: false,
              installed_runtime_plugins: [],
              available_runtime_plugins: [],
              total_runtime_plugins: 0,
              status: "host_managed" as const,
            },
          ]
        : []),
    ],
  };
}

describe("FeaturePacksSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.fetchPluginPresets.mockImplementation(
      async (includePro = false) => samplePayload(includePro),
    );
    apiMocks.applyPluginPreset.mockResolvedValue({
      preset_id: "echo_os_desktop",
      preset: samplePayload().presets[1],
      packs: [],
      changed: ["knowledge_storage"],
      unchanged: [],
      skipped: [],
      errors: [],
    });
    apiMocks.installFeaturePack.mockResolvedValue({
      pack_id: "dev_tools",
      action: "install",
      changed: ["github", "project_wiki"],
      unchanged: [],
      skipped: [],
      errors: [],
      pack: {
        ...samplePayload().packs[0],
        status: "installed",
        installed_runtime_plugins: ["github", "project_wiki"],
        available_runtime_plugins: [],
      },
    });
  });

  it("renders recommended preset, installs a feature pack, and toggles pro-engineering channel", async () => {
    const user = userEvent.setup();
    renderWithProviders(<FeaturePacksSection />, { locale: "zh-CN" });

    const desktopCard = await screen.findByTestId("host-preset-echo_os_desktop");
    expect(within(desktopCard).getByText("当前推荐")).toBeVisible();

    expect(screen.queryByTestId("feature-pack-pro_engineering")).toBeNull();

    const devCard = screen.getByTestId("feature-pack-dev_tools");
    await user.click(within(devCard).getByRole("button", { name: "安装套件" }));
    await waitFor(() =>
      expect(apiMocks.installFeaturePack).toHaveBeenCalledWith("dev_tools"),
    );

    await user.click(within(desktopCard).getByRole("button", { name: "一键应用预设" }));
    await waitFor(() =>
      expect(apiMocks.applyPluginPreset).toHaveBeenCalledWith("echo_os_desktop"),
    );

    await user.click(screen.getByRole("switch", { name: "显示专业工程插件源" }));
    expect(
      await screen.findByTestId("feature-pack-pro_engineering"),
    ).toBeVisible();
  });
});
