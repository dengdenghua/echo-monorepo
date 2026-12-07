import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRef, useState } from "react";
import { renderWithProviders } from "@/test/harness";

import {
  MentionAutocompletePopup,
  useMentionAutocomplete,
} from "./mention-autocomplete";

function EscapeMentionHarness() {
  const [value, setValue] = useState("hi @");
  const ref = useRef<HTMLTextAreaElement>(null);
  const mention = useMentionAutocomplete({
    value,
    onChange: setValue,
    textareaRef: ref,
  });
  return (
    <div>
      <textarea
        ref={ref}
        aria-label="draft"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={mention.handleKeyDown}
      />
      <div data-testid="mention-open">{mention.isOpen ? "open" : "closed"}</div>
    </div>
  );
}

describe("skill pack mentions", () => {
  it("keeps @mention popup dismissed on Escape at end of draft", () => {
    renderWithProviders(<EscapeMentionHarness />, { locale: "en-US" });
    expect(screen.getByTestId("mention-open")).toHaveTextContent("open");
    fireEvent.keyDown(screen.getByLabelText("draft"), { key: "Escape" });
    expect(screen.getByTestId("mention-open")).toHaveTextContent("closed");
  });

  it("describes a pack in the reader's language", () => {
    renderWithProviders(
      <MentionAutocompletePopup
        selectedIndex={0}
        items={[
          {
            type: "pack",
            label: "research",
            value: "@pack:research",
            description: "Bundled skills: web_search, fetch_url",
            icon: "pack",
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("技能组：web_search, fetch_url")).toBeVisible();
    expect(screen.queryByText(/Bundled skills/)).toBeNull();
  });
});
