import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

const artifact = vi.hoisted(() => ({
  content: "",
  contentType: undefined as string | undefined,
  isBinary: false,
  files: [] as string[],
  selected: null as string | null,
  select: vi.fn(),
  clearSelection: vi.fn(),
  useArtifactContent: vi.fn(),
}));
vi.mock("@/components/workspace/artifacts/context", () => ({
  useArtifacts: () => ({
    artifacts: [...artifact.files],
    selectedArtifact: artifact.selected,
    select: artifact.select,
    clearSelection: artifact.clearSelection,
  }),
}));

vi.mock("@/core/artifacts/hooks", () => ({
  useArtifactContent: (args: {
    filepath: string;
    threadId: string;
    enabled?: boolean;
  }) => {
    artifact.useArtifactContent(args);
    return {
      content: artifact.content,
      contentType: artifact.contentType,
      isBinary: artifact.isBinary,
      error: null,
      isLoading: false,
      url: undefined,
      refetch: () => undefined,
    };
  },
}));

vi.mock("@/components/workspace/artifacts/artifact-file-detail", () => ({
  HtmlPreview: () => <div data-testid="html-preview" />,
  OfficePreview: () => <div data-testid="office-preview" />,
}));

vi.mock("@/components/workspace/code-editor", () => ({
  CodeEditor: (props: {
    value: string;
    readonly?: boolean;
    filePath?: string;
    syntaxPath?: string;
  }) => (
    <pre
      data-testid="code-editor"
      data-readonly={String(Boolean(props.readonly))}
      data-file-path={props.filePath ?? ""}
      data-syntax-path={props.syntaxPath ?? ""}
      data-length={props.value.length}
    >
      {props.value.slice(0, 80)}
    </pre>
  ),
}));

import {
  ArtifactInlinePreviewEmbedded,
  PreviewPane,
} from "./artifact-inline-preview";

function renderPreview(filepath: string) {
  return renderWithProviders(
    <PreviewPane
      filepath={filepath}
      onBack={() => undefined}
      streamdownPlugins={{ remarkPlugins: [], rehypePlugins: [] }}
      threadId="thread-1"
    />,
    { locale: "zh-CN" },
  );
}

const createObjectURL = vi.fn(() => "blob:preview-media");
const revokeObjectURL = vi.fn();

beforeEach(() => {
  artifact.content = "";
  artifact.contentType = undefined;
  artifact.isBinary = false;
  artifact.files = [];
  artifact.select.mockClear();
  artifact.selected = null;
  artifact.useArtifactContent.mockClear();
  artifact.clearSelection.mockReset().mockImplementation(() => {
    artifact.selected = null;
  });
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]), {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("stays on the list after returning from an externally selected file across artifact refreshes", () => {
  artifact.files = ["workspace-output:final:check.txt"];
  artifact.selected = artifact.files[0]!;
  const view = renderWithProviders(
    <ArtifactInlinePreviewEmbedded threadId="thread-1" />,
    { locale: "zh-CN" },
  );
  fireEvent.click(screen.getByRole("button", { name: "返回", exact: true }));
  view.rerender(<ArtifactInlinePreviewEmbedded threadId="thread-1" />);
  expect(artifact.clearSelection).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "check.txt" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "返回", exact: true }),
  ).not.toBeInTheDocument();
});

it("distinguishes same-name artifacts by directory and opens the selected reference", () => {
  artifact.files = [
    "workspace-output:final:reports/check.txt",
    "workspace-output:final:review/check.txt",
  ];
  renderWithProviders(<ArtifactInlinePreviewEmbedded threadId="thread-1" />);
  expect(
    screen.getByRole("button", { name: "reports/check.txt" }),
  ).toHaveAttribute("title", "reports/check.txt");
  fireEvent.click(screen.getByRole("button", { name: "review/check.txt" }));
  expect(artifact.select).toHaveBeenCalledWith(
    "workspace-output:final:review/check.txt",
  );
  expect(screen.getByTitle("review/check.txt")).toHaveTextContent("check.txt");
});

it("shows a produced Python file as read-only highlighted code", async () => {
  artifact.content = 'print("hello")\n';
  renderPreview("workspace-output:final:hello.py");

  const editor = await screen.findByTestId("code-editor");
  expect(editor).toHaveTextContent('print("hello")');
  expect(editor).toHaveAttribute("data-readonly", "true");
  // Highlighting only: no save / code-intelligence path for a preview.
  expect(editor).toHaveAttribute("data-syntax-path", "hello.py");
  expect(editor).toHaveAttribute("data-file-path", "");
  expect(screen.queryByText("此文件类型暂不支持预览")).not.toBeInTheDocument();
});

it.each([
  "config.yaml",
  "run.log",
  "notes.txt",
  "pyproject.toml",
  "app.ts",
  "Cinema.frag",
  "Optics.glsl",
  "wx_page.jsonl",
  "build.ps1",
  "Makefile",
  ".env.local",
])(
  "previews %s as text instead of the unsupported notice",
  async (name) => {
    artifact.content = "a: 1";
    renderPreview(`workspace-output:final:${name}`);
    expect(await screen.findByTestId("code-editor")).toHaveTextContent("a: 1");
    expect(screen.queryByText("此文件类型暂不支持预览")).not.toBeInTheDocument();
  },
);

it("caps a large text file and says so", async () => {
  artifact.content = "x".repeat(200 * 1024 + 50);
  renderPreview("workspace-output:final:big.log");

  expect(await screen.findByTestId("code-editor")).toHaveAttribute(
    "data-length",
    String(200 * 1024),
  );
  expect(screen.getByText(/仅显示前 200 KB/)).toBeInTheDocument();
});

it("previews image files without triggering text content fetch", async () => {
  renderPreview("workspace-output:final:photo.png");
  expect(artifact.useArtifactContent).toHaveBeenCalledWith(
    expect.objectContaining({
      filepath: "workspace-output:final:photo.png",
      enabled: false,
    }),
  );
  const img = await screen.findByRole("img", { name: "photo.png" });
  expect(img).toHaveAttribute("src", "blob:preview-media");
  expect(screen.queryByText("此文件类型暂不支持预览")).not.toBeInTheDocument();
});

it("previews video and audio files without fetching them as text", async () => {
  const view = renderPreview("workspace-output:final:Cinema_15s.mp4");
  expect(artifact.useArtifactContent).toHaveBeenCalledWith(
    expect.objectContaining({
      filepath: "workspace-output:final:Cinema_15s.mp4",
      enabled: false,
    }),
  );
  expect(await screen.findByTestId("media-preview-video")).toBeInTheDocument();
  expect(screen.getByLabelText("Cinema_15s.mp4").tagName).toBe("VIDEO");

  view.rerender(
    <PreviewPane
      filepath="workspace-output:final:voice.mp3"
      onBack={() => undefined}
      streamdownPlugins={{ remarkPlugins: [], rehypePlugins: [] }}
      threadId="thread-1"
    />,
  );
  expect(await screen.findByTestId("media-preview-audio")).toBeInTheDocument();
  expect(screen.getByLabelText("voice.mp3").tagName).toBe("AUDIO");
});

it("renders svg visually first and toggles to xml source", async () => {
  artifact.content = "<svg><rect /></svg>";
  renderPreview("workspace-output:final:diagram.svg");

  expect(await screen.findByRole("img", { name: "diagram.svg" })).toBeVisible();
  expect(artifact.useArtifactContent).toHaveBeenLastCalledWith(
    expect.objectContaining({ enabled: false }),
  );

  fireEvent.click(screen.getByRole("button", { name: "源码" }));
  await waitFor(() =>
    expect(artifact.useArtifactContent).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true }),
    ),
  );
  expect(await screen.findByTestId("code-editor")).toHaveTextContent(
    "<svg><rect /></svg>",
  );
});

it("renders zip archives with ZipArtifactPreview without text fetch", async () => {
  renderPreview("workspace-output:final:Cinema_source.zip");
  expect(artifact.useArtifactContent).toHaveBeenCalledWith(
    expect.objectContaining({
      filepath: "workspace-output:final:Cinema_source.zip",
      enabled: false,
    }),
  );
  expect(await screen.findByTestId("zip-preview")).toBeInTheDocument();
  expect(screen.getByText("压缩包为空")).toBeInTheDocument();
});

it("previews unknown printable extensions as text via content fallback", async () => {
  artifact.content = "custom plain text body";
  artifact.contentType = "text/plain";
  artifact.isBinary = false;
  renderPreview("workspace-output:final:notes.custom");

  expect(await screen.findByTestId("code-editor")).toHaveTextContent(
    "custom plain text body",
  );
});

it("shows friendly unsupported card with download action for binary files", () => {
  renderPreview("workspace-output:final:weights.bin");
  expect(artifact.useArtifactContent).toHaveBeenCalledWith(
    expect.objectContaining({
      filepath: "workspace-output:final:weights.bin",
      enabled: false,
    }),
  );
  expect(screen.getByText("此文件类型暂不支持预览")).toBeInTheDocument();
  expect(screen.getByText("可下载后使用本地应用打开")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载" })).toBeInTheDocument();
  expect(screen.queryByTestId("code-editor")).not.toBeInTheDocument();
});

it("previews tool-written external local files directly and keeps multi-turn list on back", async () => {
  const allEvents = [
    {
      id: "w-1",
      name: "dynamic__write_text_file",
      status: "done" as const,
      startedAt: 1,
      iteration: 0,
      input: {
        arguments: {
          path: "E:\\tmp\\echo-demo-lru\\ttl_lru.py",
          content: "class TTLLRUCache:\n    pass\n",
        },
      },
    },
    {
      id: "w-2",
      name: "dynamic__write_text_file",
      status: "done" as const,
      startedAt: 2,
      iteration: 1,
      input: {
        arguments: {
          path: "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py",
          content: "def benchmark():\n    return 1\n",
        },
      },
    },
  ];
  artifact.files = [];
  artifact.selected = "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py";
  const view = renderWithProviders(
    <ArtifactInlinePreviewEmbedded
      threadId="thread-1"
      allEvents={allEvents}
      workDir="E:\\AGENT\\echo-ai\\.codex-run\\echo\\data\\workspaces\\thread-1"
    />,
    { locale: "zh-CN" },
  );
  expect(screen.queryByText("暂无预览内容")).not.toBeInTheDocument();
  expect(artifact.useArtifactContent).toHaveBeenCalledWith(
    expect.objectContaining({
      filepath: "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py",
      enabled: false,
    }),
  );
  const editor = await screen.findByTestId("code-editor");
  expect(editor).toHaveTextContent("def benchmark():");
  expect(editor).toHaveAttribute(
    "data-syntax-path",
    "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py",
  );

  fireEvent.click(screen.getByRole("button", { name: "返回", exact: true }));
  view.rerender(
    <ArtifactInlinePreviewEmbedded
      threadId="thread-1"
      allEvents={allEvents}
    />,
  );
  expect(
    screen.getByRole("button", { name: "E:\\tmp\\echo-demo-lru\\ttl_lru.py" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py",
    }),
  ).toBeVisible();
});

it("renders dedicated artifact empty copy instead of preview empty copy", () => {
  artifact.files = [];
  renderWithProviders(
    <ArtifactInlinePreviewEmbedded threadId="thread-1" runSettled />,
    { locale: "zh-CN" },
  );

  expect(screen.getByText("暂无产物")).toBeInTheDocument();
  expect(screen.getByText("生成文件后会显示在这里")).toBeInTheDocument();
  expect(screen.queryByText("暂无预览内容")).not.toBeInTheDocument();
  expect(screen.queryByText("生成代码后将自动显示预览")).not.toBeInTheDocument();
});

it("deduplicates workspace-output refs against mounted/absolute written snapshots", () => {
  artifact.files = ["workspace-output:output:r4_demo.html"];
  renderWithProviders(
    <ArtifactInlinePreviewEmbedded
      threadId="thread-1"
      workDir="E:/workspaces/thread-1"
      allEvents={[
        {
          id: "w1",
          name: "write_file",
          status: "done",
          startedAt: 1,
          iteration: 0,
          input: { path: "E:\\workspaces\\thread-1\\output\\r4_demo.html", content: "<h1>hi</h1>" },
        },
        {
          id: "w2",
          name: "write_file",
          status: "done",
          startedAt: 2,
          iteration: 0,
          input: { path: "/mnt/user-data/outputs/r4_demo.html", content: "<h1>hi</h1>" },
        },
      ]}
    />,
    { locale: "zh-CN" },
  );

  expect(screen.getAllByText("r4_demo.html")).toHaveLength(1);
});
