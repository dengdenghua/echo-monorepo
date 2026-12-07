import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { SessionContextSection } from "./session-status-sections";

describe("SessionContextSection", () => {
  it("renders dynamic model-scaled keepRecentTurns instead of a hardcoded 12", () => {
    const { rerender } = renderWithProviders(
      <SessionContextSection
        inMenu={false}
        status={{
          contextTokens: 12_000,
          maxContextTokens: 64_000,
          contextSegments: [],
          isCompressingContext: false,
          onCompressContext: vi.fn(),
          modelLabel: "chatgpt/gpt-5",
          turnCount: 3,
          measured: true,
          keepRecentTurns: 6,
          autoCompactTokens: 57_600,
        }}
      />,
    );

    expect(screen.getByText(/3\/6/)).toBeTruthy();

    rerender(
      <SessionContextSection
        inMenu={false}
        status={{
          contextTokens: 12_000,
          maxContextTokens: 1_000_000,
          contextSegments: [],
          isCompressingContext: false,
          onCompressContext: vi.fn(),
          modelLabel: "gpt-4.1",
          turnCount: 3,
          measured: true,
          keepRecentTurns: 16,
          autoCompactTokens: 900_000,
        }}
      />,
    );

    expect(screen.getByText(/3\/16/)).toBeTruthy();
  });
});
