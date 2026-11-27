import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AIMessage, Message } from "@/core/api/types";
import { renderWithProviders } from "@/test/harness";

import {
  extractResultUrl,
  MessageOutputSummary,
} from "./message-output-summary";

const selectArtifact = vi.fn();
const setArtifactsOpen = vi.fn();

vi.mock("../artifacts", () => ({
  useArtifacts: () => ({
    setOpen: setArtifactsOpen,
    autoOpen: false,
    autoSelect: false,
    selectedArtifact: null,
    select: selectArtifact,
  }),
}));

vi.mock("@/core/settings", () => ({
  useLocalSettings: () => [
    {
      display: {
        chat_font_size: "medium",
      },
    },
    vi.fn(),
  ],
}));

describe("extractResultUrl", () => {
  it("matches Cloudflare Pages deploy URLs on *.pages.dev", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "Deployed to https://myapp.pages.dev/ for preview.",
    };
    expect(extractResultUrl([message])).toBe("https://myapp.pages.dev/");
  });

  it("ignores unrelated hosts", () => {
    const message: AIMessage = {
      id: "ai-1",
      type: "ai",
      content: "See https://example.com/docs for details.",
    };
    expect(extractResultUrl([message])).toBeNull();
  });

  it("stops before prose punctuation and renderer markup", () => {
    const message: AIMessage = {
      id: "ai-proxy",
      type: "ai",
      content: "代理地址是 `http://127.0.0.1:1`，但连接失败。",
    };
    expect(extractResultUrl([message])).toBe("http://127.0.0.1:1");
  });

  it("does not expose a failed proxy endpoint as a result link", () => {
    const message: AIMessage = {
      id: "ai-failed-proxy",
      type: "ai",
      content: "代理地址 http://127.0.0.1:1 连接失败。",
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[message]}
        failure={{
          message: "任务未完成",
          detail: "代理连接失败",
          kind: "environment",
        }}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.queryByRole("link", { name: "打开结果" }),
    ).not.toBeInTheDocument();
  });

  it("keeps network authorization actions on an environment-blocked change receipt", () => {
    const onAuthorizeNetwork = vi.fn();
    const human: Message = {
      id: "user-environment",
      type: "human",
      content: "安装依赖并完成改动",
    };
    const changed: AIMessage = {
      id: "ai-environment",
      type: "ai",
      content: "",
      tool_calls: [
        {
          id: "change-environment",
          name: "file_change",
          args: {
            changes: [
              {
                path: "src/config.ts",
                op: "update",
                diff: "--- a/src/config.ts\n+++ b/src/config.ts\n@@\n-old\n+new",
              },
            ],
          },
        },
      ],
    };

    renderWithProviders(
      <MessageOutputSummary
        messages={[changed]}
        turnMessages={[human, changed]}
        failure={{
          message: "环境受限",
          detail: "网络访问未授权",
          kind: "environment",
        }}
        onAuthorizeNetwork={onAuthorizeNetwork}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.click(screen.getByText("授权「常用域名」并重试"));
    fireEvent.click(screen.getByText("授权完整网络并重试"));

    expect(onAuthorizeNetwork).toHaveBeenNthCalledWith(1, "common");
    expect(onAuthorizeNetwork).toHaveBeenNthCalledWith(2, "full");
    expect(
      screen.queryByRole("button", { name: "重试" }),
    ).not.toBeInTheDocument();
  });

  it("locks both network grants while authorization is being persisted", () => {
    const onAuthorizeNetwork = vi.fn();
    renderWithProviders(
      <MessageOutputSummary
        messages={[]}
        turnMessages={[
          { id: "user-environment-busy", type: "human", content: "run" },
        ]}
        failure={{
          message: "Environment blocked",
          detail: "Network access is not authorized",
          kind: "environment",
        }}
        onAuthorizeNetwork={onAuthorizeNetwork}
        authorizingNetworkTier="common"
      />,
      { locale: "en-US" },
    );

    const common = screen.getByRole("button", {
      name: 'Authorize "common domains" and retry',
    });
    const full = screen.getByRole("button", {
      name: "Authorize full network and retry",
    });
    expect(common).toBeDisabled();
    expect(common).toHaveAttribute("aria-busy", "true");
    expect(full).toBeDisabled();
    expect(full).toHaveAttribute("aria-busy", "false");
    fireEvent.click(common);
    fireEvent.click(full);
    expect(onAuthorizeNetwork).not.toHaveBeenCalled();
  });
});
