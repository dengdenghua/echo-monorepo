import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { apiGet, untypedApi } from "@/core/api/request";
import type * as ApiRequest from "@/core/api/request";
import type * as StorageApi from "@/core/storage/api";
import {
  NASRequestError,
  getNASManifest,
  listNASDirectory,
  startNASService,
} from "@/core/storage/api";
import { renderWithProviders } from "@/test/harness";
import StoragePage from "./page";

vi.mock("@/core/storage/api", async (importOriginal) => ({
  ...(await importOriginal<typeof StorageApi>()),
  getNASManifest: vi.fn(),
  getNASPolicy: vi.fn().mockResolvedValue({ mode: "privacy" }),
  listNASSources: vi.fn().mockResolvedValue([]),
  listNASDirectory: vi.fn().mockRejectedValue(new Error("HTTP 503")),
  startNASService: vi.fn(),
}));

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiRequest>();
  return {
    ...actual,
    apiGet: vi
      .fn()
      .mockResolvedValue({ up: false, installed: false, enabled: false }),
    untypedApi: {
      ...actual.untypedApi,
      get: vi
        .fn()
        .mockResolvedValue({ up: false, installed: false, enabled: false }),
    },
  };
});

beforeEach(() => {
  vi.mocked(apiGet)
    .mockReset()
    .mockResolvedValue({ up: false, installed: false, enabled: false });
  vi.mocked(untypedApi.get)
    .mockReset()
    .mockResolvedValue({ up: false, installed: false, enabled: false });
  vi.mocked(getNASManifest)
    .mockReset()
    .mockRejectedValue(new Error("HTTP 503"));
  vi.mocked(listNASDirectory)
    .mockReset()
    .mockRejectedValue(new Error("HTTP 503"));
  vi.mocked(startNASService).mockReset().mockResolvedValue({
    ok: false,
    status: "not_found",
    base_url: "/api/storage",
    auth_token: null,
  });
});

it("explains a missing storage service cleanly without polling or 503 spam", async () => {
  renderWithProviders(<StoragePage />, {
    locale: "zh-CN",
    initialRoute: "/workspace/storage?library=computer",
  });
  expect(
    await screen.findByRole("button", { name: "安装知识库插件" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByTestId("knowledge-inactive-onboarding"),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "查看知识图谱与记忆" }),
  ).toHaveAttribute("href", "/workspace/knowledge");
  expect(screen.queryByText(/ECHO_STORAGE_CMD/)).toBeNull();
  expect(startNASService).not.toHaveBeenCalled();
  expect(getNASManifest).not.toHaveBeenCalled();
  expect(listNASDirectory).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "扫描", exact: true }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "效率", exact: true }),
  ).toBeDisabled();
});

it("explains an unresponsive storage service instead of its raw 503 detail", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    up: false,
    installed: true,
    enabled: true,
  });
  vi.mocked(untypedApi.get).mockResolvedValue({
    up: false,
    installed: true,
    enabled: true,
  });
  const unavailable = new NASRequestError(
    "/v1/manifest",
    503,
    '{"detail":"echo-storage unavailable"}',
  );
  vi.mocked(getNASManifest).mockRejectedValue(unavailable);
  vi.mocked(listNASDirectory).mockRejectedValue(
    new NASRequestError("/v1/fs", 503, "echo-storage unavailable"),
  );
  // The start probe is still pending: only the first read has failed.
  vi.mocked(startNASService).mockReturnValue(new Promise(() => {}));

  renderWithProviders(<StoragePage />, {
    locale: "zh-CN",
    initialRoute: "/workspace/storage?library=computer",
  });

  expect(
    await screen.findByText(/本地知识库服务暂时没有响应/),
  ).toBeInTheDocument();
  expect(
    await screen.findByText("本地知识库服务没有响应，目录还没读取。"),
  ).toBeInTheDocument();
  expect(screen.queryByText(/echo-storage unavailable/)).toBeNull();
});
