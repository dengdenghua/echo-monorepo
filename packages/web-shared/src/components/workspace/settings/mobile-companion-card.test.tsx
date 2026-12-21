import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { MobileCompanionCard } from "./mobile-companion-card";

const untypedGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/api/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/api/request")>()),
  untypedApi: {
    get: untypedGetMock,
  },
}));

vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <div data-testid="mock-qr" data-value={value} />
  ),
}));

describe("MobileCompanionCard", () => {
  beforeEach(() => {
    untypedGetMock.mockReset();
  });

  it("renders dual-route pairing QR and host-served APK QR when both are available", async () => {
    untypedGetMock.mockImplementation(async (path: string) => {
      if (path === "/api/tentacle/join-info") {
        return {
          lan_ip: "192.168.1.50",
          ws_url: "ws://192.168.1.50:8765",
          host_name: "Echo-Study-PC",
          role: "echo-ai",
          ios_companion_url: "https://echo-pc.tail123.ts.net/#/assistant-mobile",
          connect_string: "echo://join?ws=ws%3A%2F%2F192.168.1.50%3A8765&http=http%3A%2F%2F192.168.1.50%3A8000",
        };
      }
      if (path === "/api/mobile/latest") {
        return {
          available: true,
          versionName: "1.2.0",
          abi: "universal",
          isSlim: true,
          variant: "slim",
          sizeBytes: 47_990_269,
          filename: "EchoMobile_v1.2.0_vc19_slim_universal.apk",
          url: "/api/mobile/download",
          lanUrl: "http://192.168.1.50:8000/api/mobile/download",
        };
      }
      return null;
    });

    renderWithProviders(<MobileCompanionCard />, { locale: "zh-CN" });

    await waitFor(() =>
      expect(screen.getByTestId("mobile-companion-copy-btn")).toBeInTheDocument(),
    );
    const qrs = screen.getAllByTestId("mock-qr");
    expect(qrs).toHaveLength(3);
    expect(screen.getByTestId("mobile-ios-companion-qr")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-apk-slim-badge")).toHaveTextContent("Slim · 45.8 MB");
    expect(screen.getByTestId("mobile-ios-https-badge")).toHaveTextContent("HTTPS");
    expect(qrs[0]).toHaveAttribute(
      "data-value",
      "echo://join?ws=ws%3A%2F%2F192.168.1.50%3A8765&http=http%3A%2F%2F192.168.1.50%3A8000",
    );
    expect(qrs[1]).toHaveAttribute(
      "data-value",
      "http://192.168.1.50:8000/api/mobile/download",
    );
    expect(qrs[2]).toHaveAttribute(
      "data-value",
      "https://echo-pc.tail123.ts.net/#/assistant-mobile",
    );
    expect(screen.getByText("echo-ai")).toBeInTheDocument();
  });

  it("shows empty APK staging hint gracefully when no APK is staged", async () => {
    untypedGetMock.mockImplementation(async (path: string) => {
      if (path === "/api/tentacle/join-info") {
        return {
          lan_ip: "192.168.1.50",
          connect_string: "echo://join?ws=ws%3A%2F%2F192.168.1.50%3A8765",
        };
      }
      return { available: false };
    });

    renderWithProviders(<MobileCompanionCard />, { locale: "zh-CN" });

    await waitFor(() =>
      expect(screen.getByTestId("mobile-apk-empty-hint")).toBeInTheDocument(),
    );
  });
});
