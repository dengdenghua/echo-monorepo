import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  installPageAgentBridge,
  registerPageAgentCapability,
} from "./page-agent-bridge";

beforeAll(() => {
  if (!globalThis.CSS) {
    Object.defineProperty(globalThis, "CSS", {
      configurable: true,
      value: {},
    });
  }
  if (!globalThis.CSS.escape) {
    globalThis.CSS.escape = (value: string) =>
      value.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 240,
        bottom: 40,
        width: 240,
        height: 40,
        toJSON: () => ({}),
      }) as DOMRect,
  );
});

describe("page agent bridge", () => {
  it.each([
    {
      outcome: "an asynchronous business failure",
      run: async () => ({ ok: false, error: "application unavailable" }),
      error: "application unavailable",
    },
    {
      outcome: "a rejected native request",
      run: async () => {
        throw new Error("native window was closed");
      },
      error: "native window was closed",
    },
    {
      outcome: "a failure without a message",
      run: () => ({ ok: false }),
      error: "page agent capability failed: test.unavailable",
    },
  ])("reports $outcome to the caller", async ({ run, error }) => {
    const unregister = registerPageAgentCapability({
      id: "test.unavailable",
      label: "Open",
      description: "Open a local application",
      risk: "low",
      riskReasons: [],
      requiresConfirmation: false,
      run,
    });
    try {
      installPageAgentBridge();
      await expect(
        window.__echoPageAgent!.run({
          type: "capability",
          id: "test.unavailable",
        }),
      ).resolves.toMatchObject({
        ok: false,
        requiresConfirmation: false,
        error,
      });
    } finally {
      unregister();
    }
  });

  it("updates React controlled inputs through the native value setter", async () => {
    function ControlledInput() {
      const [value, setValue] = useState("");
      return (
        <>
          <input
            aria-label="Email"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <output data-testid="mirror">{value}</output>
        </>
      );
    }

    render(<ControlledInput />);
    installPageAgentBridge();

    const field = window
      .__echoPageAgent!.snapshot()
      .fields.find((candidate) => candidate.label === "Email");
    expect(field).toBeDefined();

    await act(async () => {
      await window.__echoPageAgent!.run({
        type: "input",
        id: field!.id,
        text: "person@example.test",
      });
    });

    expect(screen.getByLabelText("Email")).toHaveValue("person@example.test");
    expect(screen.getByTestId("mirror")).toHaveTextContent(
      "person@example.test",
    );
  });

  it("ignores data-echo-agent-ignore regions and scopes snapshots via rootSelector", () => {
    const unregister = registerPageAgentCapability({
      id: "test.stageCapability",
      label: "Stage Capability",
      description: "Verifies capability inclusion inside scoped snapshots",
      risk: "low",
      riskReasons: [],
      requiresConfirmation: false,
      run: () => ({ ok: true }),
    });

    try {
      render(
        <div>
          <header>
            <button type="button">HeaderOutside</button>
          </header>
          <div data-testid="workbench-stage">
            <button type="button">StageAction</button>
            <input aria-label="StageFilter" />
            <div data-echo-agent-ignore="true">
              <button type="button">IgnoredInside</button>
            </div>
          </div>
          <aside data-echo-agent-ignore="true">
            <button type="button">AssistantControl</button>
          </aside>
        </div>,
      );
      installPageAgentBridge();

      const full = window.__echoPageAgent!.snapshot();
      expect(full.actions.some((a) => a.label === "AssistantControl")).toBe(
        false,
      );
      expect(full.actions.some((a) => a.label === "IgnoredInside")).toBe(false);
      expect(full.actions.some((a) => a.label === "HeaderOutside")).toBe(true);

      const scoped = window.__echoPageAgent!.snapshot({
        rootSelector: "[data-testid='workbench-stage']",
      });
      expect(scoped.actions.map((a) => a.label)).toEqual(["StageAction"]);
      expect(scoped.fields.map((f) => f.label)).toEqual(["StageFilter"]);
      expect(
        scoped.capabilities.some((c) => c.id === "test.stageCapability"),
      ).toBe(true);
    } finally {
      unregister();
    }
  });
});
