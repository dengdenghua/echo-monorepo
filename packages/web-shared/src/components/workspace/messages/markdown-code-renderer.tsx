import {
  Children,
  isValidElement,
  createContext,
  lazy,
  Suspense,
  useContext,
  type HTMLAttributes,
} from "react";
import {
  CodeBlock,
  CodeBlockCopyButton,
} from "@/components/ai-elements/code-block";
import { AudioCard, VideoCard, mediaFromFence } from "./media-cards";

// MermaidBlock is lazy-loaded so the real ``mermaid`` bundle (pulled in via
// its internal ``import("mermaid-real")``) is not statically reachable from
// the chat entry and therefore not modulepreloaded on first paint. The block
// itself is tiny (~4 KB); the heavy mermaid library only loads when a
// ``mermaid`` / ``mmd`` code fence is actually rendered.
const MermaidBlock = lazy(() =>
  import("./mermaid-block").then((module) => ({
    default: module.MermaidBlock,
  })),
);

const ChartBlock = lazy(() =>
  import("./chart-block").then((module) => ({
    default: module.ChartBlock,
  })),
);

const CHART_FENCE_LANGS = new Set([
  "chart",
  "echo-chart",
  "echarts",
  "recharts",
  "plot",
]);

/**
 * Streaming-state channel for custom renderer components.
 *
 * Streamdown memoizes parsed blocks by CONTENT, so a components-object
 * change (carrying a new `isStreaming`) never propagates into already-
 * mounted blocks — the old workaround remounted the whole markdown tree on
 * the stream→settled transition, re-running shiki highlight and table
 * layout at the exact moment the user starts reading. Context updates pass
 * THROUGH React.memo, so the custom `pre` (CodeBlock / MermaidBlock) can
 * observe the settle without any remount.
 */
export const MarkdownStreamingContext = createContext(false);

/**
 * Code-fence renderer for Streamdown's ``pre`` slot.
 *
 * Must be a real component (not a closure): it subscribes to
 * MarkdownStreamingContext so the settle transition reaches code/mermaid
 * blocks even though Streamdown memoizes blocks by content and never
 * re-invokes ``pre`` for unchanged content. Context consumers re-render
 * under React.memo; plain closures would not.
 */
export function StreamingCodeRenderer(
  props: HTMLAttributes<HTMLPreElement> & {
    children?: React.ReactNode;
  },
) {
  const isStreaming = useContext(MarkdownStreamingContext);
  const codeChild = Children.toArray(props.children).find((child) =>
    isValidElement<{ className?: string; children?: React.ReactNode }>(child),
  );

  if (codeChild?.props) {
    const className = codeChild.props.className || "";
    const langMatch = className.match(/language-([\w-]+)/);
    const language = langMatch?.[1] ?? "text";
    const code = codeChild.props.children || "";

    if (typeof code === "string") {
      const normalizedLanguage = language.toLowerCase();
      if (normalizedLanguage === "mermaid" || normalizedLanguage === "mmd") {
        return (
          <Suspense fallback={null}>
            <MermaidBlock
              code={code}
              isStreaming={isStreaming}
              className="my-3"
            />
          </Suspense>
        );
      }

      if (CHART_FENCE_LANGS.has(normalizedLanguage)) {
        return (
          <Suspense fallback={null}>
            <ChartBlock
              code={code}
              isStreaming={isStreaming}
              className="my-3"
            />
          </Suspense>
        );
      }

      // Inline media fences (```video / ```audio / bare media URL) render
      // native players instead of a dead code block.
      if (!isStreaming) {
        const media = mediaFromFence(code, language);
        if (media?.kind === "video") {
          return <VideoCard src={media.src} filename={media.filename} />;
        }
        if (media?.kind === "audio") {
          return <AudioCard src={media.src} filename={media.filename} />;
        }
      }

      return (
        <CodeBlock
          code={code}
          language={language}
          isStreaming={isStreaming}
          showLineNumbers={code.split("\n").length > 3}
          className="my-3"
        >
          <CodeBlockCopyButton />
        </CodeBlock>
      );
    }
  }

  return <pre {...props} />;
}
