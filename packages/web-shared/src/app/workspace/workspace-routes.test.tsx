import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { createWorkspaceRoute } from "./workspace-routes";

vi.mock("@/app/workspace/layout", () => ({
  default: () => {
    const location = useLocation();
    return (
      <div>
        <div data-testid="ws-path">{`${location.pathname}${location.search}`}</div>
        <Outlet />
      </div>
    );
  },
}));

vi.mock("@/components/workspace/assistant-thread-alias", () => ({
  AssistantThreadAlias: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="assistant-alias-wrapper">{children}</div>
  ),
}));

vi.mock("@/app/workspace/realtime/[thread_id]/page", () => ({
  default: () => <div data-testid="chat-page">Chat</div>,
}));

vi.mock("./devices/page", () => ({
  default: () => <div data-testid="devices-page">Devices</div>,
}));

vi.mock("./organizations/page", () => ({
  default: () => <div data-testid="organizations-page">Organizations</div>,
}));

vi.mock("./mail/page", () => ({
  default: () => <div data-testid="mail-page">Mail</div>,
}));

vi.mock("./agents/page", () => ({
  default: () => <div data-testid="agents-page">Agents</div>,
}));

function renderWorkspaceRoute(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Suspense fallback={<div>loading</div>}>
        <Routes>
          {createWorkspaceRoute()}
          <Route path="*" element={<div data-testid="fallback">Fallback</div>} />
        </Routes>
      </Suspense>
    </MemoryRouter>,
  );
}

describe("createWorkspaceRoute", () => {
  it("renders devices, organizations, and mail workspace pages", async () => {
    const first = renderWorkspaceRoute("/workspace/devices");
    expect(await screen.findByTestId("devices-page")).toBeInTheDocument();
    first.unmount();

    const second = renderWorkspaceRoute("/workspace/organizations");
    expect(await screen.findByTestId("organizations-page")).toBeInTheDocument();
    second.unmount();

    renderWorkspaceRoute("/workspace/mail");
    expect(await screen.findByTestId("mail-page")).toBeInTheDocument();
  });

  it("redirects /workspace/mobile to /workspace/devices and wraps chat routes in AssistantThreadAlias", async () => {
    const mobile = renderWorkspaceRoute("/workspace/mobile");
    expect(await screen.findByTestId("devices-page")).toBeInTheDocument();
    expect(screen.getByTestId("ws-path")).toHaveTextContent("/workspace/devices");
    mobile.unmount();

    renderWorkspaceRoute("/workspace/realtime/echo-assistant");
    expect(await screen.findByTestId("assistant-alias-wrapper")).toBeInTheDocument();
    expect(screen.getByTestId("chat-page")).toBeInTheDocument();
  });

  it("redirects /workspace/hub to /workspace/agents while preserving query params", async () => {
    renderWorkspaceRoute("/workspace/hub?tab=engines");
    expect(await screen.findByTestId("agents-page")).toBeInTheDocument();
    expect(screen.getByTestId("ws-path")).toHaveTextContent(
      "/workspace/agents?tab=engines&surface=chat",
    );
  });
});
