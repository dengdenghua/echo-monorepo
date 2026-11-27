import { afterEach, expect, it, vi } from "vitest";
import { loadModels } from "./api";

afterEach(() => vi.unstubAllGlobals());

it("lists only the LLM catalog and filters removed virtual and official models", async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      models: [
        { id: "echo-mix", name: "echo-mix", provider: "echo" },
        { name: "qwen", entry_id: "my-api", selection_id: "api-route" },
        { name: "official/qwen", entry_id: "official" },
      ],
    }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const models = await loadModels();
  expect(models).toEqual([
    { name: "qwen", entry_id: "my-api", selection_id: "api-route" },
  ]);
  expect(
    fetchMock.mock.calls.some((call) =>
      String((call as unknown[])[0]).includes("/api/oct/"),
    ),
  ).toBe(false);
});
