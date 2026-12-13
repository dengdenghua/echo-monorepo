import { useContext, useMemo } from "react";
import {
  Streamdown,
  defaultRehypePlugins,
  defaultRemarkPlugins,
} from "streamdown";
import type { StreamdownProps } from "streamdown";
import "katex/dist/katex.min.css";

import { I18nContext } from "@/core/i18n/context";
import { streamdownLabels } from "@/core/i18n/locales/streamdown";
import { useMathModules } from "@/core/rehype/math-plugins";
import {
  MarkdownStreamingContext,
  StreamingCodeRenderer,
} from "@/components/workspace/messages/markdown-code-renderer";

export type { StreamdownProps } from "streamdown";

const rawComponents = { pre: StreamingCodeRenderer };
const defaultRemark = Object.values(defaultRemarkPlugins);
const defaultRehype = Object.values(defaultRehypePlugins);

export function LocalizedStreamdown({
  components,
  remarkPlugins,
  rehypePlugins,
  translations,
  ...props
}: StreamdownProps) {
  const locale = useContext(I18nContext)?.locale;
  const math = useMathModules();
  const defaults = locale && streamdownLabels[locale];
  const labels = useMemo(
    () => (defaults ? { ...defaults, ...translations } : translations),
    [defaults, translations],
  );
  const renderers = useMemo(() => {
    if (!locale) return components;
    return components ? { ...rawComponents, ...components } : rawComponents;
  }, [components, locale]);
  // Streamdown 2 makes math and syntax highlighting optional. Reuse Echo's
  // existing lazy math modules and code renderer on bare Markdown surfaces too.
  const remark = useMemo(
    () =>
      remarkPlugins ?? (math ? [...defaultRemark, math.remarkMath] : undefined),
    [remarkPlugins, math],
  );
  const rehype = useMemo(
    () =>
      rehypePlugins ??
      (math ? [...defaultRehype, math.rehypeKatex] : undefined),
    [rehypePlugins, math],
  );
  return (
    <MarkdownStreamingContext.Provider value={Boolean(props.isAnimating)}>
      <Streamdown
        {...props}
        translations={labels}
        components={renderers}
        remarkPlugins={remark}
        rehypePlugins={rehype}
      />
    </MarkdownStreamingContext.Provider>
  );
}

export default LocalizedStreamdown;
