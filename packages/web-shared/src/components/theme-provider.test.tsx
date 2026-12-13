import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import { ThemeProvider, useTheme } from "./theme-provider";

function ThemeProbe() {
  const { theme, setTheme, resolvedTheme, systemTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme-val">{theme}</span>
      <span data-testid="resolved-val">{resolvedTheme}</span>
      <span data-testid="system-val">{systemTheme}</span>
      <button type="button" onClick={() => setTheme("dark")}>
        Set Dark
      </button>
      <button type="button" onClick={() => setTheme("light")}>
        Set Light
      </button>
    </div>
  );
}

describe("React 19 ThemeProvider", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
  });

  it("renders zero <script> tags and toggles light/dark cleanly", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/workspace/organizations"]}>
        <ThemeProvider defaultTheme="light" storageKey="echo-test-theme">
          <ThemeProbe />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(container.querySelectorAll("script")).toHaveLength(0);
    expect(screen.getByTestId("resolved-val")).toHaveTextContent("light");

    fireEvent.click(screen.getByText("Set Dark"));
    expect(screen.getByTestId("theme-val")).toHaveTextContent("dark");
    expect(screen.getByTestId("resolved-val")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("echo-test-theme")).toBe("dark");
  });

  it("forces dark theme on landing route /", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <ThemeProvider defaultTheme="light" storageKey="echo-test-theme">
          <ThemeProbe />
        </ThemeProvider>
      </MemoryRouter>,
    );
    expect(screen.getByTestId("resolved-val")).toHaveTextContent("dark");
  });
});
