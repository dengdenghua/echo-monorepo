import { useMemo } from "react";
import type { StreamdownProps } from "streamdown";

import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { rehypeSplitWordsIntoSpans } from "../rehype";
import { useMathModules } from "../rehype/math-plugins";

type StreamdownPluginBundle = Pick<
  StreamdownProps,
  "remarkPlugins" | "rehypePlugins"
>;

// Security (audit R-01): rehype-sanitize MUST stay eager between rehype-raw and
// rehype-katex even while remark-math + rehype-katex load asynchronously.
const BASE_EAGER_PLUGINS: StreamdownPluginBundle = {
  remarkPlugins: [remarkGfm],
  rehypePlugins: [rehypeRaw, rehypeSanitize],
};

const HUMAN_EAGER_PLUGINS: StreamdownPluginBundle = {
  remarkPlugins: [],
  rehypePlugins: [],
};

export function useStreamdownPlugins(): StreamdownPluginBundle {
  const math = useMathModules();
  return useMemo<StreamdownPluginBundle>(() => {
    if (!math) return BASE_EAGER_PLUGINS;
    return {
      remarkPlugins: [
        remarkGfm,
        [math.remarkMath, { singleDollarTextMath: true }],
      ],
      rehypePlugins: [
        rehypeRaw,
        rehypeSanitize,
        [math.rehypeKatex, { output: "html" }],
      ],
    };
  }, [math]);
}

export function useStreamdownPluginsWithWordAnimation(): StreamdownPluginBundle {
  const base = useStreamdownPlugins();
  // useMemo keeps the composed array identity stable so downstream
  // components that `useMemo` on `rehypePlugins` don't thrash.
  return useMemo<StreamdownPluginBundle>(
    () => ({
      remarkPlugins: base.remarkPlugins,
      rehypePlugins: [
        ...(base.rehypePlugins ?? []).filter(
          (plugin) => plugin !== undefined,
        ),
        rehypeSplitWordsIntoSpans,
      ],
    }),
    [base],
  );
}

export function useHumanMessagePlugins(): StreamdownPluginBundle {
  const math = useMathModules();
  return useMemo<StreamdownPluginBundle>(() => {
    if (!math) return HUMAN_EAGER_PLUGINS;
    return {
      remarkPlugins: [[math.remarkMath, { singleDollarTextMath: true }]],
      rehypePlugins: [[math.rehypeKatex, { output: "html" }]],
    };
  }, [math]);
}
