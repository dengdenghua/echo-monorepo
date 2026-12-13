import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MODULE_ICONS } from "./module-icons";
import {
  RAIL_ICONS,
  RailAssistantIcon,
  RailAutomationIcon,
  RailHubIcon,
  RailKnowledgeIcon,
} from "./rail-icons";

describe("RAIL_ICONS geometric duotone system", () => {
  it("renders unique accessible SVG silhouettes with duotone layers across all 13 rail icons", () => {
    const entries = Object.entries(RAIL_ICONS);
    expect(entries).toHaveLength(13);

    const seenNames = new Set<string>();
    for (const [key, Icon] of entries) {
      const { container } = render(<Icon className="custom-rail-test" />);
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("viewBox", "0 0 24 24");
      expect(svg).toHaveAttribute("data-rail-icon", key);
      expect(svg).toHaveClass("echo-rail-icon", "custom-rail-test");

      const duotoneLayers = svg?.querySelectorAll("[data-rail-duotone='true']");
      if (key !== "add-tab") {
        expect(duotoneLayers?.length ?? 0).toBeGreaterThanOrEqual(1);
      }
      seenNames.add(key);
    }

    expect(seenNames.size).toBe(13);
  });

  it("keeps MODULE_ICONS shared rail/drawer slots synchronized", () => {
    expect(MODULE_ICONS.hr).toBe(RailHubIcon);
    expect(MODULE_ICONS.assistant).toBe(RailAssistantIcon);
    expect(MODULE_ICONS.intelligence).toBe(RailAutomationIcon);
    expect(MODULE_ICONS.knowledge).toBe(RailKnowledgeIcon);
  });
});
