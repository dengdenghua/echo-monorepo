import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { resolveSubagentIconKind, SubagentRoleGlyph } from "./subagent-icon";

describe("subagent-icon", () => {
  it("maps virtual role and task hints to deterministic vector icon kinds", () => {
    expect(resolveSubagentIconKind("researcher")).toBe("researcher");
    expect(resolveSubagentIconKind("docs-analyst")).toBe("researcher");
    expect(resolveSubagentIconKind("reviewer")).toBe("reviewer");
    expect(resolveSubagentIconKind("deps-auditor")).toBe("reviewer");
    expect(resolveSubagentIconKind("debugger")).toBe("debugger");
    expect(resolveSubagentIconKind("implementer")).toBe("implementer");
    expect(resolveSubagentIconKind("architect")).toBe("architect");
    expect(resolveSubagentIconKind("explorer")).toBe("explorer");
    expect(resolveSubagentIconKind("synthesizer")).toBe("synthesizer");
    expect(resolveSubagentIconKind("Yarrow-7da")).toBe("virtual");
    expect(resolveSubagentIconKind(undefined)).toBe("virtual");
  });

  it("renders a crisp SVG icon with semantic role data attribute and no emoji text", () => {
    const { container } = render(<SubagentRoleGlyph hint="deps-auditor" size="sm" />);
    const badge = container.querySelector('[data-subagent-icon="reviewer"]');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector("svg")).not.toBeNull();
    expect(badge?.textContent).toBe("");
  });
});
