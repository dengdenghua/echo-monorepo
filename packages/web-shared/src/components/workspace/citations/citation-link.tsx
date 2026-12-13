import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
} from "lucide-react";
import { useState, type ComponentProps } from "react";
import type { ExtraProps } from "streamdown";

import { Badge } from "@/components/ui/badge";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

const CITATION_COPY = {
  "zh-CN": {
    visitSource: "访问来源",
    copyLink: "复制链接",
    copied: "已复制",
    verifiedHttps: "HTTPS 安全连接",
  },
  "en-US": {
    visitSource: "Visit source",
    copyLink: "Copy link",
    copied: "Copied",
    verifiedHttps: "HTTPS",
  },
  "ja-JP": {
    visitSource: "ソースを開く",
    copyLink: "リンクをコピー",
    copied: "コピー済み",
    verifiedHttps: "HTTPS",
  },
  "ko-KR": {
    visitSource: "출처 열기",
    copyLink: "링크 복사",
    copied: "복사됨",
    verifiedHttps: "HTTPS",
  },
} as const;

function citationCopy(locale: string) {
  if (locale.startsWith("zh")) return CITATION_COPY["zh-CN"];
  if (locale.startsWith("ja")) return CITATION_COPY["ja-JP"];
  if (locale.startsWith("ko")) return CITATION_COPY["ko-KR"];
  return CITATION_COPY["en-US"];
}

function parseCitationMeta(url: string) {
  try {
    const parsed = new URL(url);
    const domain = parsed.hostname.replace(/^www\./i, "");
    const segments = parsed.pathname
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    const breadcrumb = segments.length > 0 ? `/${segments.join(" / ")}` : "";
    return {
      domain,
      breadcrumb,
      isHttps: parsed.protocol === "https:",
      monogram: (domain[0] || "W").toUpperCase(),
    };
  } catch (e) {
    swallow(e);
    return {
      domain: url,
      breadcrumb: "",
      isHttps: false,
      monogram: "W",
    };
  }
}

function parseTitleSnippet(title?: string): {
  heading?: string;
  snippet?: string;
} {
  if (!title?.trim()) return {};
  const parts = title.split(/\s+[—–|·]\s+/);
  if (parts.length >= 2) {
    return {
      heading: parts[0]?.trim() || undefined,
      snippet: parts.slice(1).join(" · ").trim() || undefined,
    };
  }
  return { snippet: title.trim() };
}

export function CitationLink({
  node: _node,
  href,
  title,
  children,
  ...props
}: ComponentProps<"a"> & ExtraProps) {
  const { locale } = useI18n();
  const copy = citationCopy(locale);
  const [copied, setCopied] = useState(false);

  const meta = parseCitationMeta(href ?? "");
  const titleMeta = parseTitleSnippet(title);

  // Priority: children > domain
  const childrenText =
    typeof children === "string"
      ? children.replace(/^citation:\s*/i, "")
      : null;
  const isGenericText = childrenText === "Source" || childrenText === "来源";
  const displayText = (!isGenericText && childrenText) || meta.domain;
  const cardTitle = titleMeta.heading || displayText;

  const handleCopy = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!href) return;
    void copyTextToClipboard(href)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch((err) => swallow(err, "citation-copy"));
  };

  return (
    <HoverCard closeDelay={120} openDelay={140}>
      <HoverCardTrigger asChild>
        <RoutedWebLink
          href={href}
          openTargetSource="citation"
          className="inline-flex items-center"
          onClick={(e) => e.stopPropagation()}
          {...props}
        >
          <Badge
            variant="secondary"
            className="hover:bg-secondary/80 mx-0.5 cursor-pointer gap-1 rounded-full px-2 py-0.5 text-xs font-normal transition-colors"
          >
            <GlobeIcon className="text-muted-foreground size-2.5 shrink-0" />
            <span className="max-w-[140px] truncate">{displayText}</span>
            <ExternalLinkIcon className="size-2.5 shrink-0 opacity-70" />
          </Badge>
        </RoutedWebLink>
      </HoverCardTrigger>
      <HoverCardContent
        className={cn("relative w-80 overflow-hidden p-0", props.className)}
      >
        <div className="space-y-2.5 p-3">
          <div className="flex items-start gap-2.5">
            <div className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold">
              {meta.monogram}
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground truncate text-[11px] font-medium">
                  {meta.domain}
                </span>
                {meta.isHttps ? (
                  <LockIcon
                    className="size-2.5 shrink-0 text-emerald-500"
                    aria-label={copy.verifiedHttps}
                  />
                ) : null}
              </div>
              {cardTitle ? (
                <h4 className="line-clamp-2 text-sm leading-snug font-medium">
                  {cardTitle}
                </h4>
              ) : null}
            </div>
          </div>

          {titleMeta.snippet ? (
            <p className="text-muted-foreground line-clamp-3 text-xs leading-relaxed">
              {titleMeta.snippet}
            </p>
          ) : null}

          {href ? (
            <p className="text-muted-foreground/85 bg-muted/40 truncate rounded-md px-2 py-1 font-mono text-[11px]">
              {meta.domain}
              {meta.breadcrumb || ""}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t pt-2">
            <RoutedWebLink
              href={href}
              openTargetSource="citation-preview"
              className="text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline"
            >
              {copy.visitSource}
              <ExternalLinkIcon className="size-3" />
            </RoutedWebLink>
            {href ? (
              <button
                type="button"
                onClick={handleCopy}
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors"
              >
                {copied ? (
                  <>
                    <CheckIcon className="size-3 text-emerald-500" />
                    <span>{copy.copied}</span>
                  </>
                ) : (
                  <>
                    <CopyIcon className="size-3" />
                    <span>{copy.copyLink}</span>
                  </>
                )}
              </button>
            ) : null}
          </div>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
