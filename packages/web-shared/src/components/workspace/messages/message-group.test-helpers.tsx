import { fireEvent, screen } from "@testing-library/react";
import { expect, vi } from "vitest";

import { AGENT_WORKBENCH_OPEN_EVENT } from "../agent-workbench-events";

// A multi-step summary row expands its steps inline and opens nothing; only
// an individual step row opens workbench evidence.
export function expectInlineSteps(row: HTMLElement, targets: string[]) {
  const opened: Event[] = [];
  const onOpen = (event: Event) => opened.push(event);
  window.addEventListener(AGENT_WORKBENCH_OPEN_EVENT, onOpen);
  fireEvent.click(row);
  window.removeEventListener(AGENT_WORKBENCH_OPEN_EVENT, onOpen);
  expect(opened).toHaveLength(0);
  expect(row).toHaveAttribute("aria-expanded", "true");
  const children = screen.getByTestId("aggregated-group-children");
  for (const target of targets) expect(children).toHaveTextContent(target);
}

// jsdom has no matchMedia. Simulate "prefers-reduced-motion: reduce" so the
// streaming text buffer reveals full text instantly in tests (typewriter
// timing is covered separately in use-streaming-text-buffer.test.ts).
export function setupMatchMediaBeforeEach() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
}
