import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import {
  ECHO_GLASS_ICON_IDS,
  TV_TILE_ICONS,
  echoGlassIconForApp,
} from "@/core/icons/echo-glass-icons";
import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";
import { pointTile, resetTilt } from "./home-tilt";
import { TVTileArt } from "./tile-art";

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
  it("keeps the full-width home artwork free of decorative overlays", () => {
    const { container } = render(<TVTileArt app="echo" />);
    const tile = container.querySelector(".tv-tile-art")!;
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile.children).toHaveLength(2);
    expect(tile.querySelector('svg.tv-tile-object[data-art="liquid-glass"]')).toBe(tile.firstElementChild);
    expect(tile.lastElementChild).toHaveClass("tv-art-outline");
  });

  it("ignores stationary pointers during remote navigation and cancels tilt in reduced motion", () => {
    const view = render(
      <div className="echo-tv">
        <button onPointerMove={pointTile} onBlur={(event) => resetTilt(event.currentTarget)}>
          <TVTileArt app="library" />
        </button>
        <button>Other</button>
      </div>,
    );
    const shell = view.container.querySelector<HTMLElement>(".echo-tv")!;
    const [tile, other] = within(shell).getAllByRole("button");
    const move = (movementX: number) => {
      const pointer = new MouseEvent("pointermove", { bubbles: true, clientX: 30 });
      Object.defineProperties(pointer, {
        movementX: { value: movementX },
        pointerType: { value: "mouse" },
      });
      fireEvent(tile!, pointer);
    };
    other!.focus();
    move(0);
    expect(other).toHaveFocus();
    expect(tile).not.toHaveAttribute("data-pointer");
    move(1);
    expect(tile).toHaveFocus();
    expect(tile).toHaveAttribute("data-pointer");
    shell.dataset.reduceMotion = "true";
    move(2);
    expect(tile).not.toHaveAttribute("data-pointer");
    expect(tile!.style.getPropertyValue("--tv-tilt-x")).toBe("");
  });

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

  it("renders pure-vector Liquid Glass artwork with real 3-layer geometry for every home icon across Desktop and TV", () => {
    const tvKeys = Object.keys(TV_TILE_ICONS) as Array<
      keyof typeof TV_TILE_ICONS
    >;
    for (const key of tvKeys) {
      const { container } = render(
        <EchoAppIcon icon={TV_TILE_ICONS[key].icon} variant="tv" />,
      );
      const svg = container.querySelector("svg[data-art='liquid-glass']");
      expect(svg, key).toBeInTheDocument();
      expect(container.querySelector("image"), key).toBeNull();
      expect(container.querySelector("filter, feGaussianBlur"), key).toBeNull();
      expect(
        container.querySelector(
          "g.tv-layer-back path, g.tv-layer-back circle, g.tv-layer-back ellipse, g.tv-layer-back rect, g.tv-layer-back use",
        ),
        `${key} back layer`,
      ).toBeInTheDocument();
      expect(
        container.querySelector(
          "g.tv-layer-mid path, g.tv-layer-mid circle, g.tv-layer-mid ellipse, g.tv-layer-mid rect, g.tv-layer-mid use",
        ),
        `${key} mid layer`,
      ).toBeInTheDocument();
      expect(
        container.querySelector(
          "g.tv-layer-front path, g.tv-layer-front circle, g.tv-layer-front ellipse, g.tv-layer-front rect, g.tv-layer-front use",
        ),
        `${key} front layer`,
      ).toBeInTheDocument();
    }

    const desktopHomeIcons = [
      "folder",
      "grid",
      "echo-brand",
      "globe",
      "flower",
      "bag",
      "gear",
      "database",
      "book",
      "mail",
      "checklist",
      "link",
      "drive",
      "terminal",
      "trash",
      "trash-full",
    ] as const;
    for (const id of desktopHomeIcons) {
      const { container } = render(<EchoAppIcon icon={id} variant="square" />);
      const svg = container.querySelector("svg[data-art='liquid-glass']");
      expect(svg, id).toBeInTheDocument();
      expect(container.querySelector("image"), id).toBeNull();
      expect(container.querySelector("filter, feGaussianBlur"), id).toBeNull();
    }
  });

  it("renders EchoAppIcon squircle plates inside the TV Apps directory", () => {
    const view = renderWithProviders(<TVPage />, { initialRoute: "/tv" });
    fireEvent.click(screen.getByRole("button", { name: "应用" }));
    const appsGrid = view.container.querySelector(
      ".tv-apps-page",
    ) as HTMLElement;
    const cards = within(appsGrid).getAllByRole("button");
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      expect(
        card.querySelector('.tv-app-card-icon svg[data-plate="squircle"]'),
      ).toBeInTheDocument();
    }
  });

  it("unifies Work Mode workbench with Echo brand emblem and removes misaligned SVG squircle rims", () => {
    expect(echoGlassIconForApp("echo:/workspace/realtime/new")?.icon).toBe(
      "echo-brand",
    );

    const dockIcons = [
      "folder",
      "grid",
      "echo-brand",
      "globe",
      "flower",
      "bag",
      "gear",
    ] as const;
    const dockTopStops: string[] = [];

    for (const id of dockIcons) {
      const { container } = render(<EchoAppIcon icon={id} variant="square" />);
      expect(container.querySelector('path[stroke*="re)"]')).toBeNull();
      const firstStop = container
        .querySelector('linearGradient[id$="-bg"] stop')
        ?.getAttribute("stop-color");
      expect(firstStop).toBeTruthy();
      dockTopStops.push(firstStop!);
    }
    expect(new Set(dockTopStops).size).toBe(dockIcons.length);

    const db = render(<EchoAppIcon icon="database" variant="square" />);
    const dbFirstStop = db.container
      .querySelector('linearGradient[id$="-bg"] stop')
      ?.getAttribute("stop-color");
    expect(dbFirstStop?.toUpperCase()).not.toBe("#FFFFFF");
  });
});
