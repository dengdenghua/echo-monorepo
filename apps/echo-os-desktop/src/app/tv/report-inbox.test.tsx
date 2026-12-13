import { createHash, webcrypto } from "node:crypto";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";
import { TVReportInbox } from "./report-inbox";

const user = vi.hoisted(() => ({ actor_id: "tv-owner" }));
vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user, isAuthenticated: true }),
}));
vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "unavailable" }),
}));
vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: () => ({}),
  startEchoTask: vi.fn(),
}));
vi.mock("@/core/tv/command-channel", () => ({
  startTVCommandChannel: () => () => {},
}));

const markdown = "# Report\n\n<img src='never-load'>\n\n    A - B = -3\n";
const sha256 = createHash("sha256").update(markdown).digest("hex");
const sent = {
  id: "receipt-1",
  status: "sent",
  created_at: "2026-01-01T10:00:00Z",
  acknowledged_at: null,
  report_sha256: sha256,
  fingerprint: "a".repeat(64),
  comparison_id: "review-1",
  thread_id: "thread-1",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const prefix = "/api/comparison-handoffs";
const id = (name: string) => screen.getByTestId("tv-report-" + name);
const code = "ABCD1234ABCD";
const list = vi.fn<() => Promise<Response>>();
const get = vi.fn<() => Promise<Response>>();
const post = vi.fn<(body: unknown) => Promise<Response>>();
const pair = vi.fn<() => Promise<Response>>();

beforeEach(() => {
  localStorage.clear();
  user.actor_id = "tv-owner";
  HTMLElement.prototype.scrollTo = vi.fn();
  vi.stubGlobal("crypto", webcrypto);
  list.mockReset().mockImplementation(async () => json({ items: [sent] }));
  get
    .mockReset()
    .mockImplementation(async () =>
      json({ markdown, sha256, filename: "comparison.md" }),
    );
  pair
    .mockReset()
    .mockImplementation(async () =>
      json({ code, expires_at: new Date(Date.now() + 600_000).toISOString() }),
    );
  post.mockReset().mockImplementation(async () =>
    json({
      ...sent,
      status: "acknowledged",
      acknowledged_at: "2026-01-01T10:03:00Z",
    }),
  );
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(String(url), "http://localhost").pathname;
    if (path === prefix + "/pairing" && init?.method === "POST") return pair();
    if (path === prefix + "/inbox" && init?.cache === "no-store") return list();
    if (path === prefix + "/receipt-1/report" && init?.cache === "no-store")
      return get();
    if (path === prefix + "/receipt-1/acknowledge" && init?.method === "POST")
      return post(JSON.parse(String(init.body)));
    return json({}, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function ready() {
  const view = renderWithProviders(
    <StrictMode>
      <TVReportInbox onClose={vi.fn()} />
    </StrictMode>,
  );
  await screen.findByTestId("tv-report-code");
  await waitFor(() => expect(id("open")).toBeEnabled());
  return view;
}

it("shows the verified difference without rounding or changing the original", async () => {
  const text = [
    "# File comparison",
    "",
    "    Field = shipped",
    "    Review = " + sent.comparison_id,
    "    Approved fingerprint = " + sent.fingerprint,
    "",
    "    A = a.json",
    "    Value = 9007199254740993.10",
    "    SHA-256 = " + "d".repeat(64),
    "",
    "    B = b.json",
    "    Value = 9007199254740993.20",
    "    SHA-256 = " + "e".repeat(64),
    "",
    "    A - B = -0.10",
    "",
  ].join("\n");
  const hash = createHash("sha256").update(text).digest("hex");
  list.mockImplementation(async () =>
    json({ items: [{ ...sent, report_sha256: hash }] }),
  );
  get.mockImplementation(async () =>
    json({ markdown: text, sha256: hash, filename: "report.md" }),
  );
  await ready();
  fireEvent.click(id("open"));
  const line = await screen.findByTestId("tv-report-result");
  expect(line).toHaveTextContent("9007199254740993.10");
  expect(line).toHaveTextContent("A − B = -0.10");
  expect(id("content").textContent).toBe(text);
});

it("reaches the receive action from the launcher with only the remote", async () => {
  const keyboard = userEvent.setup();
  renderWithProviders(<TVPage />, { initialRoute: "/tv" });
  const launcher = screen.getByRole("button", { name: "呼出 Echo" });
  act(() => launcher.focus());
  await keyboard.keyboard("{ArrowUp}{ArrowUp}");
  const actions = screen.getByTestId("tv-moment-bar-expanded");
  expect(actions.contains(document.activeElement)).toBe(true);
  // Optional media shortcuts may appear between voice and the last pill.
  const buttons = actions.querySelectorAll("button[data-tv-focus]");
  for (let i = 1; i < buttons.length; i++)
    await keyboard.keyboard("{ArrowRight}");
  expect(id("preview-receive")).toHaveFocus();
  expect(pair).not.toHaveBeenCalled();
  await keyboard.keyboard("{Enter}");
  expect(await screen.findByTestId("tv-report-code")).toHaveTextContent(code);
  expect(pair).toHaveBeenCalledTimes(1);
});

it("retires a consumed code and keeps a renewed code when older deliveries reappear", async () => {
  const now = Date.now();
  const fresh = { ...sent, created_at: new Date(now - 1000).toISOString() };
  const renewed = "EEFF1234ABCD";
  pair
    .mockResolvedValueOnce(
      json({ code, expires_at: new Date(now + 598_000).toISOString() }),
    )
    .mockResolvedValueOnce(
      json({
        code: renewed,
        expires_at: new Date(now + 600_000).toISOString(),
      }),
    );
  await ready();
  list.mockResolvedValueOnce(json({ items: [fresh] }));
  fireEvent.click(id("refresh"));
  await waitFor(() =>
    expect(screen.queryByTestId("tv-report-code")).toBeNull(),
  );
  expect(pair).toHaveBeenCalledTimes(1);
  list.mockResolvedValueOnce(json({ items: [] }));
  fireEvent.click(id("refresh"));
  await waitFor(() =>
    expect(screen.queryByTestId("tv-report-open")).toBeNull(),
  );
  expect(screen.queryByTestId("tv-report-code")).toBeNull();
  fireEvent.click(id("renew"));
  expect(await screen.findByTestId("tv-report-code")).toHaveTextContent(
    renewed,
  );
  list.mockResolvedValueOnce(json({ items: [fresh] }));
  fireEvent.click(id("refresh"));
  await screen.findByTestId("tv-report-open");
  expect(id("code")).toHaveTextContent(renewed);
  expect(pair).toHaveBeenCalledTimes(2);
});

it("only pairs after TV home activation, catches up after reconnect and requires a separate receipt action", async () => {
  const keyboard = userEvent.setup();
  list.mockRejectedValueOnce(new Error("offline"));
  renderWithProviders(<TVPage />, { initialRoute: "/tv" });
  expect(pair).not.toHaveBeenCalled();
  expect(list).not.toHaveBeenCalled();
  act(() => id("receive").focus());
  await keyboard.keyboard("{Enter}");
  expect(await screen.findByTestId("tv-report-code")).toHaveTextContent(code);
  expect(id("close")).toHaveAttribute("data-tv-back");
  expect(pair).toHaveBeenCalledTimes(1);
  await screen.findByText(/Could not refresh/);
  fireEvent(window, new Event("online"));
  const open = await screen.findByTestId("tv-report-open");
  expect(get).not.toHaveBeenCalled();
  act(() => open.focus());
  await keyboard.keyboard("{Enter}");
  const content = await screen.findByTestId("tv-report-content");
  expect(content.textContent).toBe(markdown);
  expect(content.querySelector("img")).toBeNull();
  expect(content).toHaveFocus();
  expect(content).toHaveAttribute("data-tv-scroll");
  expect(post).not.toHaveBeenCalled();
  expect(JSON.stringify(localStorage)).not.toContain(code);
  expect(JSON.stringify(localStorage)).not.toContain("never-load");
  fireEvent.click(id("confirm"));
  await screen.findByTestId("tv-report-confirmed");
  expect(post).toHaveBeenCalledExactlyOnceWith({ report_sha256: sha256 });
  expect(screen.queryByTestId("tv-report-confirm")).toBeNull();
  fireEvent.click(id("close"));
  expect(screen.queryByTestId("tv-report-content")).toBeNull();
});

it.each(["tampered", "insecure"])(
  "does not expose or confirm a %s report",
  async (failure) => {
    await ready();
    expect(pair).toHaveBeenCalledTimes(1);
    if (failure === "tampered")
      get.mockResolvedValueOnce(
        json({ markdown: markdown + "!", sha256, filename: "fake.md" }),
      );
    else vi.stubGlobal("crypto", {});
    fireEvent.click(id("open"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/verify/);
    expect(screen.queryByTestId("tv-report-content")).toBeNull();
    expect(screen.queryByTestId("tv-report-confirm")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  },
);

it("does not confirm behind a cover and conceals the report on visibility change", async () => {
  await ready();
  fireEvent.click(id("open"));
  await screen.findByTestId("tv-report-confirm");
  id("dialog").setAttribute("inert", "");
  fireEvent.click(id("confirm"));
  id("dialog").removeAttribute("inert");
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent.click(id("confirm"));
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.queryByTestId("tv-report-content")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("drops a late response when switching TV accounts", async () => {
  let release!: (r: Response) => void;
  get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const view = renderWithProviders(<TVPage />, { initialRoute: "/tv" });
  fireEvent.click(id("receive"));
  await screen.findByTestId("tv-report-code");
  fireEvent.click(id("open"));
  expect(get).toHaveBeenCalledTimes(1);
  user.actor_id = "other-owner";
  view.rerender(<TVPage />);
  await act(async () =>
    release(json({ markdown, sha256, filename: "comparison.md" })),
  );
  expect(screen.queryByTestId("tv-report-dialog")).toBeNull();
  expect(screen.queryByTestId("tv-report-content")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("rejects mismatched receipts and clears visible content on session expiry", async () => {
  await ready();
  post.mockResolvedValueOnce(
    json({
      ...sent,
      id: "other",
      status: "acknowledged",
      acknowledged_at: sent.created_at,
    }),
  );
  fireEvent.click(id("open"));
  fireEvent.click(await screen.findByTestId("tv-report-confirm"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/verify receipt/);
  expect(screen.queryByTestId("tv-report-confirmed")).toBeNull();
  list.mockResolvedValueOnce(json({}, 401));
  fireEvent.click(id("refresh"));
  await screen.findByText(/session changed/i);
  expect(screen.queryByTestId("tv-report-content")).toBeNull();
  expect(screen.queryByTestId("tv-report-code")).toBeNull();
});
