import { createHash, webcrypto } from "node:crypto";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as auth from "@/core/auth/api";
import { downloadTextFile } from "@/core/sharing/download";
import type { FileComparison } from "@/core/uploads/comparisons";
import { renderWithProviders } from "@/test/harness";
import FileComparisonDialog from "./FileComparisonDialog";

vi.mock("@/core/sharing/download", () => ({ downloadTextFile: vi.fn() }));
vi.mock("@/core/agents/active", () => ({ useActiveAgentId: () => "eve" }));

const thread = "t123456789012345678901";
const base = "/api/threads/" + thread;
const upload = (id: string) => ({
  filename: "stock.json",
  size: 120,
  modified: 0,
  path: "private",
  virtual_path: "private",
  artifact_url:
    base + "/artifacts/upload-v2-" + "1".repeat(32) + "-" + id + "/stock.json",
});
const files = [upload("a"), upload("b")];
const review: FileComparison = {
  id: "example",
  status: "pending",
  field: "stock",
  left: {
    name: "stock.json",
    value: "9007199254740993.91",
    sha256: "a".repeat(64),
  },
  right: {
    name: "stock.json",
    value: "9007199254740994",
    sha256: "b".repeat(64),
  },
  fingerprint: "c".repeat(64),
  difference: "-0.09",
  created_at: "2026-01-01T10:00:00Z",
  report_sha256: null,
};
const markdown = "# Verified\n\n-0.09\n";
const sha256 = createHash("sha256").update(markdown).digest("hex");
const approved: FileComparison = {
  ...review,
  status: "approved",
  report_sha256: sha256,
};
const sent = {
  id: "handoff_7",
  comparison_id: approved.id,
  thread_id: thread,
  status: "sent",
  report_sha256: sha256,
  fingerprint: approved.fingerprint,
  created_at: approved.created_at,
  acknowledged_at: null,
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const id = (suffix: string) => screen.getByTestId("comparison-" + suffix);
const change = (suffix: string, value: string) =>
  fireEvent.change(id(suffix), { target: { value } });
const dialog = (isDraft = false) => (
  <FileComparisonDialog threadId={thread} isDraft={isDraft} onClose={vi.fn()} />
);

function Location() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("crypto", webcrypto);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("uploads two files to a new draft, preserves subtraction order and opens its durable thread", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ thread_id: thread, exists: false }))
    .mockResolvedValueOnce(json({ files, success: true }))
    .mockResolvedValueOnce(
      json({ thread_id: thread, values: { title: "New chat" }, metadata: {} }),
    )
    .mockResolvedValueOnce(
      json({ values: { title: "File comparison · stock" } }),
    )
    .mockResolvedValueOnce(json(review));
  renderWithProviders(
    <>
      {dialog(true)}
      <Location />
    </>,
    { initialRoute: "/workspace/realtime/new" },
  );
  await waitFor(() => expect(id("upload")).toBeEnabled());
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.change(id("upload"), {
    target: {
      files: [new File(["{}"], "stock.json"), new File(["{}"], "stock.json")],
    },
  });
  await waitFor(() => expect(id("left")).toHaveValue(upload("a").artifact_url));
  expect(id("right")).toHaveValue(upload("b").artifact_url);
  change("field", "stock");
  fireEvent.click(id("create"));
  await screen.findByTestId("comparison-record");
  await waitFor(() =>
    expect(screen.getByTestId("path")).toHaveTextContent(
      "/workspace/realtime/" + thread,
    ),
  );
  expect(
    fetchMock.mock.calls.map(
      ([path]) => new URL(String(path), "http://localhost").pathname,
    ),
  ).toEqual([
    base + "/exists",
    base + "/uploads",
    "/api/threads",
    base + "/state",
    base + "/comparisons",
  ]);
  const body = (n: number) =>
    JSON.parse(String(fetchMock.mock.calls[n]?.[1]?.body));
  expect(body(2)).toMatchObject({ draft_id: thread });
  expect(body(3)).toMatchObject({
    metadata: { agent: "eve", mode: "chat" },
    values: { title: "File comparison · stock" },
  });
  expect(body(4)).toEqual({
    field: "stock",
    left: upload("a").artifact_url,
    right: upload("b").artifact_url,
    client_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(id("difference")).toHaveTextContent("-0.09");
  expect(id("left-value")).toHaveTextContent(review.left.value);
  expect(id("right-sha256")).toHaveTextContent(review.right.sha256);
  expect(id("fingerprint")).toHaveTextContent(review.fingerprint);
  expect(screen.queryByTestId("comparison-download")).not.toBeInTheDocument();
  expect(screen.queryByTestId("comparison-send-tv")).not.toBeInTheDocument();
});

it("reopens a pending review, binds approval to the observed fingerprint and verifies the downloaded bytes", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [review] }))
    .mockResolvedValueOnce(json(approved))
    .mockResolvedValueOnce(
      json({ filename: "comparison.md", markdown: "tampered", sha256 }),
    )
    .mockResolvedValueOnce(
      json({ filename: "comparison.md", markdown, sha256 }),
    );
  renderWithProviders(dialog());
  const approve = await screen.findByTestId("comparison-approve");
  fireEvent.click(approve);
  fireEvent.click(approve);
  await screen.findByTestId("comparison-download");
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[2]?.[0]).toContain(
    base + "/comparisons/example/decision",
  );
  expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
    decision: "approve",
    expected_fingerprint: review.fingerprint,
  });
  fireEvent.click(id("download"));
  await screen.findByTestId("comparison-error");
  expect(downloadTextFile).not.toHaveBeenCalled();
  fireEvent.click(id("download"));
  await waitFor(() =>
    expect(downloadTextFile).toHaveBeenCalledWith(
      markdown,
      "comparison.md",
      "text/markdown",
    ),
  );
});

it.each([
  [500, /not confirmed/i],
  [422, /top-level number/i],
] as const)(
  "explains comparison failure %s without discarding inputs",
  async (status, hint) => {
    fetchMock
      .mockResolvedValueOnce(json({ files }))
      .mockResolvedValueOnce(json({ items: [] }))
      .mockResolvedValueOnce(json({ detail: "failed" }, status));
    renderWithProviders(dialog());
    await waitFor(() => expect(id("upload")).toBeEnabled());
    change("field", "stock");
    fireEvent.click(id("create"));
    expect(await screen.findByTestId("comparison-error")).toHaveTextContent(
      hint,
    );
    expect(id("field")).toHaveValue("stock");
    expect(id("create")).toBeEnabled();
  },
);

it("blocks stale decisions until refresh and never exposes a report after rejection", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [review] }))
    .mockResolvedValueOnce(json({ detail: "SOURCE_CHANGED" }, 409))
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [review] }))
    .mockResolvedValueOnce(json({ ...review, status: "rejected" }));
  renderWithProviders(dialog());
  fireEvent.click(await screen.findByTestId("comparison-approve"));
  await screen.findByTestId("comparison-error");
  expect(id("approve")).toBeDisabled();
  fireEvent.click(id("refresh"));
  fireEvent.click(await screen.findByTestId("comparison-reject"));
  await waitFor(() =>
    expect(id("record")).toHaveAttribute("data-status", "rejected"),
  );
  expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual({
    decision: "reject",
    expected_fingerprint: review.fingerprint,
  });
  expect(screen.queryByTestId("comparison-download")).not.toBeInTheDocument();
});

it("excludes legacy, remote, oversized and other-thread inputs and reuses a retry key after transport failure", async () => {
  const original = upload("a");
  const candidates = [
    ...files,
    { ...original, artifact_url: base + "/artifacts/legacy.json" },
    { ...original, artifact_url: base + "/artifacts/upload-old/stock.json" },
    {
      ...original,
      artifact_url: "https://example.invalid" + original.artifact_url,
    },
    {
      ...original,
      artifact_url: original.artifact_url.replace(thread, "other"),
    },
    { ...original, size: 1048577 },
  ];
  fetchMock
    .mockResolvedValueOnce(json({ files: candidates }))
    .mockResolvedValueOnce(json({ items: [] }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(json(review));
  renderWithProviders(dialog());
  await waitFor(() =>
    expect(id("left").querySelectorAll("option")).toHaveLength(3),
  );
  fireEvent.click(id("swap"));
  change("field", "stock");
  fireEvent.click(id("create"));
  await screen.findByTestId("comparison-error");
  fireEvent.click(id("create"));
  await screen.findByTestId("comparison-record");
  expect(fetchMock.mock.calls[2]?.[1]?.body).toEqual(
    fetchMock.mock.calls[3]?.[1]?.body,
  );
  expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({
    left: upload("b").artifact_url,
    right: upload("a").artifact_url,
  });
});

it("never downloads after the originating dialog unmounts", async () => {
  let finish!: (v: Response) => void;
  fetchMock
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [approved] }))
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
  const view = renderWithProviders(dialog());
  fireEvent.click(await screen.findByTestId("comparison-download"));
  view.unmount();
  expect(fetchMock.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);
  await act(async () =>
    finish(json({ filename: "comparison.md", markdown, sha256 })),
  );
  expect(downloadTextFile).not.toHaveBeenCalled();
});

it("does not silently treat a missing saved thread as an empty draft", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ detail: "unknown" }, 404))
    .mockResolvedValueOnce(json({ items: [] }));
  renderWithProviders(dialog());
  await screen.findByTestId("comparison-error");
  expect(id("upload")).toBeDisabled();
  expect(id("create")).toBeDisabled();
});

it("keeps approved downloads read-only during an attachment outage and restores edits after refresh", async () => {
  const items = [{ ...review, id: "waiting" }, approved];
  fetchMock
    .mockResolvedValueOnce(json({ detail: "unavailable" }, 503))
    .mockResolvedValueOnce(json({ items }))
    .mockResolvedValueOnce(
      json({ filename: "report.md", markdown: "changed", sha256 }),
    )
    .mockResolvedValueOnce(json({ filename: "report.md", markdown, sha256 }))
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items }));
  renderWithProviders(dialog());
  await screen.findByTestId("comparison-history-only");
  expect(screen.getAllByTestId("comparison-record")).toHaveLength(2);
  for (const action of ["upload", "create", "approve", "reject", "send-tv"])
    expect(id(action)).toBeDisabled();
  fireEvent.click(id("download"));
  await screen.findByTestId("comparison-error");
  expect(downloadTextFile).not.toHaveBeenCalled();
  fireEvent.click(id("download"));
  await waitFor(() =>
    expect(downloadTextFile).toHaveBeenCalledWith(
      markdown,
      "report.md",
      "text/markdown",
    ),
  );
  expect(id("approve")).toBeDisabled();
  expect(id("upload")).toBeDisabled();
  fireEvent.click(id("refresh"));
  await waitFor(() => expect(id("approve")).toBeEnabled());
  expect(id("upload")).toBeEnabled();
  expect(
    screen.queryByTestId("comparison-history-only"),
  ).not.toBeInTheDocument();
});

it.each([401, 403, 404, 409])(
  "never falls back to history on attachment status %i",
  async (status) => {
    fetchMock
      .mockResolvedValueOnce(json({ detail: "blocked" }, status))
      .mockResolvedValueOnce(json({ items: [approved] }));
    renderWithProviders(dialog());
    await screen.findByTestId("comparison-error");
    expect(screen.queryByTestId("comparison-record")).not.toBeInTheDocument();
    expect(id("upload")).toBeDisabled();
  },
);

it.each([
  [json({ files: null }), json({ items: [approved] })],
  [json({}, 503), json({}, 403)],
  [json({}, 503), json({ items: [approved, null] })],
  [json({}, 503), json({ items: [approved, approved] })],
  [json({}, 503), json({ items: [{ ...approved, report_sha256: null }] })],
])(
  "does not expose downloads with missing or invalid data %#",
  async (uploads, history) => {
    fetchMock.mockResolvedValueOnce(uploads).mockResolvedValueOnce(history);
    renderWithProviders(dialog());
    await screen.findByTestId("comparison-error");
    expect(screen.queryByTestId("comparison-record")).not.toBeInTheDocument();
    expect(id("upload")).toBeDisabled();
  },
);

it("drops a read-only download if the login changes while verifying it", async () => {
  const session = vi.spyOn(auth, "getAuthSessionRevision").mockReturnValue(1);
  let finish!: (value: Response) => void;
  try {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(json({ items: [approved] }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    renderWithProviders(dialog());
    fireEvent.click(await screen.findByTestId("comparison-download"));
    session.mockReturnValue(2);
    await act(async () =>
      finish(json({ filename: "report.md", markdown, sha256 })),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("comparison-record")).not.toBeInTheDocument(),
    );
    expect(downloadTextFile).not.toHaveBeenCalled();
  } finally {
    session.mockRestore();
  }
});

it("only sends an approved digest with a one-time code and restores the actual receipt on reopen", async () => {
  const received = {
    ...sent,
    status: "acknowledged",
    acknowledged_at: "2026-01-01T10:01:00Z",
  };
  fetchMock
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [approved] }))
    .mockResolvedValueOnce(json({ items: [] }))
    .mockRejectedValueOnce(new Error("lost response"))
    .mockResolvedValueOnce(json(sent))
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [approved] }))
    .mockResolvedValueOnce(json({ items: [received] }));
  const view = renderWithProviders(dialog());
  const launch = await screen.findByTestId("comparison-send-tv");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  fireEvent.click(launch);
  change("tv-code", "incorrect");
  expect(id("tv-send")).toBeDisabled();
  change("tv-code", "abcD-20f0 8100");
  fireEvent.click(id("tv-send"));
  await screen.findByRole("alert");
  expect(screen.queryByTestId("comparison-tv-status")).not.toBeInTheDocument();
  fireEvent.click(id("tv-send"));
  expect(await screen.findByTestId("comparison-tv-status")).toHaveAttribute(
    "data-status",
    "sent",
  );
  expect(id("tv-code")).toHaveValue("");
  const post = fetchMock.mock.calls[3]!;
  expect(post[0]).toContain(base + "/comparisons/example/handoffs");
  expect(post[1]?.method).toBe("POST");
  expect(JSON.parse(String(post[1]?.body))).toEqual({
    code: "ABCD20F08100",
    client_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    report_sha256: sha256,
  });
  expect(fetchMock.mock.calls[4]?.[1]?.body).toBe(post[1]?.body);
  view.unmount();
  renderWithProviders(dialog());
  fireEvent.click(await screen.findByTestId("comparison-send-tv"));
  expect(await screen.findByTestId("comparison-tv-status")).toHaveAttribute(
    "data-status",
    "confirmed",
  );
  expect(id("tv-status")).toHaveAttribute("data-id", sent.id);
  expect(fetchMock.mock.calls[7]?.[1]?.cache).toBe("no-store");
});

it("never treats an expired pairing or a receipt from a different review as confirmation", async () => {
  fetchMock
    .mockResolvedValueOnce(json({ files }))
    .mockResolvedValueOnce(json({ items: [approved] }))
    .mockResolvedValueOnce(json({ items: [] }))
    .mockResolvedValueOnce(json({ detail: "pairing expired" }, 409))
    .mockResolvedValueOnce(
      json({
        items: [
          {
            ...sent,
            status: "acknowledged",
            acknowledged_at: sent.created_at,
            fingerprint: "a".repeat(64),
          },
        ],
      }),
    );
  renderWithProviders(dialog());
  fireEvent.click(await screen.findByTestId("comparison-send-tv"));
  change("tv-code", "123456789ABC");
  fireEvent.click(id("tv-send"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/code/i);
  fireEvent.click(id("tv-refresh"));
  await screen.findByText(/Could not refresh/);
  expect(screen.queryByTestId("comparison-tv-status")).not.toBeInTheDocument();
});
