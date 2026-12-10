import { useContext, useMemo } from "react";
import {
  Streamdown,
  defaultRehypePlugins,
  defaultRemarkPlugins,
} from "streamdown";
import type { StreamdownProps, StreamdownTranslations } from "streamdown";
import "katex/dist/katex.min.css";

import { I18nContext } from "@/core/i18n/context";
import { useMathModules } from "@/core/rehype/math-plugins";
import {
  MarkdownStreamingContext,
  StreamingCodeRenderer,
} from "@/components/workspace/messages/markdown-code-renderer";

export type { StreamdownProps } from "streamdown";

const zhCN: Partial<StreamdownTranslations> = {
  close: "关闭",
  copied: "已复制",
  copyCode: "复制代码",
  copyLink: "复制链接",
  copyTable: "复制表格",
  copyTableAsCsv: "复制表格为 CSV",
  copyTableAsMarkdown: "复制表格为 Markdown",
  copyTableAsTsv: "复制表格为 TSV",
  downloadTable: "下载表格",
  downloadFile: "下载文件",
  downloadTableAsCsv: "下载 CSV 表格",
  downloadTableAsMarkdown: "下载 Markdown 表格",
  downloadImage: "下载图片",
  imageNotAvailable: "图片不可用",
  downloadDiagram: "下载图表",
  downloadDiagramAsMmd: "下载 Mermaid 源文件",
  downloadDiagramAsPng: "下载 PNG 图表",
  downloadDiagramAsSvg: "下载 SVG 图表",
  errorMermaid: "图表渲染失败",
  mermaidAriaLabel: "Mermaid 图表",
  viewFullscreen: "全屏查看",
  exitFullscreen: "退出全屏",
  openExternalLink: "打开外部链接",
  externalLinkWarning: "即将访问外部网站",
  openLink: "打开链接",
  resetView: "重置视图",
  zoomIn: "放大",
  zoomOut: "缩小",
};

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
  const labels = useMemo(
    () => (locale === "zh-CN" ? { ...zhCN, ...translations } : translations),
    [locale, translations],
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
