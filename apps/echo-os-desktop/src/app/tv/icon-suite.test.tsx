import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import {
  ECHO_GLASS_ICON_IDS,
  TV_TILE_ICONS,
} from "@/core/icons/echo-glass-icons";
import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";

vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: async () => [],
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));

vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "ready" }),
}));

vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: () => ({ projection: { tasks: [] }, refresh: vi.fn() }),
  startEchoTask: vi.fn(),
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-icon-test" } }),
  useOptionalAuth: () => ({ user: { actor_id: "tv-icon-test" } }),
}));

beforeEach(() => {
  localStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
});

describe("Echo Liquid Glass icon suite", () => {
  it.each(ECHO_GLASS_ICON_IDS)(
    "renders %s in both square and tv modes with pure vector geometry (zero blur filters)",
    (id) => {
      const square = render(<EchoAppIcon icon={id} variant="square" />);
      const squareSvg = square.container.querySelector("svg")!;
      expect(squareSvg).toBeInTheDocument();
      expect(square.container.querySelector("filter, feGaussianBlur")).toBeNull();

      const tv = render(<EchoAppIcon icon={id} variant="tv" />);
      const tvSvg = tv.container.querySelector("svg")!;
      expect(tvSvg).toBeInTheDocument();
      expect(tv.container.querySelector("filter, feGaussianBlur")).toBeNull();
    },
  );

  it("gives all 12 TV tiles 3 parallax depth planes and distinct neighbor palettes", () => {
    const orderedKeys = Object.keys(TV_TILE_ICONS) as Array<
      keyof typeof TV_TILE_ICONS
    >;
    const topStops: string[] = [];

    for (const key of orderedKeys) {
      const { container } = render(
        <EchoAppIcon icon={TV_TILE_ICONS[key].icon} variant="tv" />,
      );
      expect(container.querySelector("g.tv-layer-back")).toBeInTheDocument();
      expect(container.querySelector("g.tv-layer-mid")).toBeInTheDocument();
      expect(container.querySelector("g.tv-layer-front")).toBeInTheDocument();

      const bgGrad = container.querySelector('linearGradient[id$="-bg"]');
      const firstStop = bgGrad?.querySelector("stop")?.getAttribute("stop-color");
      expect(firstStop).toBeTruthy();
      topStops.push(firstStop!);
    }

    // All 12 TV tiles have unique top gradient colors (no adjacent horizontal/vertical repeats).
    expect(new Set(topStops).size).toBe(orderedKeys.length);
  });

  it("clips monitor waves, TV picture scene, and desktop flower card with <clipPath>", () => {
    for (const id of ["monitor", "picture", "flower"] as const) {
      const { container } = render(
        <EchoAppIcon
          icon={id}
          variant={id === "flower" ? "square" : "tv"}
        />,
      );
      expect(
        container.querySelectorAll('clipPath[id*="-xc"]').length,
      ).toBeGreaterThan(0);
    }
  });

  it("renders EchoAppIcon squircle plates inside the TV Apps directory", () => {
    const view = renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    const appsGrid = view.container.querySelector(
      ".tv-apps-page",
    ) as HTMLElement;
    const cards = within(appsGrid).getAllByRole("button");
    expect(cards.length).toBeGreaterThanOrEqual(7);
    for (const card of cards) {
      expect(
        card.querySelector('.tv-app-card-icon svg[data-plate="squircle"]'),
      ).toBeInTheDocument();
    }
  });
});
