import type { CrossDeviceClipboardItem } from "@/appliance/super-device-clipboard";

export type SuperHubItemCategory =
  | "invoice_doc"
  | "document"
  | "image_visual"
  | "archive_pkg"
  | "web_url"
  | "code_or_log"
  | "otp_code"
  | "plain_text";

export interface SuperHubIntentChip {
  id: string;
  label: string;
  category: SuperHubItemCategory;
  title: string;
  prompt: string;
}

function itemSummary(item: CrossDeviceClipboardItem): string {
  const name = item.fileName || item.text;
  return item.blobUrl ? `${name} (${item.blobUrl})` : name;
}

export function classifySuperHubItemIntents(
  item: CrossDeviceClipboardItem,
): SuperHubIntentChip[] {
  const raw = (item.fileName || item.text || "").trim();
  const lower = raw.toLowerCase();
  const target = itemSummary(item);

  if (item.kind === "otp" || item.otpCode) {
    const code = item.otpCode || raw;
    return [
      {
        id: `${item.id}-otp`,
        label: "自动验证待办",
        category: "otp_code",
        title: `验证码流转 · ${code}`,
        prompt: `我收到了验证码「${code}」（来自 ${item.sourceDevice || "跨端设备"}），请检查当前需要验证的任务并协助继续执行。`,
      },
    ];
  }

  if (
    item.kind === "image" ||
    /\.(png|jpe?g|webp|gif|bmp|heic|svg)$/i.test(lower)
  ) {
    return [
      {
        id: `${item.id}-ocr`,
        label: "识别图内信息",
        category: "image_visual",
        title: `识图提炼 · ${item.fileName || "图片"}`,
        prompt: `请识别「ECHO AI 超级中转站」中的图片 ${target}，提取图中的文字、金额/表格或界面关键问题并整理成摘要。`,
      },
      {
        id: `${item.id}-photo-nas`,
        label: "归档到相册",
        category: "image_visual",
        title: `归档图片 · ${item.fileName || "图片"}`,
        prompt: `请将中转站图片 ${target} 按拍摄主题与日期归档到 Echo NAS 照片库（需先给出归档路径并询问确认）。`,
      },
    ];
  }

  if (
    /(发票|报销|收据|对账|合同|报价|invoice|receipt|contract)/i.test(lower) ||
    /\.(xlsx?|csv)$/i.test(lower)
  ) {
    return [
      {
        id: `${item.id}-invoice`,
        label: "提取金额/条款",
        category: "invoice_doc",
        title: `票据/合同解析 · ${raw.slice(0, 24)}`,
        prompt: `请解析「ECHO AI 超级中转站」中的文件 ${target}：提取金额、开票/签署方、日期与关键风险条款，输出结构化核对表。`,
      },
      {
        id: `${item.id}-invoice-nas`,
        label: "归档财务区",
        category: "invoice_doc",
        title: `财务归档 · ${raw.slice(0, 24)}`,
        prompt: `请将文件 ${target} 重命名为「日期-主题-金额」规范格式并归档到 NAS 财务目录，执行移动前先给我预览清单。`,
      },
    ];
  }

  if (/\.(zip|tar|gz|tgz|xz|7z|rar)$/i.test(lower)) {
    return [
      {
        id: `${item.id}-archive`,
        label: "安全解包检视",
        category: "archive_pkg",
        title: `检视压缩包 · ${item.fileName || "归档"}`,
        prompt: `请先列出中转站压缩包 ${target} 内的目录结构与可疑文件检查结果，确认安全后再决定是否解压归档。`,
      },
    ];
  }

  if (
    item.kind === "file" ||
    /\.(pdf|docx?|pptx?|md|txt|rtf)$/i.test(lower)
  ) {
    return [
      {
        id: `${item.id}-doc-summary`,
        label: "提炼摘要",
        category: "document",
        title: `文档精读 · ${item.fileName || "文档"}`,
        prompt: `请阅读「ECHO AI 超级中转站」中的文档 ${target}，提炼 3-5 条核心结论与可执行行动项。`,
      },
      {
        id: `${item.id}-doc-nas`,
        label: "存入知识库",
        category: "document",
        title: `归档知识库 · ${item.fileName || "文档"}`,
        prompt: `请为文档 ${target} 生成分类标签并归档到 Echo 私有 NAS 知识库（先给出目标路径并待我批准）。`,
      },
    ];
  }

  if (item.kind === "url" || /^https?:\/\//i.test(raw)) {
    return [
      {
        id: `${item.id}-url-summary`,
        label: "抓重点总结",
        category: "web_url",
        title: "网页提炼总结",
        prompt: `请读取并总结「ECHO AI 超级中转站」中的网页链接：${raw}\n列出核心观点、重要数据及和我当前工作的关联建议。`,
      },
      {
        id: `${item.id}-url-save`,
        label: "收藏到资料库",
        category: "web_url",
        title: "网页收藏归档",
        prompt: `请整理网页 ${raw} 的标题、摘要与主题标签，写入 Echo 本地资料收藏索引。`,
      },
    ];
  }

  if (
    /(Traceback|TypeError|SyntaxError|Exception|ERROR|SELECT\s+|import\s+|function\s+|=>|\{[\s\S]*\})/i.test(
      raw,
    )
  ) {
    return [
      {
        id: `${item.id}-code`,
        label: "诊断报错/代码",
        category: "code_or_log",
        title: "代码与日志诊断",
        prompt: `请诊断以下来自「ECHO AI 超级中转站」的代码或报错日志，指出根因并给出修复方案：\n\n\`\`\`\n${raw}\n\`\`\``,
      },
    ];
  }

  return [
    {
      id: `${item.id}-todo`,
      label: "转成待办",
      category: "plain_text",
      title: "文本拆解待办",
      prompt: `请将「ECHO AI 超级中转站」中的这段记录拆解为高/中/低优先级待办事项：\n\n${raw}`,
    },
    {
      id: `${item.id}-polish`,
      label: "整理成纪要",
      category: "plain_text",
      title: "文本结构化整理",
      prompt: `请把以下文本整理成条理清晰的中文工作纪要与结论要点：\n\n${raw}`,
    },
  ];
}

export function buildSuperHubBatchIntent(
  items: readonly CrossDeviceClipboardItem[],
  mode: "compare" | "archive_nas",
): { title: string; prompt: string } {
  const lines = items
    .map(
      (item, idx) =>
        `${idx + 1}. [${item.sourceDevice || "跨端"}] ${itemSummary(item)}`,
    )
    .join("\n");

  if (mode === "compare") {
    return {
      title: `跨端素材对比 (${items.length} 项)`,
      prompt: `请横向对比分析以下来自「ECHO AI 超级中转站」的 ${items.length} 项素材，指出共同点、关键差异和决策建议：\n\n${lines}`,
    };
  }

  return {
    title: `批量归档 NAS (${items.length} 项)`,
    prompt: `请为以下 ${items.length} 项中转站素材制定安全的 Echo NAS 分类命名与归档方案（写入 /srv/echo-data 前先展示预览并等待批准）：\n\n${lines}`,
  };
}
