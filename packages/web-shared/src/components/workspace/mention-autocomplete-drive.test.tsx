import { useState } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { useI18n } from "@/core/i18n/hooks";
import { encodeDriveReferenceUri } from "@/core/organizations/drive-mention";
import type * as OrgApi from "@/core/organizations/api";
import {
  MentionAutocompletePopup,
  useMentionAutocomplete,
} from "./mention-autocomplete";

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  searchAllOrgDriveFiles: vi.fn(),
}));

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof import("@/core/api/request")>()),
  apiGet: mocks.apiGet,
}));

vi.mock("@/core/organizations/api", async (original) => ({
  ...(await original<typeof OrgApi>()),
  searchAllOrgDriveFiles: mocks.searchAllOrgDriveFiles,
}));

function TestComposerHarness({ onChangeSpy }: { onChangeSpy: (val: string) => void }) {
  const { locale } = useI18n();
  const [value, setValue] = useState("");
  const { isOpen, items, selectedIndex, isLoading, mentionQuery, handleKeyDown, selectItem } =
    useMentionAutocomplete({
      locale,
      value,
      onChange: (next) => {
        setValue(next);
        onChangeSpy(next);
      },
      workDir: ".",
      debounceMs: 10,
    });

  return (
    <div className="relative">
      <textarea
        aria-label="chat-input"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          onChangeSpy(e.target.value);
        }}
        onKeyDown={handleKeyDown}
      />
      {isOpen && (
        <MentionAutocompletePopup
          items={items}
          selectedIndex={selectedIndex}
          isLoading={isLoading}
          mentionQuery={mentionQuery}
          onSelect={selectItem}
        />
      )}
    </div>
  );
}

describe("MentionAutocomplete Enterprise Drive integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiGet.mockResolvedValue({ items: [], candidates: [] });
    mocks.searchAllOrgDriveFiles.mockResolvedValue({
      query: "预算",
      mode: "hybrid",
      hits: [
        {
          drive_id: "builtin",
          org_id: "org-1",
          org_name: "瑞钡健康",
          space: "shared",
          scope_id: "",
          rel_path: "finance/Q4财务预算报告.md",
          file_name: "Q4财务预算报告.md",
          mime_type: "text/markdown",
          snippet: "...核准 Q4 预算总额...",
          score: 3.2,
          semantic_score: 0.78,
          match_mode: "hybrid",
          size: 1024,
          uploaded_by: "alice",
          updated_at: 1700000000,
        },
      ],
    });
  });

  it("accepts valid API suggestions, skips malformed rows and inserts only one @", async () => {
    mocks.apiGet.mockResolvedValue({
      items: [
        { type: "agent", value: 42, label: "Broken" },
        { type: "agent", value: "@agent:eve", label: "Eve", description: "", icon: "agent" },
      ],
    });
    const onChangeSpy = vi.fn();
    renderWithProviders(<TestComposerHarness onChangeSpy={onChangeSpy} />, {
      locale: "en-US",
    });
    fireEvent.change(screen.getByLabelText("chat-input"), { target: { value: "Hi @" } });
    expect(await screen.findByText("Local library")).toBeVisible();
    expect(screen.getByText("Organization drive")).toBeVisible();
    expect(screen.queryByText("Broken")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Eve"));
    expect(onChangeSpy).toHaveBeenLastCalledWith("Hi @agent:eve ");
  });

  it("keeps non-BMP characters intact in a drive reference", () => {
    const target = {
      org_id: "o", drive_id: "builtin", space: "shared", scope_id: "", path: "📈.md",
    };
    const encoded = encodeDriveReferenceUri(target).slice("echo-drive:".length);
    expect(JSON.parse(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")))).toEqual(target);
  });

  it("keeps valid sessions when the generic response or another candidate is malformed", async () => {
    mocks.apiGet.mockImplementation(async (path: string) =>
      path === "/api/subagents/sessions"
        ? { candidates: [null, { session_id: 12 }, { session_id: "abc123", label: "Design" }] }
        : null,
    );
    const onChangeSpy = vi.fn();
    renderWithProviders(<TestComposerHarness onChangeSpy={onChangeSpy} />, {
      locale: "en-US",
    });
    fireEvent.change(screen.getByLabelText("chat-input"), { target: { value: "@session:design" } });
    fireEvent.click(await screen.findByText("Design"));
    expect(onChangeSpy).toHaveBeenLastCalledWith("@[Design](echo-session:ImFiYzEyMyI) ");
  });

  it("queries /api/org-drive/search-all for @drive: and inserts canonical echo-drive token", async () => {
    const onChangeSpy = vi.fn();
    renderWithProviders(<TestComposerHarness onChangeSpy={onChangeSpy} />, {
      locale: "zh-CN",
    });

    const input = screen.getByLabelText("chat-input");
    fireEvent.change(input, { target: { value: "@drive:预算" } });

    await waitFor(() =>
      expect(mocks.searchAllOrgDriveFiles).toHaveBeenCalledWith(
        expect.objectContaining({ q: "预算", mode: "hybrid" }),
        expect.any(AbortSignal),
      ),
    );

    const hitButton = await screen.findByText("Q4财务预算报告.md");
    expect(screen.getByText(/瑞钡健康 · 全员共享/)).toBeInTheDocument();

    fireEvent.click(hitButton);
    expect(onChangeSpy).toHaveBeenLastCalledWith(
      expect.stringMatching(/^@\[Q4财务预算报告\.md\]\(echo-drive:[A-Za-z0-9_-]+\) $/),
    );
  });

  it("surfaces inline enterprise drive hits on natural 2+ char @queries", async () => {
    const onChangeSpy = vi.fn();
    renderWithProviders(<TestComposerHarness onChangeSpy={onChangeSpy} />, {
      locale: "zh-CN",
    });

    const input = screen.getByLabelText("chat-input");
    fireEvent.change(input, { target: { value: "@预算" } });

    await waitFor(() =>
      expect(mocks.searchAllOrgDriveFiles).toHaveBeenCalledWith(
        expect.objectContaining({ q: "预算" }),
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText("Q4财务预算报告.md")).toBeInTheDocument();
  });
});
