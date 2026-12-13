import { createHash, webcrypto } from "node:crypto";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { _writeToken } from "@/core/auth/api";

import ReceiveReportPage from "./receive-report-page";

const auth = vi.hoisted(() => ({
  isAuthenticated: true,
  user: { actor_id: "local:owner", is_account_free: false },
  authStatus: { enabled: true },
  logout: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/core/i18n/hooks", () => ({ useI18n: () => ({ locale: "zh-CN" }) }));

const originalLocation = window.location;
const code = "ABCD1234ABCD";
const markdown = "Synthetic delivery contents";
const digest = createHash("sha256").update(markdown).digest("hex");
const sent = {
  id: "entry",
  thread_id: "thread",
  comparison_id: "review",
  report_sha256: digest,
  fingerprint: "a".repeat(64),
  status: "sent",
  created_at: "2025-01-01T00:00:00Z",
  acknowledged_at: null,
};
const pairing = () =>
  Response.json({
    code,
    expires_at: new Date(Date.now() + 600_000).toISOString(),
  });
const report = () =>
  Response.json({ markdown, sha256: digest, filename: "comparison.md" });
const issue = vi.fn<() => Promise<Response>>();
const inbox = vi.fn<() => Promise<Response>>();
const read = vi.fn<() => Promise<Response>>();
const request = vi.fn(async (url: string, init: RequestInit) => {
  const base = "/api/comparison-handoffs";
  if (url === base + "/pairing" && init.method === "POST") return issue();
  if (url === base + "/inbox" && init.cache === "no-store") return inbox();
  if (url === base + "/entry/report" && init.cache === "no-store")
    return read();
  if (url === base + "/entry/acknowledge" && init.method === "POST")
    return Response.json({
      ...sent,
      status: "acknowledged",
      acknowledged_at: new Date().toISOString(),
    });
  return Response.json({}, { status: 404 });
});
const button = (name: string) => screen.getByTestId("tv-report-" + name);

beforeEach(() => {
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_BACKEND_BASE_URL", "");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL("https://echo.example/ui/#/receive-report"),
  });
  auth.isAuthenticated = true;
  auth.authStatus.enabled = true;
  auth.user = { actor_id: "local:owner", is_account_free: false };
  issue.mockReset().mockImplementation(async () => pairing());
  inbox
    .mockReset()
    .mockImplementation(async () => Response.json({ items: [sent] }));
  read.mockReset().mockImplementation(async () => report());
  request.mockClear();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("crypto", webcrypto);
});

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function openInbox() {
  fireEvent.click(button("receive"));
  expect(await screen.findByTestId("tv-report-code")).toHaveTextContent(code);
  await waitFor(() => expect(button("open")).toBeEnabled());
}

async function readReport() {
  await openInbox();
  fireEvent.click(button("open"));
  expect(await screen.findByTestId("tv-report-content")).toHaveTextContent(
    markdown,
  );
}

it("keeps the display operable after confirming and returning with the keyboard", async () => {
  render(<ReceiveReportPage />);
  await readReport();
  expect(button("content")).toHaveFocus();
  fireEvent.keyDown(button("content"), { key: "ArrowRight" });
  expect(button("back")).toHaveFocus();
  fireEvent.keyDown(button("back"), { key: "ArrowRight" });
  expect(button("confirm")).toHaveFocus();
  fireEvent.click(button("confirm"));
  await screen.findByTestId("tv-report-confirmed");
  expect(button("back")).toHaveFocus();
  fireEvent.keyDown(button("back"), { key: "Escape" });
  expect(button("close")).toHaveFocus();
  fireEvent.keyDown(button("close"), { key: "Escape" });
  expect(button("receive")).toHaveFocus();
});

function expectPrivate() {
  expect(screen.queryByTestId("tv-report-item")).toBeNull();
  for (const text of [code, markdown, digest, digest.slice(0, 12)])
    expect(document.body.textContent).not.toContain(text);
}

it("waits for an explicit action and issues one pairing code in Strict Mode", async () => {
  render(
    <StrictMode>
      <ReceiveReportPage />
    </StrictMode>,
  );
  await act(async () => {});
  expect(request).not.toHaveBeenCalled();
  expect(button("receive")).toHaveFocus();
  await openInbox();
  expect(issue).toHaveBeenCalledTimes(1);
  expect(button("close")).toHaveFocus();
  fireEvent.keyDown(button("close"), { key: "Escape" });
  expectPrivate();
  expect(button("receive")).toHaveFocus();
});

it.each(["signed-out", "free-account", "auth-disabled", "desktop"])(
  "keeps the inbox closed for %s",
  async (reason) => {
    if (reason === "signed-out") auth.isAuthenticated = false;
    if (reason === "free-account") auth.user.is_account_free = true;
    if (reason === "auth-disabled") auth.authStatus.enabled = false;
    if (reason === "desktop") window.echo = { isElectron: true };
    render(<ReceiveReportPage />);
    await act(async () => {});
    expect(screen.queryByTestId("tv-report-receive")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expectPrivate();
  },
);

it.each(["logout", "actor", "renewed-login", "service"])(
  "requires another explicit action after a change of %s",
  async (change) => {
    const view = render(<ReceiveReportPage />);
    await readReport();
    if (change === "logout") auth.isAuthenticated = false;
    if (change === "actor") auth.user.actor_id = "local:visitor";
    if (change === "renewed-login") _writeToken("synthetic-session", auth.user);
    if (change === "service")
      vi.stubEnv("VITE_BACKEND_BASE_URL", "https://other.example");
    view.rerender(<ReceiveReportPage />);
    expectPrivate();
    auth.isAuthenticated = true;
    vi.stubEnv("VITE_BACKEND_BASE_URL", "");
    view.rerender(<ReceiveReportPage />);
    await act(async () => {});
    expect(button("receive")).toBeVisible();
    expect(issue).toHaveBeenCalledTimes(1);
    expectPrivate();
  },
);

it("discards a late pairing response when the service changes without a remount", async () => {
  let resolve!: (response: Response) => void;
  issue.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render(<ReceiveReportPage />);
  fireEvent.click(button("receive"));
  await waitFor(() => expect(issue).toHaveBeenCalledTimes(1));
  vi.stubEnv("VITE_BACKEND_BASE_URL", "https://other.example");
  await act(async () => resolve(pairing()));
  expect(await screen.findByRole("alert")).toBeVisible();
  expectPrivate();
  expect(request.mock.calls.every(([url]) => url.startsWith("/api/"))).toBe(
    true,
  );
});

it.each([401, 403])(
  "clears an open report when the server returns %s",
  async (status) => {
    render(<ReceiveReportPage />);
    await readReport();
    inbox.mockResolvedValueOnce(Response.json({}, { status }));
    fireEvent.click(button("refresh"));
    expect(await screen.findByRole("alert")).toBeVisible();
    expectPrivate();
  },
);

it("aborts an unfinished opening on hide and discards its late response", async () => {
  let resolve!: (response: Response) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render(<ReceiveReportPage />);
  await openInbox();
  fireEvent.click(button("open"));
  expect(read).toHaveBeenCalledTimes(1);
  const signal = request.mock.calls.find(([url]) =>
    url.endsWith("/report"),
  )?.[1].signal;
  expect(signal?.aborted).toBe(false);

  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(signal?.aborted).toBe(true);
  expectPrivate();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => resolve(report()));
  expect(button("receive")).toHaveFocus();
  expectPrivate();
  expect(issue).toHaveBeenCalledTimes(1);
});

it.each(["visibilitychange", "pagehide"])(
  "clears an open report on %s",
  async (event) => {
    render(<ReceiveReportPage />);
    await readReport();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(event === "pagehide" ? window : document, new Event(event));
    expectPrivate();
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(button("receive")).toHaveFocus();
    expectPrivate();
    expect(issue).toHaveBeenCalledTimes(1);
    expect(
      request.mock.calls.some(([url]) => url.endsWith("/acknowledge")),
    ).toBe(false);
  },
);
