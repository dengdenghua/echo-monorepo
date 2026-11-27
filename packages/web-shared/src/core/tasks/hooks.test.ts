import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, test, vi } from "vitest";

import { getTasksRefetchInterval, useTasks } from "./hooks";

vi.mock("./api", () => ({
  deleteTask: vi.fn(),
  listTasks: vi.fn().mockResolvedValue({ active: [], pending: [] }),
  pauseTask: vi.fn(),
  resumeTask: vi.fn(),
}));

describe("getTasksRefetchInterval", () => {
  test("stops polling when no task is active", () => {
    expect(getTasksRefetchInterval()).toBe(false);
    expect(getTasksRefetchInterval({ active: [], pending: [] })).toBe(false);
    expect(getTasksRefetchInterval({ paused: [{} as never] })).toBe(false);
    expect(getTasksRefetchInterval({ pending: [{} as never] })).toBe(false);
  });

  test("keeps active tasks responsive", () => {
    expect(getTasksRefetchInterval({ active: [{} as never] })).toBe(2000);
  });

  test("disables background refetching on useTasks", () => {
    const queryClient = new QueryClient();
    function Probe() {
      useTasks();
      return null;
    }
    render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(Probe),
      ),
    );
    const query = queryClient.getQueryCache().getAll()[0];
    const observerOptions = query?.observers[0]?.options;
    expect(observerOptions?.refetchIntervalInBackground).toBe(false);
  });
});
