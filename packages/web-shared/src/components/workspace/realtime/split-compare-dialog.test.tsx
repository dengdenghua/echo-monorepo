import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithProviders } from "@/test/harness";

import {
  parseOpenAiSseDelta,
  SplitCompareDialog,
} from "./split-compare-dialog";

describe("parseOpenAiSseDelta", () => {
  it("extracts content and reasoning deltas and handles [DONE]", () => {
    expect(
      parseOpenAiSseDelta(
        'data: {"choices":[{"delta":{"content":"Hello","reasoning_content":"step 1"}}]}',
      ),
    ).toEqual({ content: "Hello", reasoning: "step 1" });
    expect(parseOpenAiSseDelta("data: [DONE]")).toEqual({ done: true });
    expect(parseOpenAiSseDelta(": keepalive")).toBeNull();
  });
});

describe("SplitCompareDialog", () => {
  it("renders 2 default columns, allows adding up to 4 columns, and accepts prompt input", () => {
    renderWithProviders(
      <SplitCompareDialog open onOpenChange={() => {}} initialPrompt="Compare sorting" />,
      { locale: "en-US" },
    );
    expect(screen.getByTestId("split-compare-dialog")).toBeInTheDocument();
    expect(screen.getAllByTestId("split-compare-column")).toHaveLength(2);
    expect(screen.getByTestId("split-compare-prompt")).toHaveValue("Compare sorting");

    fireEvent.click(screen.getByRole("button", { name: /Add Column/i }));
    expect(screen.getAllByTestId("split-compare-column")).toHaveLength(3);
  });
});
