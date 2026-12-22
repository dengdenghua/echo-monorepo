import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ADOPT_COMPARE_WINNER_EVENT,
  SplitCompareDialog,
} from "./split-compare-dialog";

const modelMocks = vi.hoisted(() => ({
  models: [{ name: "gpt-4o", display_name: "GPT-4o" }],
}));

vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({ models: modelMocks.models }),
}));

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({ locale: "en-US" }),
}));

vi.mock("@/core/auth/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/auth/api")>();
  return {
    ...actual,
    getToken: () => "tok-1",
    currentActorId: () => "actor-test",
  };
});

vi.mock("@/core/config", () => ({
  getBackendBaseURL: () => "http://127.0.0.1:8001",
}));

describe("SplitCompareDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("includes recent context messages by default and omits them when toggled off", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Compared answer" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(
      <SplitCompareDialog
        open
        onOpenChange={vi.fn()}
        threadId="thread-cmp"
        initialPrompt="Follow up"
        contextMessages={[
          { role: "user", content: "First question" },
          { role: "assistant", content: "First answer" },
          { role: "user", content: "Follow up" },
        ]}
      />,
    );

    const toggle = screen.getByTestId("split-compare-context-toggle");
    expect(toggle.textContent).toContain("Include recent context");

    fireEvent.click(screen.getByText("Run All"));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

    const firstBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(firstBody.messages).toEqual([
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Follow up" },
    ]);

    const checkbox = toggle.querySelector('input[type="checkbox"]')!;
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByText("Run All"));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(4));

    const thirdBody = JSON.parse(String(fetchSpy.mock.calls[2]?.[1]?.body));
    expect(thirdBody.messages).toEqual([{ role: "user", content: "Follow up" }]);
  });

  it("skips quote fallback when a thread adoption listener prevents default", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Winning output" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const quoteSpy = vi.fn();
    const adoptSpy = vi.fn((e: Event) => e.preventDefault());
    window.addEventListener(ADOPT_COMPARE_WINNER_EVENT, adoptSpy);
    window.addEventListener("echo:quote-message", quoteSpy);

    try {
      render(
        <SplitCompareDialog
          open
          onOpenChange={vi.fn()}
          threadId="thread-cmp"
          initialPrompt="Compare"
        />,
      );
      fireEvent.click(screen.getByText("Run All"));
      const adoptButtons = await screen.findAllByText("Adopt Winner");
      fireEvent.click(adoptButtons[0]!);
      expect(adoptSpy).toHaveBeenCalledTimes(1);
      expect(quoteSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(ADOPT_COMPARE_WINNER_EVENT, adoptSpy);
      window.removeEventListener("echo:quote-message", quoteSpy);
    }
  });

  it("quotes the submitted prompt and answer, even after another edit", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ choices: [{ message: { content: "Answer B" } }] }),
    );
    const onClose = vi.fn();
    const quote = vi.fn((e: Event) => e.preventDefault());
    render(<SplitCompareDialog open threadId="thread-cmp" initialPrompt="A" onOpenChange={onClose} />);
    const prompt = screen.getByTestId("split-compare-prompt");
    fireEvent.change(prompt, { target: { value: "Question B" } });
    fireEvent.click(screen.getByText("Run All"));
    const [adopt] = await screen.findAllByText("Adopt Winner");
    fireEvent.change(prompt, { target: { value: "Question C" } });
    fireEvent.click(adopt!);
    expect(onClose).not.toHaveBeenCalled();
    window.addEventListener("echo:quote-message", quote, { once: true });
    fireEvent.click(adopt!);
    const quoted = (quote.mock.calls[0]?.[0] as CustomEvent).detail.text;
    expect(quoted).toContain("Question B");
    expect(quoted).toContain("Answer B");
    expect(quoted).not.toContain("Question C");
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it("retries only a single column when its retry button is clicked", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "Column reply" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(
      <SplitCompareDialog
        open
        onOpenChange={vi.fn()}
        threadId="thread-cmp"
        initialPrompt="Compare latency"
      />,
    );

    const retryButtons = await screen.findAllByTestId("split-compare-retry-col");
    expect(retryButtons).toHaveLength(2);
    fireEvent.click(retryButtons[0]!);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  });

  it("deduplicates model options and defaults columns to two distinct targets", async () => {
    const previous = modelMocks.models;
    modelMocks.models = [
      { name: "gemini-3.5-flash-lite::1m", display_name: "Gemini 3.5 Flash Lite" },
      { name: "gemini-3.5-flash-lite", display_name: "Gemini 3.5 Flash Lite" },
      { name: "gemini-3.5-pro", display_name: "Gemini 3.5 Pro" },
    ];
    try {
      render(
        <SplitCompareDialog
          open
          onOpenChange={vi.fn()}
          threadId="thread-cmp"
          initialPrompt="Compare distinct models"
        />,
      );
      const selects = await screen.findAllByRole("combobox");
      expect(selects.length).toBeGreaterThanOrEqual(2);
      const firstSelect = selects[0]!;
      const secondSelect = selects[1]!;
      const flashOptions = Array.from(firstSelect.querySelectorAll("option")).filter(
        (opt) => opt.textContent?.toLowerCase().includes("gemini 3.5 flash lite"),
      );
      expect(flashOptions).toHaveLength(1);
      expect(flashOptions[0]?.value).toBe("model:gemini-3.5-flash-lite");
      expect((firstSelect as HTMLSelectElement).value).toBe("model:gemini-3.5-flash-lite");
      expect((secondSelect as HTMLSelectElement).value).toBe("model:gemini-3.5-pro");
    } finally {
      modelMocks.models = previous;
    }
  });
});
