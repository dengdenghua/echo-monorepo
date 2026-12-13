import { afterEach, describe, expect, it, vi } from "vitest";

import { acquireLease, renewLease, type FileLease } from "./api";
import { editedText, leaseExpiry, requestTakeover, writeText } from "./files";

vi.mock("@/core/config", () => ({ getBackendBaseURL: () => "" }));
vi.mock("@/core/auth/api", () => ({
  authHeaders: () => ({ Authorization: "Bearer session" }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

function reply(payload: unknown, status = 200) {
  return vi.spyOn(window, "fetch").mockResolvedValueOnce(
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const params = { file_path: "notes.md", holder_id: "owner", ttl_seconds: 60 };
const lease: FileLease = {
  workspace_id: "team",
  lease_id: "lock-1",
  file_path: params.file_path,
  holder_id: params.holder_id,
  acquired_at: 1_700_000_000,
  expires_at: 1_700_000_060.25,
  takeover_requested_by: null,
  kind: "exclusive",
};

describe("workspace file leases", () => {
  it("unwraps the acquired lease and interprets Unix seconds in milliseconds", async () => {
    const fetcher = reply({ lease });
    const result = await acquireLease("team", params);
    expect(result).toEqual(lease);
    expect(leaseExpiry(result.expires_at)).toBe(1_700_000_060_250);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workspaces/team/lease",
      expect.objectContaining({ method: "POST", body: JSON.stringify(params) }),
    );
  });

  it("unwraps the renewed lease with its new deadline and takeover requester", async () => {
    const renewed = {
      ...lease,
      expires_at: 1_700_000_180,
      takeover_requested_by: "member",
    };
    const fetcher = reply({ lease: renewed });
    await expect(renewLease("team", "lock-1", 120)).resolves.toEqual(renewed);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workspaces/team/lease/lock-1/renew",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ttl_seconds: 120 }),
      }),
    );
  });

  it("accepts a flat lease with ISO timestamps and uses the server's default TTL", async () => {
    const flat = {
      ...lease,
      acquired_at: "2026-01-01T08:00:00+08:00",
      expires_at: "2026-01-01T08:01:00+08:00",
      kind: "shared",
    };
    const fetcher = reply(flat);
    const result = await renewLease("team", "lock-1");
    expect(result).toEqual(flat);
    expect(leaseExpiry(result.expires_at)).toBe(Date.UTC(2026, 0, 1, 0, 1));
    expect(fetcher.mock.calls[0]?.[1]?.body).toBe("{}");
  });

  it.each([
    { lease: null },
    { lease: { ...lease, expires_at: null } },
    { lease: { ...lease, takeover_requested_by: true } },
    { ...lease, kind: "invalid" },
  ])("rejects malformed lease response %#", async (payload) => {
    reply(payload);
    await expect(acquireLease("team", params)).rejects.toThrow(
      "Invalid file lease response",
    );
  });

  it("requests takeover of the exact lease without claiming an actor", async () => {
    const fetcher = reply({ lease });
    await requestTakeover("team a", "lock#1");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/workspaces/team%20a/lease/lock%231/takeover",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetcher.mock.calls[0]?.[1]?.body).toBeUndefined();
  });
});

describe("textarea line endings", () => {
  it.each([
    ["one\r\ntwo\r\n", "one\ntwo\n", "one\r\ntwo\r\n"],
    ["one\r\ntwo", "one\nnew\nthree", "one\r\nnew\r\nthree"],
    ["one\r\ntwo\nthree\r", "a\nb\nc\nd\n", "a\r\nb\nc\rd\r\n"],
    ["one\r\ntwo\r\n", "one", "one"],
    ["one\ntwo", "new\ntext\n", "new\ntext\n"],
  ])(
    "restores document line endings after editing %#",
    (original, draft, expected) => {
      expect(editedText(original, draft)).toBe(expected);
    },
  );
});

const errors = {
  changed: "file changed",
  denied: "write denied",
  failed: "write failed",
  locked: (holder: string, seconds: number) =>
    holder + " has " + seconds + " seconds left",
};
const sha = "ab".repeat(32);

describe("workspace writes", () => {
  it.each([
    { expected: null, condition: { create_only: true } },
    { expected: sha, condition: { expected_sha256: sha } },
  ])(
    "sends only the matching write precondition %#",
    async ({ expected, condition }) => {
      const fetcher = reply({ ok: true });
      const content = "updated\r\n";
      await writeText("team", "///folder/notes.md", content, expected, errors);
      expect(fetcher).toHaveBeenCalledWith(
        "/api/fs/write",
        expect.objectContaining({ method: "POST" }),
      );
      const body = fetcher.mock.calls[0]?.[1]?.body;
      expect(JSON.parse(String(body))).toEqual({
        path: "team:/folder/notes.md",
        content,
        ...condition,
      });
    },
  );

  it.each([1_700_000_060.25, "2023-11-14T22:14:20.250Z"])(
    "shows the holder and remaining time on a lease conflict expiring at %s",
    async (expires_at) => {
      vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
      reply({ detail: { ...lease, error: "lease_conflict", expires_at } }, 409);
      await expect(
        writeText("team", "notes.md", "new", sha, errors),
      ).rejects.toThrow("owner has 60.25 seconds left");
    },
  );

  it.each([
    {
      status: 403,
      detail: { ...lease, error: "lease_conflict" },
      message: errors.denied,
    },
    { status: 409, detail: "file changed on disk", message: errors.changed },
    {
      status: 409,
      detail: { error: "lease_conflict" },
      message: errors.changed,
    },
    { status: 500, detail: "internal error", message: errors.failed },
  ])(
    "maps write error $status to $message",
    async ({ status, detail, message }) => {
      reply({ detail }, status);
      await expect(
        writeText("team", "notes.md", "new", sha, errors),
      ).rejects.toThrow(message);
    },
  );
});
