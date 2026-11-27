import { lazy, Suspense } from "react";

import { useStreamdownPlugins } from "@/core/streamdown";
import { cn } from "@/lib/utils";

const LazyStreamdown = lazy(() =>
  import("@/components/ai-elements/streamdown-host").then((module) => ({
    default: module.LocalizedStreamdown,
  })),
);

/** Renders structured Square tutorial/description Markdown cleanly with fallback. */
export function SquareMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const plugins = useStreamdownPlugins();
  if (!content.trim()) return null;

  return (
    <Suspense
      fallback={
        <p
          className={cn(
            "whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90",
            className,
          )}
        >
          {content}
        </p>
      }
    >
      <div
        className={cn(
          "prose prose-sm dark:prose-invert max-w-none break-words text-foreground/90 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-medium [&_li]:my-0.5 [&_ol]:my-2 [&_p]:my-2 [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border-subtle [&_ul]:my-2",
          className,
        )}
      >
        <LazyStreamdown {...plugins}>{content}</LazyStreamdown>
      </div>
    </Suspense>
  );
}
