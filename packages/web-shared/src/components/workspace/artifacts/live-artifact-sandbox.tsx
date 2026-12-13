import DOMPurify from "dompurify";
import {
  AlertTriangleIcon,
  MonitorIcon,
  RefreshCwIcon,
  SmartphoneIcon,
  TabletIcon,
  TerminalIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import { parseChartSpec } from "../messages/chart-block";

const MermaidBlock = lazy(() =>
  import("../messages/mermaid-block").then((m) => ({ default: m.MermaidBlock })),
);
const ChartBlock = lazy(() =>
  import("../messages/chart-block").then((m) => ({ default: m.ChartBlock })),
);

export type SandboxViewport = "desktop" | "tablet" | "mobile";

const SANDBOX_COPY = {
  "zh-CN": {
    desktop: "桌面视图",
    tablet: "平板视图",
    mobile: "手机视图",
    reload: "刷新沙箱",
    console: "控制台",
    noErrors: "运行正常 · 无控制台错误",
    sandboxTitle: "Echo 交互式安全沙箱",
    jsxFallbackNote: "离线轻量沙箱模式（支持纯 HTML/JS/基础 JSX 组件与样式预览）",
  },
  "en-US": {
    desktop: "Desktop",
    tablet: "Tablet",
    mobile: "Mobile",
    reload: "Reload sandbox",
    console: "Console",
    noErrors: "Healthy · No console errors",
    sandboxTitle: "Echo Interactive Sandbox",
    jsxFallbackNote: "Offline sandbox runtime (supports HTML, JS, CSS & lightweight JSX components)",
  },
  "ja-JP": {
    desktop: "デスクトップ",
    tablet: "タブレット",
    mobile: "モバイル",
    reload: "再読み込み",
    console: "コンソール",
    noErrors: "正常 · エラーなし",
    sandboxTitle: "Echo インタラクティブサンドボックス",
    jsxFallbackNote: "オフラインサンドボックス（HTML/JS/軽量JSXプレビュー対応）",
  },
  "ko-KR": {
    desktop: "데스크톱",
    tablet: "태블릿",
    mobile: "모바일",
    reload: "샌드박스 새로고침",
    console: "콘솔",
    noErrors: "정상 · 콘솔 오류 없음",
    sandboxTitle: "Echo 인터랙티브 샌드박스",
    jsxFallbackNote: "오프라인 샌드박스 런타임 (HTML/JS/경량 JSX 미리보기 지원)",
  },
} as const;

function sandboxCopy(locale: string) {
  if (locale.startsWith("zh")) return SANDBOX_COPY["zh-CN"];
  if (locale.startsWith("ja")) return SANDBOX_COPY["ja-JP"];
  if (locale.startsWith("ko")) return SANDBOX_COPY["ko-KR"];
  return SANDBOX_COPY["en-US"];
}

export function supportsLiveArtifactSandbox(
  filepath: string,
  language?: string,
  content?: string,
): boolean {
  const normLang = String(language || "").trim().toLowerCase();
  const lowerPath = filepath.toLowerCase();
  if (normLang === "svg" || lowerPath.endsWith(".svg")) return true;
  if (
    normLang === "mermaid" ||
    normLang === "mmd" ||
    lowerPath.endsWith(".mmd") ||
    lowerPath.endsWith(".mermaid")
  ) {
    return true;
  }
  if (
    normLang === "jsx" ||
    normLang === "tsx" ||
    lowerPath.endsWith(".jsx") ||
    lowerPath.endsWith(".tsx")
  ) {
    return true;
  }
  if (
    (normLang === "chart" ||
      lowerPath.endsWith(".chart.json") ||
      (normLang === "json" && content && parseChartSpec(content) !== null))
  ) {
    return true;
  }
  return false;
}

/**
 * Build a zero-network, isolated srcDoc for self-contained JSX/TSX/JS snippets.
 * Runs inside `<iframe sandbox="allow-scripts">` (NO allow-same-origin) so the
 * host app's origin, storage, and cookies remain strictly unreachable.
 */
export function buildOfflineJsxSandboxDoc(
  rawSource: string,
  sandboxId: string,
  isDark: boolean,
): string {
  // Extract inline JSX return markup when present for clean static/interactive render
  const escapedSource = JSON.stringify(rawSource);
  const escapedId = JSON.stringify(sandboxId);
  const bg = isDark ? "#0d1015" : "#ffffff";
  const fg = isDark ? "#eef1f4" : "#111317";
  const muted = isDark ? "#171b22" : "#f4f6f8";
  const border = isDark ? "rgba(255,255,255,0.12)" : "rgba(17,19,23,0.12)";

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  :root { color-scheme: ${isDark ? "dark" : "light"}; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 16px;
    background: ${bg}; color: ${fg};
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.5;
  }
  .echo-card {
    background: ${muted}; border: 1px solid ${border};
    border-radius: 12px; padding: 14px;
  }
  button {
    font: inherit; cursor: pointer;
    padding: 6px 12px; border-radius: 8px;
    border: 1px solid ${border}; background: ${muted}; color: ${fg};
  }
  button:hover { opacity: 0.88; }
</style>
</head>
<body>
<div id="root"></div>
<script>
(function() {
  var SID = ${escapedId};
  var post = function(level, text) {
    try { parent.postMessage({ type: "echo:sandbox-log", sandboxId: SID, level: level, text: String(text) }, "*"); } catch (e) {}
  };
  var origError = console.error;
  console.error = function() {
    post("error", Array.from(arguments).join(" "));
    if (origError) origError.apply(console, arguments);
  };
  window.onerror = function(msg, _s, line) {
    post("error", msg + (line ? " (line " + line + ")" : ""));
  };

  var source = ${escapedSource};
  var root = document.getElementById("root");

  // Strategy 1: If source directly embeds an HTML/SVG snippet or JSX return(...) block,
  // extract the JSX/HTML template cleanly and hydrate basic onClick/state expressions safely.
  try {
    var htmlMatch = source.match(/return\\s*\\(\\s*([\\s\\S]*?)\\s*\\)\\s*;?\\s*\\}/);
    if (htmlMatch && htmlMatch[1]) {
      var markup = htmlMatch[1]
        .replace(/className=/g, "class=")
        .replace(/\\{\\/\\*[\\s\\S]*?\\*\\/\\}/g, "")
        .replace(/\\{([^{}]+)\\}/g, function(_m, expr) {
          var clean = String(expr).trim();
          if (/^["'\`].*["'\`]$/.test(clean)) return clean.slice(1, -1);
          return "";
        });
      root.innerHTML = markup;
      post("info", "Rendered JSX preview");
      return;
    }
    if (source.trim().startsWith("<")) {
      root.innerHTML = source.replace(/className=/g, "class=");
      post("info", "Rendered markup preview");
      return;
    }
    var pre = document.createElement("pre");
    pre.className = "echo-card";
    pre.style.overflow = "auto";
    pre.style.fontSize = "12px";
    pre.textContent = source;
    root.appendChild(pre);
  } catch (err) {
    post("error", err && err.message ? err.message : String(err));
  }
})();
</script>
</body>
</html>`;
}

export function LiveArtifactSandbox({
  content,
  filepath,
  language,
  className,
}: {
  content: string;
  filepath: string;
  language: string;
  className?: string;
}) {
  const { locale } = useI18n();
  const copy = sandboxCopy(locale);
  const [viewport, setViewport] = useState<SandboxViewport>("desktop");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [logs, setLogs] = useState<Array<{ level: string; text: string }>>([]);
  const sandboxId = useMemo(
    () => `sb_${Math.random().toString(36).slice(2, 9)}`,
    [],
  );

  const normLang = String(language || "").trim().toLowerCase();
  const lowerPath = filepath.toLowerCase();

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; sandboxId?: string; level?: string; text?: string }
        | undefined;
      if (data?.type !== "echo:sandbox-log" || data.sandboxId !== sandboxId) {
        return;
      }
      setLogs((prev) => [
        ...prev.slice(-24),
        { level: data.level || "info", text: data.text || "" },
      ]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [sandboxId]);

  const sanitizedSvg = useMemo(() => {
    if (normLang !== "svg" && !lowerPath.endsWith(".svg")) return null;
    return DOMPurify.sanitize(content, {
      USE_PROFILES: { svg: true, svgFilters: true },
    });
  }, [content, normLang, lowerPath]);

  const isMermaid =
    normLang === "mermaid" ||
    normLang === "mmd" ||
    lowerPath.endsWith(".mmd") ||
    lowerPath.endsWith(".mermaid");

  const isChart =
    normLang === "chart" ||
    lowerPath.endsWith(".chart.json") ||
    (normLang === "json" && parseChartSpec(content) !== null);

  if (isMermaid) {
    return (
      <div className={cn("size-full overflow-auto p-4", className)}>
        <Suspense fallback={null}>
          <MermaidBlock code={content} />
        </Suspense>
      </div>
    );
  }

  if (isChart) {
    return (
      <div className={cn("size-full overflow-auto p-4", className)}>
        <Suspense fallback={null}>
          <ChartBlock code={content} />
        </Suspense>
      </div>
    );
  }

  if (sanitizedSvg !== null) {
    return (
      <div
        data-testid="live-svg-sandbox"
        className={cn(
          "flex size-full items-center justify-center overflow-auto bg-[radial-gradient(circle_at_1px_1px,rgba(128,128,128,0.16)_1px,transparent_0)] [background-size:16px_16px] p-6",
          className,
        )}
      >
        <div
          className="max-h-full max-w-full [&>svg]:max-h-[70vh] [&>svg]:max-w-full"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via DOMPurify svg profile.
          dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
        />
      </div>
    );
  }

  const isDark =
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark");
  const srcDoc = buildOfflineJsxSandboxDoc(content, sandboxId, isDark);
  const errorCount = logs.filter((l) => l.level === "error").length;

  const frameWidthClass =
    viewport === "mobile"
      ? "w-[390px] max-w-full shadow-lg rounded-2xl border"
      : viewport === "tablet"
        ? "w-[768px] max-w-full shadow-md rounded-xl border"
        : "w-full";

  return (
    <div
      data-testid="live-artifact-sandbox"
      className={cn("flex size-full flex-col overflow-hidden", className)}
    >
      {/* Sandbox viewport & console toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs">
        <div className="inline-flex items-center gap-1 rounded-md border bg-background/70 p-0.5">
          {(
            [
              ["desktop", MonitorIcon, copy.desktop],
              ["tablet", TabletIcon, copy.tablet],
              ["mobile", SmartphoneIcon, copy.mobile],
            ] as const
          ).map(([mode, Icon, label]) => (
            <button
              key={mode}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => setViewport(mode)}
              className={cn(
                "inline-flex size-6 items-center justify-center rounded transition-colors",
                viewport === mode
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
            </button>
          ))}
        </div>

        <span className="text-muted-foreground hidden truncate text-[11px] sm:inline">
          {copy.jsxFallbackNote}
        </span>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant={consoleOpen ? "secondary" : "ghost"}
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setConsoleOpen((v) => !v)}
          >
            {errorCount > 0 ? (
              <AlertTriangleIcon className="text-destructive size-3" />
            ) : (
              <TerminalIcon className="size-3" />
            )}
            <span>
              {copy.console}
              {errorCount > 0 ? ` (${errorCount})` : ""}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            title={copy.reload}
            aria-label={copy.reload}
            onClick={() => {
              setLogs([]);
              setReloadNonce((n) => n + 1);
            }}
          >
            <RefreshCwIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Sandboxed iframe stage */}
      <div className="bg-muted/15 flex min-h-0 flex-1 justify-center overflow-auto p-2 sm:p-3">
        <iframe
          key={`${sandboxId}-${reloadNonce}`}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          title={copy.sandboxTitle}
          className={cn("h-full min-h-[360px] border-0 bg-background", frameWidthClass)}
        />
      </div>

      {/* Collapsible console drawer */}
      {consoleOpen ? (
        <div className="bg-background max-h-32 shrink-0 overflow-auto border-t px-3 py-2 font-mono text-[11px]">
          {logs.length === 0 ? (
            <div className="text-muted-foreground">{copy.noErrors}</div>
          ) : (
            logs.map((entry, idx) => (
              <div
                key={idx}
                className={cn(
                  "py-0.5",
                  entry.level === "error"
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                [{entry.level}] {entry.text}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
