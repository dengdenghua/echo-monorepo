import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { RemoteAccessWizard } from "./remote-access-wizard";

const untypedGetMock = vi.hoisted(() => vi.fn());
const untypedPostMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/api/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/api/request")>()),
  untypedApi: {
    get: untypedGetMock,
    post: untypedPostMock,
  },
}));

describe("RemoteAccessWizard", () => {
  beforeEach(() => {
    untypedGetMock.mockReset();
    untypedPostMock.mockReset();
  });

  it("shows detected Tailscale domain and saves validated HTTPS origin", async () => {
    let currentRemote = "";
    untypedGetMock.mockImplementation(async () => ({
      provider: currentRemote ? "tailscale" : "none",
      remote_url: currentRemote,
      source: currentRemote ? "saved" : "none",
      lan_http_url: "http://192.168.1.50:8000",
      ios_companion_url: currentRemote
        ? `${currentRemote}/#/assistant-mobile`
        : "http://192.168.1.50:8000/#/assistant-mobile",
      ios_web_push_ready: Boolean(currentRemote),
      tools: {
        tailscale: {
          installed: true,
          suggested_url: "https://echo-nas.tail123.ts.net",
          serve_command: "tailscale serve --bg http://127.0.0.1:8000",
          funnel_command: "tailscale funnel --bg http://127.0.0.1:8000",
        },
        cloudflared: {
          installed: false,
          command: "cloudflared tunnel --url http://127.0.0.1:8000",
        },
      },
    }));

    untypedPostMock.mockImplementation(async (_path: string, opts: { body: { remote_url: string } }) => {
      currentRemote = opts.body.remote_url;
      return {
        provider: "tailscale",
        remote_url: currentRemote,
        source: "saved",
        lan_http_url: "http://192.168.1.50:8000",
        ios_companion_url: `${currentRemote}/#/assistant-mobile`,
        ios_web_push_ready: true,
      };
    });

    renderWithProviders(<RemoteAccessWizard />, { locale: "zh-CN" });

    await waitFor(() =>
      expect(screen.getByTestId("remote-apply-suggested-btn")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("remote-apply-suggested-btn"));
    expect(screen.getByTestId("remote-access-url-input")).toHaveValue(
      "https://echo-nas.tail123.ts.net",
    );

    fireEvent.click(screen.getByTestId("remote-access-save-btn"));
    await waitFor(() =>
      expect(untypedPostMock).toHaveBeenCalledWith(
        "/api/remote-access/config",
        expect.objectContaining({
          body: {
            provider: "tailscale",
            remote_url: "https://echo-nas.tail123.ts.net",
          },
        }),
      ),
    );
  });

  it("rejects insecure http URLs client-side before calling backend", async () => {
    untypedGetMock.mockResolvedValue({
      provider: "none",
      remote_url: "",
      source: "none",
      lan_http_url: "http://192.168.1.50:8000",
      ios_companion_url: "http://192.168.1.50:8000/#/assistant-mobile",
      ios_web_push_ready: false,
      tools: {
        tailscale: {
          installed: false,
          suggested_url: "",
          serve_command: "tailscale serve --bg http://127.0.0.1:8000",
          funnel_command: "tailscale funnel --bg http://127.0.0.1:8000",
        },
      },
    });

    renderWithProviders(<RemoteAccessWizard />, { locale: "en-US" });
    await waitFor(() =>
      expect(screen.getByTestId("remote-access-url-input")).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByTestId("remote-access-url-input"), {
      target: { value: "http://not-https.example.com" },
    });
    fireEvent.click(screen.getByTestId("remote-access-save-btn"));

    expect(screen.getByTestId("remote-access-feedback")).toBeInTheDocument();
    expect(untypedPostMock).not.toHaveBeenCalled();
  });
});
