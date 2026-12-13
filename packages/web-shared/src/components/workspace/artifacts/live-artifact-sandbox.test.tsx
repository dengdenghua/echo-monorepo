import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithProviders } from "@/test/harness";

import {
  buildCanvasSelectionPrompt,
} from "./canvas-selection-editor";
import {
  buildOfflineJsxSandboxDoc,
  LiveArtifactSandbox,
  supportsLiveArtifactSandbox,
} from "./live-artifact-sandbox";

describe("LiveArtifactSandbox & CanvasSelectionEditor", () => {
  it("detects svg, mermaid, jsx/tsx, and chart artifacts", () => {
    expect(supportsLiveArtifactSandbox("diagram.svg", "svg")).toBe(true);
    expect(supportsLiveArtifactSandbox("flow.mmd", "mermaid")).toBe(true);
    expect(supportsLiveArtifactSandbox("Widget.tsx", "tsx")).toBe(true);
    expect(supportsLiveArtifactSandbox("metrics.chart.json", "json")).toBe(true);
    expect(supportsLiveArtifactSandbox("notes.txt", "text")).toBe(false);
  });

  it("renders JSX artifacts inside an isolated allow-scripts sandbox with viewport switching", () => {
    const jsx = `export default function Demo() { return (<div className="echo-card"><h1>Hello Canvas</h1></div>); }`;
    const doc = buildOfflineJsxSandboxDoc(jsx, "sb-1", false);
    expect(doc).toContain("echo:sandbox-log");
    expect(doc).toContain("Hello Canvas");

    renderWithProviders(
      <LiveArtifactSandbox content={jsx} filepath="Demo.tsx" language="tsx" />,
      { locale: "en-US" },
    );
    expect(screen.getByTestId("live-artifact-sandbox")).toBeInTheDocument();
    const iframe = screen.getByTitle("Echo Interactive Sandbox");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");

    fireEvent.click(screen.getByRole("button", { name: "Mobile" }));
    expect(iframe.className).toContain("w-[390px]");
  });

  it("renders inline SVG securely via DOMPurify", () => {
    renderWithProviders(
      <LiveArtifactSandbox
        content='<svg viewBox="0 0 10 10"><script>alert(1)</script><circle cx="5" cy="5" r="4" /></svg>'
        filepath="icon.svg"
        language="svg"
      />,
    );
    const box = screen.getByTestId("live-svg-sandbox");
    expect(box.innerHTML).toContain("<circle");
    expect(box.innerHTML).not.toContain("<script");
  });

  it("builds surgical Canvas inline edit prompts", () => {
    const prompt = buildCanvasSelectionPrompt({
      filepath: "docs/spec.md",
      selection: "Old paragraph text",
      instruction: "Make it concise",
    });
    expect(prompt).toContain("docs/spec.md");
    expect(prompt).toContain("Old paragraph text");
    expect(prompt).toContain("Make it concise");
  });
});
