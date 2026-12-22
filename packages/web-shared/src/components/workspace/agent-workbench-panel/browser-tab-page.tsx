import { PanelLoading } from "@/components/ui/progress-line";
import { useArtifactContent } from "@/core/artifacts/hooks";
import { getFileName } from "@/core/utils/files";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import { BrowserPreviewPanel } from "../browser-preview-panel";
import { LivePreviewPanel } from "../live-preview-panel";
import type { ExtractedCodeBlocks } from "@/lib/extract-code-blocks";

export type BrowserPreviewSource = "deployed" | "inline" | "artifact" | "session";

function ArtifactWebPreview({
  artifactPath,
  threadId,
}: {
  artifactPath: string;
  threadId: string;
}) {
  const { content, isLoading, error } = useArtifactContent({
    filepath: artifactPath,
    threadId,
    enabled: Boolean(artifactPath && threadId),
  });
  if (isLoading) {
    return (
      <PanelLoading
        label={`正在加载 ${getFileName(artifactPath)}`}
        caption={`正在加载 ${getFileName(artifactPath)}…`}
        className="min-h-0 flex-1 bg-background pt-6"
      />
    );
  }
  if (error || !content) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
        暂时无法预览 {getFileName(artifactPath)}
      </div>
    );
  }
  return (
    <LivePreviewPanel
      htmlContent={content}
      className="min-h-0 flex-1"
    />
  );
}

export function BrowserTabPage({
  canShowDeployedPreview,
  canShowInlinePreview,
  previewableArtifactPath,
  browserPreviewSource,
  setBrowserSourceOverride,
  resultPreviewUrl,
  threadId,
  inferredWorkDir,
  browserPreviewBlocks,
}: {
  canShowDeployedPreview: boolean;
  canShowInlinePreview: boolean;
  previewableArtifactPath?: string | null;
  browserPreviewSource: BrowserPreviewSource;
  setBrowserSourceOverride: (source: BrowserPreviewSource | null) => void;
  resultPreviewUrl?: string | null;
  threadId?: string | null;
  inferredWorkDir?: string;
  browserPreviewBlocks?: ExtractedCodeBlocks | null;
}) {
  const { t } = useI18n();
  const canShowArtifactPreview = Boolean(previewableArtifactPath && threadId);
  const sources: Array<{ id: BrowserPreviewSource; label: string }> = [];
  if (canShowArtifactPreview) {
    sources.push({
      id: "artifact",
      label: getFileName(previewableArtifactPath!),
    });
  }
  if (canShowInlinePreview) {
    sources.push({ id: "inline", label: t.livePreview.title });
  }
  if (canShowDeployedPreview) {
    sources.push({ id: "deployed", label: t.codeStatus.deployed });
  }
  if (sources.length > 0) {
    sources.push({ id: "session", label: "浏览器自动化" });
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {sources.length > 1 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle px-3 py-1.5">
          {sources.map((source) => (
            <button
              key={source.id}
              type="button"
              onClick={() => setBrowserSourceOverride(source.id)}
              className={cn(
                "max-w-44 truncate rounded-md px-2 py-0.5 text-xs font-medium transition-colors",
                browserPreviewSource === source.id
                  ? "bg-muted/70 text-foreground"
                  : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
              )}
            >
              {source.label}
            </button>
          ))}
        </div>
      )}
      {browserPreviewSource === "deployed" ? (
        <LivePreviewPanel
          previewUrl={resultPreviewUrl}
          threadId={threadId ?? "default"}
          workspacePath={inferredWorkDir}
          className="min-h-0 flex-1"
        />
      ) : browserPreviewSource === "inline" ? (
        <LivePreviewPanel
          htmlContent={browserPreviewBlocks?.html}
          cssContent={browserPreviewBlocks?.css}
          jsContent={browserPreviewBlocks?.js}
          className="min-h-0 flex-1"
        />
      ) : browserPreviewSource === "artifact" && previewableArtifactPath && threadId ? (
        <ArtifactWebPreview
          artifactPath={previewableArtifactPath}
          threadId={threadId}
        />
      ) : (
        <BrowserPreviewPanel
          threadId={threadId ?? "default"}
          workspacePath={inferredWorkDir}
          className="min-h-0 flex-1"
        />
      )}
    </div>
  );
}
