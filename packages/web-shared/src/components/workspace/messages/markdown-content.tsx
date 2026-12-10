import { useMemo, memo, useContext } from "react";
import type {
  AnchorHTMLAttributes,
  HTMLAttributes,
  ImgHTMLAttributes,
} from "react";
import {
  MarkdownStreamingContext,
  StreamingCodeRenderer,
} from "./markdown-code-renderer";

import {
  MessageResponse,
  type MessageResponseProps,
} from "@/components/ai-elements/message";
import { LinkedFileReference } from "./linked-file-reference";
import { MarkdownImage } from "./markdown-image";
import { ImageGalleryScope } from "./image-gallery";
import { parseFileReference } from "@/core/navigation/file-reference";
import { remarkFileURLs } from "@/core/navigation/remark-file-urls";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { GeneratedFileReference } from "./generated-file-reference";
import { MarkdownTable } from "./markdown-table";
import {
  artifactRefFromMarkdownHref,
  dispatchOpenArtifact,
} from "@/core/artifacts/open-artifact";
import { createMarkdownPreparer, prepareMarkdown } from "./prepare-markdown";
export {
  stabilizeMarkdownTableCodePipes,
  stripLeakedControlMarkup,
} from "./prepare-markdown";
import { useLocalSettings } from "@/core/settings";
import { useStreamdownPlugins } from "@/core/streamdown";
import { cn } from "@/lib/utils";

import { CitationLink } from "../citations/citation-link";

function StreamingTable(props: Parameters<typeof MarkdownTable>[0]) {
  const isStreaming = useContext(MarkdownStreamingContext);
  return <MarkdownTable {...props} isStreaming={isStreaming} />;
}

/**
 * Chat font-size → ``prose-*`` variant.
 *
 * The old implementation wrapped the markdown content in a
 * ``<div className="text-[Npx] leading-[N]">`` override. That broke
 * tailwindcss-typography's em-based cascade: ``prose`` computes
 * h1/h2/p/ul/blockquote sizes as multiples of the root font-size, so
 * forcing a concrete pixel size at the root collapses the heading
 * hierarchy and throws off paragraph rhythm and list alignment.
 *
 * Using the official ``prose-sm|base|lg`` variants keeps all relative
 * proportions intact — headings stay proportionally larger than body,
 * list indents stay aligned, code and blockquote padding stays sane.
 */
const CHAT_PROSE_SIZE: Record<"small" | "medium" | "large", string> = {
  small: "prose-sm",
  medium: "prose-base",
  large: "prose-lg",
};

function isExternalUrl(href: string | undefined): boolean {
  return !!href && /^https?:\/\//.test(href);
}

export type MarkdownContentProps = {
  content: string;
  isLoading: boolean;
  rehypePlugins?: MessageResponseProps["rehypePlugins"];
  className?: string;
  remarkPlugins?: MessageResponseProps["remarkPlugins"];
  components?: MessageResponseProps["components"];
  chatFontSize?: "small" | "medium" | "large";
};

/**
 * Renders markdown content via Streamdown + shiki syntax highlighting.
 *
 * Wrapped in React.memo so that completed (non-streaming) messages
 * skip re-rendering when the parent re-renders due to an unrelated
 * streaming token in a different group. The custom comparator checks
 * only the props that affect output: content, isLoading, prose size,
 * and component overrides.
 */
export const MarkdownContent = memo(
  function MarkdownContent({
    content,
    isLoading,
    rehypePlugins,
    className,
    remarkPlugins,
    components: componentsFromProps,
    chatFontSize: chatFontSizeProp,
  }: MarkdownContentProps) {
    const [settings] = useLocalSettings();
    const streamdownPlugins = useStreamdownPlugins();
    const resolvedRemarkPlugins = useMemo(
      () => [
        ...(remarkPlugins ?? streamdownPlugins.remarkPlugins ?? []),
        remarkFileURLs,
      ],
      [remarkPlugins, streamdownPlugins.remarkPlugins],
    );
    const proseSizeClass =
      CHAT_PROSE_SIZE[chatFontSizeProp ?? settings.display.chat_font_size];
    const prepare = useMemo(
      () => (isLoading ? createMarkdownPreparer() : prepareMarkdown),
      [isLoading],
    );
    const publicContent = useMemo(() => prepare(content), [prepare, content]);
    const components = useMemo(() => {
      return {
        table: StreamingTable,
        a: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => {
          if (typeof props.children === "string") {
            const match = /^citation:(.+)$/.exec(props.children);
            if (match) {
              const [, text] = match;
              return <CitationLink {...props}>{text}</CitationLink>;
            }
          }
          const { className, target, rel, onClick, ...rest } = props;
          const external = isExternalUrl(props.href);
          const generatedArtifact = props.href
            ? artifactRefFromMarkdownHref(props.href)
            : null;
          if (generatedArtifact?.startsWith("workspace-output:")) {
            const label =
              typeof props.children === "string" ? props.children : undefined;
            return (
              <GeneratedFileReference
                artifactRef={generatedArtifact}
                href={props.href}
                label={label}
              />
            );
          }
          const file =
            !external &&
            props.href &&
            !generatedArtifact?.startsWith("workspace-output:")
              ? parseFileReference(props.href)
              : null;
          if (file)
            return (
              <LinkedFileReference
                {...file}
                label={
                  typeof props.children === "string"
                    ? props.children
                    : undefined
                }
              />
            );
          return (
            <RoutedWebLink
              {...rest}
              className={cn(
                "text-primary decoration-primary/30 hover:decoration-primary/60 underline underline-offset-2 transition-colors",
                className,
              )}
              openTargetSource="markdown"
              onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented || !props.href) return;
                const artifactRef = artifactRefFromMarkdownHref(props.href);
                if (artifactRef && dispatchOpenArtifact(artifactRef)) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              target={target ?? (external ? "_blank" : undefined)}
              rel={rel ?? (external ? "noopener noreferrer" : undefined)}
            />
          );
        },
        // Streamdown invokes `pre` for code fences; the streaming flag
        // travels via context inside StreamingCodeRenderer (see above).
        pre: (props: HTMLAttributes<HTMLPreElement>) => (
          <StreamingCodeRenderer {...props} />
        ),
        // Rich image card: skeleton while loading, click-to-zoom lightbox,
        // graceful failure. Bare Streamdown <img> otherwise.
        img: (props: ImgHTMLAttributes<HTMLImageElement>) => (
          <MarkdownImage {...props} />
        ),
        // File citation. The rehypeFileReferences plugin has
        // transformed inline `path.ext:12-34` code into a <file-ref> element
        // carrying path + lines as data attributes; we render it as a chip.
        "file-ref": (props: { path?: string; lines?: string }) => {
          if (!props.path) return null;
          return <LinkedFileReference path={props.path} lines={props.lines} />;
        },
        ...componentsFromProps,
      };
      // No `isLoading` dependency: the streaming flag travels via
      // MarkdownStreamingContext so the components identity stays stable
      // across the whole stream → settled lifecycle.
    }, [componentsFromProps]);

    if (!content) return null;
    if (!publicContent) return null;

    // Pass the prose-size variant *into* MessageResponse's className rather
    // than wrapping in an outer <div>. MessageResponse forwards the class
    // onto Streamdown's root prose container, so the cascade inside — h1/h2/
    // p/ul/blockquote — stays relative to prose's baseline.
    //
    // The stream→settled transition deliberately does NOT remount this tree:
    // blocks stay mounted (no shiki re-highlight / table relayout flicker at
    // the moment the user starts reading). Settling is carried by
    // MarkdownStreamingContext (context pierces Streamdown's content-memoized
    // blocks) plus the aria-busy wrapper below — Streamdown itself drops
    // unknown rest props, so the wrapper is where accessibility lands in
    // production.
    return (
      <ImageGalleryScope>
        <MarkdownStreamingContext.Provider value={isLoading}>
          <div aria-busy={isLoading || undefined}>
            <MessageResponse
              className={cn(
                // `whitespace-pre-wrap` preserves intentional soft line breaks inside
                // prose, but it must NOT apply to the container's own text nodes.
                // Streamdown splits markdown into sibling blocks and leaves the
                // separator newlines between them as bare text nodes on the root — a
                // `## heading` followed by a 12-row table leaves ~89 raw newlines
                // there. Under pre-wrap each one rendered as a real blank line, so a
                // table could be preceded by 1000px+ of void. Applying pre-wrap to
                // the text blocks instead collapses that inter-block whitespace while
                // keeping soft breaks. Lists are excluded on purpose: Streamdown
                // already sets `whitespace-normal` on ul/ol for the same reason.
                "chat-markdown whitespace-normal",
                "[&_p]:whitespace-pre-wrap [&_blockquote]:whitespace-pre-wrap",
                "[&_h1]:whitespace-pre-wrap [&_h2]:whitespace-pre-wrap",
                "[&_h3]:whitespace-pre-wrap [&_h4]:whitespace-pre-wrap",
                "[&_h5]:whitespace-pre-wrap [&_h6]:whitespace-pre-wrap",
                proseSizeClass,
                className,
              )}
              remarkPlugins={resolvedRemarkPlugins}
              rehypePlugins={rehypePlugins ?? streamdownPlugins.rehypePlugins}
              components={components}
              isAnimating={isLoading}
              aria-busy={isLoading || undefined}
            >
              {publicContent}
            </MessageResponse>
          </div>
        </MarkdownStreamingContext.Provider>
      </ImageGalleryScope>
    );
  },
  (prev, next) => {
    return (
      prev.content === next.content &&
      prev.isLoading === next.isLoading &&
      prev.className === next.className &&
      prev.chatFontSize === next.chatFontSize &&
      prev.remarkPlugins === next.remarkPlugins &&
      prev.rehypePlugins === next.rehypePlugins &&
      prev.components === next.components
    );
  },
);
