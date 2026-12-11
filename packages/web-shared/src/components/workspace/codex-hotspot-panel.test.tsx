import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { CodexHotspotPanel } from "./codex-hotspot-panel";

vi.mock("@/core/auth/api", () => ({
  authHeaders: () => ({}),
  jsonAuthHeaders: () => ({}),
}));
afterEach(() => vi.unstubAllGlobals());

it("only opens on request, enables the hotspot, creates and revokes a bounded invitation", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  let enabled = false;
  let members: unknown[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/enabled"))
      enabled = JSON.parse(String(init?.body)).enabled;
    if (url.endsWith("/members") && init?.method === "POST") {
      expect(JSON.parse(String(init.body))).toEqual({
        label: "同事甲",
        hours: 8,
        max_requests: 100,
        task_engine: "codex",
      });
      members = [
        {
          id: "member1",
          label: "同事甲",
          used: 0,
          max_requests: 100,
          expires: Date.now() / 1000 + 3600,
          revoked: 0,
        },
      ];
      return {
        ok: true,
        json: async () => ({
          id: "member1",
          token: "invitation-only-token",
          task_url: "http://127.0.0.1:8322/members/member1",
          base_url: "http://127.0.0.1:8322/v1",
        }),
      };
    }
    if (url.endsWith("/members/member1")) members = [];
    return { ok: true, json: async () => ({ enabled, members }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithProviders(<CodexHotspotPanel />, { locale: "zh-CN" });
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^共享我的模型/ }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "开启热点" })).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "开启热点" }));
  fireEvent.change(await screen.findByLabelText("同事名称"), {
    target: { value: "同事甲" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建邀请" }));
  const token = await screen.findByLabelText("访问凭证");
  expect(token).toHaveAttribute("type", "password");
  expect(token).toHaveValue("invitation-only-token");
  fireEvent.change(screen.getByLabelText("同事端模型隧道端口"), {
    target: { value: "19444" },
  });
  fireEvent.click(screen.getByRole("button", { name: "复制 Codex 模型配置" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const config = String(writeText.mock.calls[0]?.[0]);
  expect(config).toContain("http://127.0.0.1:19444/v1");
  expect(config).toContain("stream_max_retries = 0");
  expect(config).not.toContain("invitation-only-token");
  fireEvent.click(screen.getByRole("button", { name: "复制 OpenCode 模型配置" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  const openCode = JSON.parse(String(writeText.mock.calls[1]?.[0]));
  expect(openCode.provider.echo_hotspot.npm).toBe("@ai-sdk/openai");
  expect(openCode.provider.echo_hotspot.options.apiKey).toBe("{env:ECHO_HOTSPOT_TOKEN}");
  expect(openCode.provider.echo_hotspot.options.baseURL).toBe("http://127.0.0.1:19444/v1");
  fireEvent.change(screen.getByLabelText("同事端模型隧道端口"), {
    target: { value: "0" },
  });
  fireEvent.click(screen.getByRole("button", { name: "复制 Codex 模型配置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("1 到 65535");
  expect(writeText).toHaveBeenCalledTimes(2);
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() =>
    expect(screen.queryByLabelText("访问凭证")).not.toBeInTheDocument(),
  );
});

it("copies SSH tunnel command without extra status poll, shows usage, and extends quota", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  let statusCalls = 0;
  let patched = false;
  const members = [
    {
      id: "member1",
      label: "同事乙",
      task_engine: "codex",
      allowed_models: ["gpt-5.4"],
      used: 4,
      max_requests: 50,
      expires: Date.now() / 1000 + 3600 * 3,
      revoked: 0,
    },
  ];
  const usage = [
    {
      id: "c1",
      member: "member1",
      mode: "responses",
      status: "completed",
      input_tokens: 120,
      output_tokens: 45,
    },
  ];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/status")) {
      statusCalls += 1;
      return {
        ok: true,
        json: async () => ({ enabled: true, port: 8322, members, usage }),
      };
    }
    if (url.endsWith("/models")) {
      return { ok: true, json: async () => ({ models: ["gpt-5.4"] }) };
    }
    if (url.endsWith("/members") && init?.method === "POST") {
      return {
        ok: true,
        json: async () => ({
          id: "member1",
          token: "tok-ssh",
          task_url: "http://127.0.0.1:8322/members/member1",
          base_url: "http://127.0.0.1:8322/v1",
        }),
      };
    }
    if (url.endsWith("/members/member1") && init?.method === "PATCH") {
      patched = true;
      expect(JSON.parse(String(init.body))).toEqual({
        add_hours: 8,
        add_requests: 50,
      });
      members[0].max_requests = 100;
      return { ok: true, json: async () => members[0] };
    }
    return { ok: true, json: async () => ({ enabled: true, port: 8322, members, usage }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithProviders(<CodexHotspotPanel />, { locale: "zh-CN" });
  fireEvent.click(screen.getByRole("button", { name: /^共享我的模型/ }));
  expect(await screen.findByText(/累计 165 tokens/)).toBeInTheDocument();
  expect(screen.getByText(/限 gpt-5.4/)).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("同事名称"), {
    target: { value: "同事乙" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建邀请" }));
  await screen.findByLabelText("访问凭证");

  const statusBeforeCopy = statusCalls;
  fireEvent.click(screen.getByRole("button", { name: "复制 SSH 隧道命令" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(String(writeText.mock.calls[0]?.[0])).toContain(
    "ssh -N -L 18322:127.0.0.1:8322",
  );
  expect(statusCalls).toBe(statusBeforeCopy);

  fireEvent.click(screen.getByRole("button", { name: "续期 +8h/+50次" }));
  await waitFor(() => expect(patched).toBe(true));
  expect(await screen.findByText(/4\/100/)).toBeInTheDocument();
});
