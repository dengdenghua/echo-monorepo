import { fireEvent, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { expect } from "vitest";

import { renderWithProviders } from "@/test/harness";

import type { LiveToolEvent } from "./live-tool-timeline";

export function event(partial: Partial<LiveToolEvent>): LiveToolEvent {
  return {
    id: "event-1",
    name: "read_file",
    status: "done",
    startedAt: 1000,
    iteration: 0,
    ...partial,
  };
}

export function renderWorkbench(ui: ReactElement) {
  return renderWithProviders(ui, { locale: "zh-CN" });
}

export function expandSummarySection(name: RegExp) {
  const trigger = screen.getByRole("button", { name });
  if (trigger.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(trigger);
  }
}

export function listAfterSummaryLabel(label: string): HTMLElement {
  const labelElement = screen.getAllByText(label).find((element) => {
    const next = element.closest("div")?.nextElementSibling;
    return next instanceof HTMLElement && next.tagName.toLowerCase() === "ul";
  });
  expect(labelElement).toBeTruthy();
  const ul = labelElement?.closest("div")?.nextElementSibling;
  if (!(ul instanceof HTMLElement)) {
    throw new Error(`Expected <ul> element after label "${label}"`);
  }
  return ul;
}

