import { fireEvent, render, screen } from "@testing-library/react";
import { HashRouter, useLocation } from "react-router-dom";
import { describe, expect, test } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { useDeferredRouteCommit } from "./use-deferred-route-commit";

function DeferredRouteProbe() {
  const location = useLocation();
  const { stageRoute, commitRoute } = useDeferredRouteCommit();
  return (
    <>
      <output data-testid="route">{location.pathname}</output>
      <button
        type="button"
        onClick={() => stageRoute("/workspace/realtime/thread-1")}
      >
        Stage
      </button>
      <button type="button" onClick={commitRoute}>
        Commit
      </button>
    </>
  );
}

describe("useDeferredRouteCommit", () => {
  test("a document reload enters the saved thread while the original stream stays mounted", () => {
    const previous = window.location.href;
    const previousState = window.history.state;
    try {
      window.history.replaceState({ idx: 3 }, "", "/ui/?shell=1#/workspace/realtime/new?agent=eve");
      const page = render(<HashRouter><DeferredRouteProbe /></HashRouter>);
      fireEvent.click(screen.getByRole("button", { name: "Stage" }));
      expect(screen.getByTestId("route")).toHaveTextContent("/workspace/realtime/new");
      expect(window.location.href).toContain("/ui/?shell=1#/workspace/realtime/thread-1");
      expect(window.history.state.idx).toBe(3);
      page.unmount();
      render(<HashRouter><DeferredRouteProbe /></HashRouter>);
      expect(screen.getByTestId("route")).toHaveTextContent("/workspace/realtime/thread-1");
    } finally {
      window.history.replaceState(previousState, "", previous);
    }
  });

  test("keeps the live route mounted until the terminal commit", () => {
    renderWithProviders(<DeferredRouteProbe />, {
      initialRoute: "/workspace/realtime/new",
    });

    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    expect(screen.getByTestId("route")).toHaveTextContent(
      "/workspace/realtime/new",
    );

    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    expect(screen.getByTestId("route")).toHaveTextContent(
      "/workspace/realtime/thread-1",
    );
  });
});
