import type { AgentHubAsset } from "@/appliance/agent-assets";
import type { HubApp } from "@/appliance/hub";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";
import { cn } from "@/lib/utils";

export function matchAgentSemanticGlassIcon(
  text: string,
): EchoGlassIconId | null {
  if (!text) return null;
  if (/\bmail|gmail|outlook.*(mail|email)|imap|smtp|邮件|邮箱/i.test(text)) {
    return "mail";
  }
  if (
    /calendar|schedule|todo|task|checklist|kanban|linear|jira|日程|日历|任务|待办|看板/i.test(
      text,
    )
  ) {
    return "checklist";
  }
  if (
    /\brec\b|record|remotion|video|film|cinema|clip|movie|录制|视频|剪辑|影视/i.test(
      text,
    )
  ) {
    return "play-file";
  }
  if (
    /语音|voice|speech|\btts\b|audio|music|podcast|播客|音频|音乐|配音/i.test(
      text,
    )
  ) {
    return "speaker";
  }
  if (
    /figma|canva|design|\bui\b|\bux\b|product.?design|image|photo|poster|vision|seedream|图像|图片|海报|设计|视觉/i.test(
      text,
    )
  ) {
    return "picture";
  }
  if (/drive|sharepoint|dropbox|onedrive|cloud.?storage|网盘|云盘/i.test(text)) {
    return "drive";
  }
  if (
    /airtable|database|\bsql\b|postgres|supabase|neon|storage|nas|sync|数据库|存储|同步/i.test(
      text,
    )
  ) {
    return "database";
  }
  if (
    /deepnote|hex|posthog|analytics|chart|stats|metric|finance|stock|trading|stripe|shopify|hubspot|分析|统计|金融|交易|财务|数据/i.test(
      text,
    )
  ) {
    return "chart";
  }
  if (
    /slack|teams|feishu|lark|dingtalk|wecom|wechat|discord|telegram|\bchat\b|飞书|钉钉|企微|企业微信|聊天|消息/i.test(
      text,
    )
  ) {
    return "chat";
  }
  if (/browser|web|search|fetch|crawl|playwright|浏览|搜索|网页/i.test(text)) {
    return "globe";
  }
  if (
    /\bdoc|pdf|ppt|excel|sheet|word|wiki|note|notion|paper|report|文档|表格|论文|报告|知识/i.test(
      text,
    )
  ) {
    return "book";
  }
  if (
    /security|safety|vuln|auth|oauth|shield|legal|audit|隐私|安全|权限|合规|审计/i.test(
      text,
    )
  ) {
    return "shield";
  }
  if (
    /workflow|automation|cron|n8n|zapier|temporal|circleci|\bci\b|deploy|netlify|render|vercel|工作流|自动化|部署/i.test(
      text,
    )
  ) {
    return "bolt";
  }
  if (/expo|mobile|\bios\b|android|phone|app.?router|移动|手机/i.test(text)) {
    return "grid";
  }
  if (
    /opencode|codex[-_\s]?cli|claude[-_\s]?code|coderabbit|github|gitlab|sentry|cursor|copilot|\bcli\b|terminal|shell|\badb\b|shizuku|编程|代码|终端/i.test(
      text,
    )
  ) {
    return "terminal";
  }
  if (
    /hugging.?face|openai|gemini|anthropic|claude|qwen|minimax|deepseek|\bllm\b|model|模型|推理/i.test(
      text,
    )
  ) {
    return "helix";
  }
  return null;
}

export function resolveAgentAssetGlassIcon(
  asset: AgentHubAsset,
): EchoGlassIconId | null {
  const primary = `${asset.id} ${asset.name}`.toLowerCase();
  const primaryMatch = matchAgentSemanticGlassIcon(primary);
  if (primaryMatch) return primaryMatch;

  const secondary = asset.description
    .toLowerCase()
    .replace(/\b(in|into|for|with)\s+codex\b/gi, "");
  const secondaryMatch = matchAgentSemanticGlassIcon(secondary);
  if (secondaryMatch) return secondaryMatch;

  if (asset.kind === "connector") return "link";
  if (asset.kind === "skill") return "bolt";
  return null;
}

export function HubSquircleIcon({
  icon,
  className = "size-12",
}: {
  icon: EchoGlassIconId;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="echo-entity-icon"
      data-echo-glass-icon={icon}
      className={cn(
        "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-[22.5%] select-none",
        "shadow-[0_1px_2px_rgba(0,0,0,0.14),0_4px_10px_-3px_rgba(0,0,0,0.22)]",
        className,
      )}
    >
      <EchoAppIcon icon={icon} variant="square" className="block size-full" />
    </span>
  );
}

export function HubDeviceAppIcon({
  app,
  className = "size-12",
}: {
  app: HubApp;
  className?: string;
}) {
  if (
    app.id === "navidrome" ||
    /navidrome|music|audio|音乐|音频/i.test(
      `${app.id} ${app.name} ${app.nameZh}`,
    )
  ) {
    return <HubSquircleIcon icon="speaker" className={className} />;
  }
  return (
    <EchoEntityIcon
      id={app.id}
      name={app.nameZh || app.name}
      category={app.category}
      iconKey={app.icon}
      kind="app"
      size="xl"
      className={className}
    />
  );
}

export function HubAgentAssetIcon({
  asset,
  className = "size-12",
}: {
  asset: AgentHubAsset;
  className?: string;
}) {
  const matchedIcon = resolveAgentAssetGlassIcon(asset);
  if (matchedIcon) {
    return <HubSquircleIcon icon={matchedIcon} className={className} />;
  }
  return (
    <EchoEntityIcon
      id={asset.id}
      name={asset.name}
      tags={[asset.description, asset.source]}
      kind={asset.kind === "workbench" ? "app" : asset.kind}
      size="xl"
      className={className}
    />
  );
}
