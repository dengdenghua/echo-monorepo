import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import {
  TEAM_RESPONSE_MODES,
  TeamModePicker,
  normalizeTeamResponseMode,
  serveMeshForMode,
} from "./team-mode-picker";

afterEach(() => {
  cleanup();
});

describe("TeamModePicker (2-mode convergence)", () => {
  it("exposes only Mention-only and Team-collab modes and normalizes legacy swarm", () => {
    expect(TEAM_RESPONSE_MODES).toEqual(["chat", "cluster"]);
    expect(normalizeTeamResponseMode("swarm")).toBe("cluster");
    expect(normalizeTeamResponseMode("project")).toBe("chat");
    expect(serveMeshForMode("cluster")).toBeUndefined();
    expect(serveMeshForMode("chat")).toBeUndefined();
  });

  it("renders only 按需点名 and 团队协作 options in the dropdown", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(
      <TeamModePicker value="swarm" onChange={onChange} ariaLabel="协作模式" />,
      { locale: "zh-CN" },
    );

    const trigger = screen.getByTestId("team-mode-picker");
    expect(trigger).toHaveTextContent("团队协作");

    await user.click(trigger);

    expect(await screen.findByTestId("team-mode-chat")).toHaveTextContent(
      "按需点名",
    );
    expect(screen.getByTestId("team-mode-cluster")).toHaveTextContent(
      "团队协作",
    );
    expect(screen.queryByTestId("team-mode-swarm")).toBeNull();
    expect(screen.queryByText("并行共创")).toBeNull();
  });
});
