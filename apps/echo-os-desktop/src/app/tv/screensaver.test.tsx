import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchLivingRoomShowcase = vi.fn();

vi.mock("@/core/tv/family-showcase-api", () => ({
  fetchLivingRoomShowcase: (spaceId: string) => fetchLivingRoomShowcase(spaceId),
}));

import { TVScreensaver } from "./screensaver";

describe("TVScreensaver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prepends big-screen-consented family memory photos with privacy badge", async () => {
    fetchLivingRoomShowcase.mockResolvedValue([
      {
        id: "mem_tv_1",
        title: "海边全家福",
        uri: "https://example.com/beach.jpg",
        captured_at: "2026-12-20",
        chapter: "2026-12",
      },
    ]);

    render(<TVScreensaver slides={[]} onWake={() => undefined} />);

    await waitFor(() => {
      expect(screen.getByTestId("tv-screensaver-family-badge")).toBeInTheDocument();
      expect(screen.getByText("海边全家福")).toBeInTheDocument();
    });
  });
});
