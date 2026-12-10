import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PhotosPanel } from "@/appliance/photos-panel";
import type { PhotoIndexPlan, PhotoModelError } from "@/appliance/photos";
import {
  initialFetch,
  json,
  library,
  pendingIndexPlan,
  readiness,
  searchResult,
  status,
  submitQuery,
} from "./photos-panel.test-helpers";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("PhotosPanel · models, readiness & indexing", () => {
  it("explains host limitations without requesting unsupported previews", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? new Response(
              JSON.stringify({
                ...status,
                index: {
                  ...status.index,
                  readiness: {
                    ...readiness,
                    previewAvailable: false,
                    semantic: {
                      ...readiness.faces,
                      missingDependencies: ["secure-file-access"],
                    },
                  },
                },
              }),
              { status: 200 },
            )
          : null,
      ),
    );
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);
    const photo = await screen.findByRole("button", { name: "查看 海边.jpg" });
    expect(
      screen.getByText(/当前系统尚不支持相册所需的安全文件读取/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    await user.click(photo);
    expect(
      screen.getByText(/当前设备无法安全生成照片预览/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("preserves a successful semantic result when face indexing failed", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? new Response(
              JSON.stringify({
                ...status,
                job: {
                  ...status.job,
                  state: "failed",
                  error: "face_model_unavailable",
                  result: { semantic: true, indexed: 1, partial: true },
                },
              }),
              { status: 200 },
            )
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "语义索引已写入，人物分组未完成",
    );
  });

  it("keeps photos and filename search available when smart components are missing", async () => {
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status"))
        return new Response(
          JSON.stringify({
            ...status,
            index: {
              ...status.index,
              backendAvailable: false,
              readiness: {
                ...readiness,
                semantic: {
                  ...readiness.faces,
                  missingDependencies: ["fastembed"],
                },
              },
            },
          }),
          { status: 200 },
        );
      if (url.endsWith("/search"))
        return new Response(
          JSON.stringify({
            schema: "echo.photos.search.v1",
            query: "海边",
            mode: "filename",
            total: 1,
            items: [library.items[0]],
          }),
          { status: 200 },
        );
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(
      await screen.findByRole("button", { name: "查看 海边.jpg" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    expect(screen.getByText(/智能索引组件尚未就绪/)).toBeInTheDocument();
    await user.type(
      screen.getByRole("textbox", { name: "搜索照片" }),
      "海边{Enter}",
    );
    expect(
      await screen.findByText(/已按文件名查找 · 1 张/),
    ).toBeInTheDocument();
  });

  it("allows a semantic index without optional face support and explains first use", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? new Response(
              JSON.stringify({
                ...status,
                index: { ...status.index, readiness },
              }),
              {
                status: 200,
              },
            )
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(
      await screen.findByRole("button", { name: "更新智能索引" }),
    ).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    expect(screen.getByText(/可以先建立语义索引/)).toBeInTheDocument();
    expect(
      screen.getByText(/首次建立索引可能需要联网下载模型/),
    ).toBeInTheDocument();
  });

  it.each<{
    code: PhotoModelError["code"];
    guidance: string;
  }>([
    {
      code: "runtime_import_failed",
      guidance: "推理运行库无法加载",
    },
    {
      code: "unsupported_quantization",
      guidance: "关闭量化或调整模型配置后重试",
    },
    {
      code: "invalid_model_configuration",
      guidance: "检查模型名称、运行设备与参数设置后重试",
    },
    {
      code: "model_load_failed",
      guidance: "检查设备网络、模型缓存及其读取权限后重试",
    },
  ])(
    "explains $code without exposing runtime details or blocking an index retry",
    async ({ code, guidance }) => {
      const fetchMock = initialFetch((url) => {
        if (url.endsWith("/status"))
          return json({
            ...status,
            index: {
              ...status.index,
              readiness: {
                ...readiness,
                semantic: {
                  ...readiness.semantic,
                  state: "load-failed",
                  modelErrors: [
                    {
                      model: "vision",
                      code,
                      message: "private-runtime-exception",
                      path: "/private/model-cache",
                    },
                  ],
                },
              },
            },
          });
        if (url.endsWith("/plans/index")) return json(pendingIndexPlan);
        return null;
      });
      vi.stubGlobal("fetch", fetchMock);
      render(<PhotosPanel open onClose={vi.fn()} />);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "语义模型加载失败",
      );
      expect(screen.getByRole("alert")).toHaveTextContent(guidance);
      expect(screen.getByRole("alert")).toHaveTextContent("图片模型");
      expect(
        screen.queryByText(/首次建立索引可能需要联网下载模型/),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/private-runtime-exception|private\/model-cache/),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "查看 海边.jpg" }),
      ).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "更新智能索引" }));
      expect(await screen.findByRole("alertdialog")).toHaveTextContent(
        "设备将读取最多 2 张照片",
      );
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("/plans/index/apply"),
        ),
      ).toBe(false);
    },
  );

  it("shows local model loading while preserving browsing and the running-job guard", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? json({
              ...status,
              index: {
                ...status.index,
                readiness: {
                  ...readiness,
                  semantic: {
                    ...readiness.semantic,
                    state: "loading",
                    modelErrors: [],
                  },
                  faces: {
                    ...readiness.semantic,
                    state: "loading",
                    modelErrors: [],
                  },
                },
              },
              job: { ...status.job, state: "running", jobId: "loading-models" },
            })
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(await screen.findByText(/语义模型正在本机加载/)).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByText(/人物模型正在本机加载/)).toHaveAttribute(
      "role",
      "status",
    );
    expect(screen.getByRole("button", { name: "后台索引中" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "查看 海边.jpg" })).toBeEnabled();
    expect(
      screen.queryByText(/首次建立索引可能需要联网下载模型/),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("observes a text-model failure after filename fallback and clears it after a successful retry", async () => {
    let stage: "initial" | "failed" | "loaded" = "initial";
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status"))
        return json({
          ...status,
          index: {
            ...status.index,
            readiness: {
              ...readiness,
              semantic: {
                ...readiness.semantic,
                state:
                  stage === "initial"
                    ? "dependencies-ready"
                    : stage === "failed"
                      ? "load-failed"
                      : "loaded",
                modelsLoaded: stage === "loaded",
                modelErrors:
                  stage === "failed"
                    ? [{ model: "text", code: "runtime_import_failed" }]
                    : [],
              },
              modelDownloadMayBeRequired: stage === "initial",
            },
          },
        });
      if (url.endsWith("/search")) {
        stage = stage === "initial" ? "failed" : "loaded";
        return json({
          schema: "echo.photos.search.v1",
          query: "海边",
          mode: stage === "failed" ? "filename" : "semantic",
          total: 1,
          items: [library.items[0]],
        });
      }
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    submitQuery("海边");
    await screen.findByText(/已按文件名查找 · 1 张/);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "文字检索模型：推理运行库无法加载",
    );
    expect(
      screen.queryByText(/首次建立索引可能需要联网下载模型/),
    ).not.toBeInTheDocument();
    submitQuery("海边");
    await screen.findByText("本地语义结果 · 1 张");
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "查看 海边.jpg" })).toBeEnabled();
  });

  it("keeps a member's search available after a face-model failure without allowing indexing", async () => {
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status"))
        return json({
          ...status,
          index: {
            ...status.index,
            canManage: false,
            readiness: {
              ...readiness,
              semantic: {
                ...readiness.semantic,
                state: "loaded",
                modelsLoaded: true,
              },
              faces: {
                ...readiness.semantic,
                state: "load-failed",
                modelErrors: [{ model: "faces", code: "model_load_failed" }],
              },
            },
          },
        });
      if (url.endsWith("/search")) return searchResult(library.items[0]);
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "人物模型加载失败",
    );
    expect(screen.queryByText(/语义模型加载失败/)).not.toBeInTheDocument();
    expect(
      screen.getByText("当前账户可浏览和搜索照片，建立索引需设备管理员操作。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeDisabled();
    submitQuery("海边");
    await screen.findByText("本地语义结果 · 1 张");
    expect(screen.getByRole("button", { name: "查看 海边.jpg" })).toBeEnabled();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith("/plans/index"),
      ),
    ).toBe(false);
  });

  it("uses safe fallback guidance when an older or newer server has no recognized model error", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? json({
              ...status,
              index: {
                ...status.index,
                readiness: {
                  ...readiness,
                  semantic: {
                    ...readiness.semantic,
                    state: "load-failed",
                    modelErrors: [
                      {
                        model: "/private/model",
                        code: "private-exception-code",
                      },
                    ],
                  },
                  faces: { ...readiness.semantic, state: "load-failed" },
                },
              },
            })
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByText("语义模型加载失败。");
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(
      screen.getByText(/^本地模型：请设备管理员检查设备网络/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/private-exception-code|private\/model/),
    ).not.toBeInTheDocument();
  });

  it("shows a previously interrupted job after reopening the photo panel", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? new Response(
              JSON.stringify({
                ...status,
                job: {
                  ...status.job,
                  state: "failed",
                  error: "service_restart_interrupted",
                },
              }),
              { status: 200 },
            )
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "上次索引因服务重启而中断",
    );
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeEnabled();
  });

  it("shows a single local photo surface with library and index facts", async () => {
    vi.stubGlobal("fetch", initialFetch());
    render(<PhotosPanel open onClose={vi.fn()} />);

    expect(
      await screen.findByRole("dialog", { name: "照片" }),
    ).toBeInTheDocument();
    expect(screen.getByText("你的照片，只在这台设备理解")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "查看 海边.jpg" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    // The share sits apart from the count so "0" and "0%" never read as "0.0%".
    const understood = screen.getByRole("group", { name: "已理解" });
    expect(within(understood).getByText("1")).toBeInTheDocument();
    expect(within(understood).getByText("50%")).toBeInTheDocument();
    expect(understood).not.toHaveTextContent("·");
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("0 / 1")).toBeInTheDocument();
  });

  it("uses semantic search and clearly labels the local result mode", async () => {
    const fetchMock = initialFetch((url, init) => {
      if (url.endsWith("/search") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            schema: "echo.photos.search.v1",
            query: "海边的家人",
            mode: "semantic",
            total: 1,
            items: [{ ...library.items[0], score: 0.91 }],
          }),
          { status: 200 },
        );
      }
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);

    const search = await screen.findByRole("textbox", { name: "搜索照片" });
    await user.type(search, "海边的家人{Enter}");

    expect(await screen.findByText("本地语义结果 · 1 张")).toBeInTheDocument();
    const searchRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/search"),
    );
    expect(JSON.parse(String(searchRequest?.[1]?.body))).toEqual({
      query: "海边的家人",
      limit: 50,
    });
  });

  it("loads a large library in bounded pages without replacing earlier photos", async () => {
    const fetchMock = initialFetch((url) => {
      if (!url.includes("/library?")) return null;
      const parsed = new URL(url, "http://echo.local");
      const offset = Number(parsed.searchParams.get("offset") || 0);
      return new Response(
        JSON.stringify({
          ...library,
          total: 2,
          offset,
          limit: 120,
          items: offset === 0 ? [library.items[0]] : [library.items[1]],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "加载更多 · 1 / 2" }),
    );

    expect(
      await screen.findByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "查看 海边.jpg" }),
    ).toBeInTheDocument();
    const pageRequest = fetchMock.mock.calls.find(([input]) =>
      String(input).includes("offset=1"),
    );
    expect(pageRequest).toBeDefined();
  });

  it("reviews the read-only index plan and requires password approval", async () => {
    const planId = "b".repeat(64);
    const plan: PhotoIndexPlan = {
      schema: "echo.photos.index-plan.v1",
      planId,
      operation: "build",
      libraryFingerprint: "c".repeat(64),
      imageCount: 2,
      unsafeLinks: 0,
      scanTruncated: false,
      maxFiles: 4000,
      includeFaces: true,
      ready: true,
      blockers: [],
      warnings: [],
      requiresApproval: true,
      approvalAction: "photos.index.build",
      approvalTarget: planId,
      changes: [],
    };
    const fetchMock = initialFetch((url, init) => {
      if (url.endsWith("/plans/index") && init?.method === "POST")
        return new Response(JSON.stringify(plan), { status: 200 });
      if (url.endsWith("/approvals"))
        return new Response(
          JSON.stringify({
            approvalToken: "photos-once",
            expiresIn: 60,
            action: "photos.index.build",
            target: planId,
          }),
          { status: 200 },
        );
      if (url.endsWith("/plans/index/apply"))
        return new Response(
          JSON.stringify({
            schema: "echo.photos.index-job.v1",
            job: { ...status.job, state: "running", planId, jobId: "job-1" },
          }),
          { status: 200 },
        );
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);

    await user.click(await screen.findByRole("checkbox", { name: "人物聚类" }));
    await user.click(screen.getByRole("button", { name: "更新智能索引" }));
    expect(
      await screen.findByRole("alertdialog", {
        name: "建立本地照片智能索引？",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/原图不会被修改、移动或上传/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "开始建立" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "后台索引中" })).toBeDisabled();
    });
    const approvalRequest = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/approvals"),
    );
    const applyRequest = fetchMock.mock.calls.find(([input]) =>
      String(input).endsWith("/plans/index/apply"),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "photos.index.build",
      target: planId,
      password: "device-password",
    });
    expect(applyRequest?.[1]?.headers).toEqual(
      expect.objectContaining({ "X-Echo-Approval": "photos-once" }),
    );
  });
});
