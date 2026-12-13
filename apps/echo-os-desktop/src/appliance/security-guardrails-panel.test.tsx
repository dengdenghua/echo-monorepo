import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as auth from "@/core/auth/api";

import { SecurityGuardrailsPanel } from "./security-guardrails-panel";
import {
  fetchGuardrailsPosture,
  saveEmbedProxyPolicy,
  saveGuardrailsPolicy,
} from "./security-guardrails";

describe("SecurityGuardrailsPanel", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps appliance requests same-origin and forwards auth, CSRF and cancellation", async () => {
    const controller = new AbortController();
    const token = vi.spyOn(auth, "getToken").mockReturnValue("guardrail-fixture");
    document.cookie = "csrf_token=csrf-fixture; path=/";
    try {
      fetchMock.mockResolvedValueOnce(new Response("{}"));
      await fetchGuardrailsPosture(controller.signal);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/appliance/guardrails/posture",
        expect.objectContaining({
          signal: controller.signal,
          headers: expect.objectContaining({ Authorization: "Bearer guardrail-fixture" }),
        }),
      );
      fetchMock.mockResolvedValueOnce(new Response("{}"));
      await saveGuardrailsPolicy({ requireHighRiskApproval: true });
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/appliance/guardrails/policy",
        expect.objectContaining({
          method: "PUT",
          headers: expect.objectContaining({
            Authorization: "Bearer guardrail-fixture",
            "X-CSRF-Token": "csrf-fixture",
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({ requireHighRiskApproval: true }),
        }),
      );
    } finally {
      token.mockRestore();
      document.cookie = "csrf_token=; max-age=0; path=/";
    }
  });

  it("retains API denial detail and hides non-JSON error bodies", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "operator only" }), { status: 403 }),
    );
    await expect(saveGuardrailsPolicy({ requireHighRiskApproval: true })).rejects.toThrow(
      "operator only",
    );
    fetchMock.mockResolvedValueOnce(new Response("proxy error", { status: 502 }));
    await expect(saveEmbedProxyPolicy({ enabled: false })).rejects.toThrow(
      "保存应用代理网关策略失败",
    );
  });

  it("loads live posture, saves embed proxy + guardrails policies, and launches proxied windows", async () => {
    const posturePayload = {
      score: 9.2,
      grade: "S",
      items: [
        {
          id: "embedProxy",
          title: "同源应用代理网关",
          status: "active",
          summary: "自动剥离防嵌套头",
          metric: "内网放行 + 0 个外网白名单",
        },
      ],
      policy: {
        workspacePathAllowlist: [],
        networkDomainAllowlist: [],
        requireHighRiskApproval: true,
        clipboardRelayEnabled: true,
        browserRelayEnabled: true,
        auditRetentionDays: 90,
      },
      embedProxyPolicy: {
        enabled: true,
        allowPrivateLan: true,
        allowedOrigins: [],
        stripFrameHeaders: true,
      },
    };

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/appliance/guardrails/posture") {
        return new Response(JSON.stringify(posturePayload), { status: 200 });
      }
      if (url === "/api/appliance/embed-proxy/policy" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        posturePayload.embedProxyPolicy.allowedOrigins = body.allowedOrigins;
        return new Response(JSON.stringify(posturePayload.embedProxyPolicy), { status: 200 });
      }
      if (url === "/api/appliance/guardrails/policy" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        posturePayload.policy = { ...posturePayload.policy, ...body };
        return new Response(JSON.stringify(posturePayload.policy), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const onOpenProxiedWindow = vi.fn();
    render(
      <SecurityGuardrailsPanel
        isDeviceOperator
        onOpenProxiedWindow={onOpenProxiedWindow}
      />,
    );

    const scoreBadge = await screen.findByTestId("guardrails-posture-score");
    expect(scoreBadge.textContent).toContain("9.2");
    expect(scoreBadge.textContent).toContain("S");

    // Add allowlisted origin and save
    fireEvent.change(screen.getByTestId("embed-origin-input"), {
      target: { value: "https://docs.example.com" },
    });
    fireEvent.click(screen.getByTestId("add-embed-origin-btn"));
    fireEvent.click(screen.getByTestId("save-embed-proxy-policy"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/appliance/embed-proxy/policy",
        expect.objectContaining({
          method: "PUT",
          body: expect.stringContaining("https://docs.example.com"),
        }),
      );
    });

    // Add workspace path and save
    fireEvent.change(screen.getByTestId("workspace-path-input"), {
      target: { value: "E:/AGENT/echo-monorepo" },
    });
    fireEvent.click(screen.getByTestId("add-workspace-path-btn"));
    fireEvent.click(screen.getByTestId("save-guardrails-policy"));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/appliance/guardrails/policy",
        expect.objectContaining({
          method: "PUT",
          body: expect.stringContaining("E:/AGENT/echo-monorepo"),
        }),
      );
    });

    // Launch proxied window
    fireEvent.change(screen.getByTestId("launch-proxy-url-input"), {
      target: { value: "https://docs.example.com/guide" },
    });
    fireEvent.click(screen.getByTestId("launch-proxy-window-btn"));
    expect(onOpenProxiedWindow).toHaveBeenCalledWith(
      "https://docs.example.com/guide",
      "docs.example.com",
    );

    // Curated proxy app preset one-tap launch
    expect(screen.getByTestId("curated-proxy-apps")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("curated-proxy-launch-echo-preview"));
    expect(onOpenProxiedWindow).toHaveBeenCalledWith(
      expect.stringContaining("/api/appliance/embed-proxy/selftest"),
      "代理网关穿透自检",
    );
  });
});
