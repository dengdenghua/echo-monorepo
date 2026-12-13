import DOMPurify from "dompurify";
import { Button } from "@/components/ui/button";
import { swallow } from "@/core/utils/log";
import { copyTextToClipboard } from "@/core/clipboard";
import { hasOwnKey } from "@/core/utils/guards";
import { cn } from "@/lib/utils";
import { useI18n } from "@/core/i18n/hooks";
import { horizontalScrollKey } from "@/components/ui/horizontal-scroll-region";
import {
  ArrowLeftRight,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Code2Icon,
  CopyIcon,
  EyeIcon,
  HashIcon,
  WrapText,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { useLocalStorage } from "@/hooks/use-local-storage";
import {
  type ComponentProps,
  createContext,
  type HTMLAttributes,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ShikiTransformer } from "shiki";
import {
  STREAM_TOKEN_CLASSES,
  tokenizeStreamingCode,
} from "./code-streaming-highlight";

type CodeBlockProps = HTMLAttributes<HTMLDivElement> & {
  code: string;
  language: string;
  showLineNumbers?: boolean;
  isStreaming?: boolean;
};

type CodeBlockContextType = {
  code: string;
  isStreaming: boolean;
};

const CodeBlockContext = createContext<CodeBlockContextType>({
  code: "",
  isStreaming: false,
});

const lineNumberTransformer: ShikiTransformer = {
  name: "line-numbers",
  line(node, line) {
    node.children.unshift({
      type: "element",
      tagName: "span",
      properties: {
        className: [
          "inline-block",
          "min-w-10",
          "mr-4",
          "text-right",
          "select-none",
          "text-muted-foreground",
        ],
      },
      children: [{ type: "text", value: String(line) }],
    });
  },
};

const _HIGHLIGHT_HTML_CACHE_MAX = 200;
const _HIGHLIGHT_HTML_CACHE = new Map<string, string>();

function highlightCacheKey(
  theme: string,
  showLineNumbers: boolean,
  language: string,
  code: string,
): string {
  return `${theme}\0${showLineNumbers ? "1" : "0"}\0${language}\0${code}`;
}

function getCachedSanitizedHighlight(key: string): string | undefined {
  const hit = _HIGHLIGHT_HTML_CACHE.get(key);
  if (hit === undefined) return undefined;
  // Refresh LRU order on read.
  _HIGHLIGHT_HTML_CACHE.delete(key);
  _HIGHLIGHT_HTML_CACHE.set(key, hit);
  return hit;
}

function setCachedSanitizedHighlight(key: string, html: string): void {
  if (_HIGHLIGHT_HTML_CACHE.has(key)) {
    _HIGHLIGHT_HTML_CACHE.delete(key);
  } else if (_HIGHLIGHT_HTML_CACHE.size >= _HIGHLIGHT_HTML_CACHE_MAX) {
    const oldest = _HIGHLIGHT_HTML_CACHE.keys().next().value;
    if (oldest !== undefined) _HIGHLIGHT_HTML_CACHE.delete(oldest);
  }
  _HIGHLIGHT_HTML_CACHE.set(key, html);
}

export async function highlightCode(
  code: string,
  language: string,
  showLineNumbers = false,
  theme: "one-light" | "one-dark-pro" = "one-dark-pro",
) {
  const { bundledLanguages, codeToHtml } = await import("shiki");
  const transformers: ShikiTransformer[] = showLineNumbers
    ? [lineNumberTransformer]
    : [];

  return await codeToHtml(code, {
    lang: language === "ansi" || hasOwnKey(bundledLanguages, language) ? language : "text",
    theme,
    transformers,
  });
}

/**
 * Classes applied to the <pre> element in BOTH modes (plain stream and
 * Shiki-highlighted). Kept identical so that when we swap from the
 * streaming plain <pre> to Shiki's highlighted <pre> there is zero
 * geometry change — no height jump, no padding shift, no margin
 * re-collapse. The visual difference is only colors.
 */
const PRE_CLASS_OVERRIDES =
  "[&>pre]:m-0 [&>pre]:p-4 [&>pre]:text-sm [&>pre]:leading-6 " +
  "[&>pre]:bg-transparent! [&_code]:font-mono [&_code]:text-sm";

const WRAP_PRE_CLASS =
  "[&>pre]:whitespace-pre-wrap [&>pre]:[overflow-wrap:anywhere]";
const SCROLL_PRE_CLASS = "[&>pre]:whitespace-pre";

const CODE_BLOCK_COPY = {
  "zh-CN": {
    lines: (n: number) => `${n} 行`,
    viewSource: "查看源码",
    sandboxPreview: "沙箱预览",
    source: "源码",
    preview: "预览",
    expandCode: "展开代码",
    foldCode: "折叠代码",
    expandWithLines: (n: number) => `展开 (${n} 行)`,
    fold: "折叠",
    hideLineNumbers: "隐藏行号",
    showLineNumbers: "显示行号",
    safePreviewTitle: "代码安全预览",
    expandAll: (n: number) => `展开全部 (${n} 行)`,
  },
  "en-US": {
    lines: (n: number) => `${n} lines`,
    viewSource: "View source",
    sandboxPreview: "Sandbox preview",
    source: "Source",
    preview: "Preview",
    expandCode: "Expand code",
    foldCode: "Collapse code",
    expandWithLines: (n: number) => `Expand (${n} lines)`,
    fold: "Collapse",
    hideLineNumbers: "Hide line numbers",
    showLineNumbers: "Show line numbers",
    safePreviewTitle: "Safe code preview",
    expandAll: (n: number) => `Expand all (${n} lines)`,
  },
  "ja-JP": {
    lines: (n: number) => `${n} 行`,
    viewSource: "ソースを表示",
    sandboxPreview: "サンドボックスプレビュー",
    source: "ソース",
    preview: "プレビュー",
    expandCode: "コードを展開",
    foldCode: "コードを折りたたむ",
    expandWithLines: (n: number) => `展開 (${n} 行)`,
    fold: "折りたたむ",
    hideLineNumbers: "行番号を隠す",
    showLineNumbers: "行番号を表示",
    safePreviewTitle: "安全なコードプレビュー",
    expandAll: (n: number) => `すべて展開 (${n} 行)`,
  },
  "ko-KR": {
    lines: (n: number) => `${n}줄`,
    viewSource: "소스 보기",
    sandboxPreview: "샌드박스 미리보기",
    source: "소스",
    preview: "미리보기",
    expandCode: "코드 펼치기",
    foldCode: "코드 접기",
    expandWithLines: (n: number) => `펼치기 (${n}줄)`,
    fold: "접기",
    hideLineNumbers: "줄 번호 숨기기",
    showLineNumbers: "줄 번호 표시",
    safePreviewTitle: "안전 코드 미리보기",
    expandAll: (n: number) => `모두 펼치기 (${n}줄)`,
  },
} as const;

function codeBlockCopy(locale: string) {
  if (locale.startsWith("zh")) return CODE_BLOCK_COPY["zh-CN"];
  if (locale.startsWith("ja")) return CODE_BLOCK_COPY["ja-JP"];
  if (locale.startsWith("ko")) return CODE_BLOCK_COPY["ko-KR"];
  return CODE_BLOCK_COPY["en-US"];
}

function LightweightCodeBlock({
  code,
  language,
  wrap,
}: {
  code: string;
  language: string;
  wrap: boolean;
}) {
  // Exactly the same <pre> shape the Shiki output uses, enhanced with
  // synchronous lexical colors matched to Shiki's palette so streaming code
  // highlights in real time with zero geometry shift on settle.
  const tokens = useMemo(
    () => tokenizeStreamingCode(code, language),
    [code, language],
  );
  return (
    <pre
      className={cn(
        "m-0 p-4 text-sm leading-6 bg-transparent font-mono",
        wrap
          ? "whitespace-pre-wrap [overflow-wrap:anywhere]"
          : "whitespace-pre",
      )}
    >
      <code data-testid="streaming-highlighted-code">
        {tokens.map((tok, idx) =>
          tok.kind === "plain" ? (
            tok.text
          ) : (
            <span key={idx} className={STREAM_TOKEN_CLASSES[tok.kind]}>
              {tok.text}
            </span>
          ),
        )}
      </code>
      <span className="inline-block w-0.5 h-4 bg-primary/60 ml-0.5 align-middle animate-pulse" />
    </pre>
  );
}

/**
 * Placeholder for a SETTLED (historical) code block whose first shiki
 * highlight has not arrived yet. Readers reloading a conversation should
 * never watch raw code "morph" into highlighted code — a neutral skeleton
 * holds the geometry (same p-4 padding, one row per source line at
 * leading-6 rhythm) until the real render is ready. Static bars only, no
 * shimmer/pulse: this is a wait state, not live activity.
 */
function SettledCodeSkeleton({ code }: { code: string }) {
  const lines = Math.max(code.split("\n").length, 1);
  return (
    <div className="flex flex-col p-4" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="flex h-6 items-center">
          <div
            className={cn(
              "h-3 rounded-sm bg-muted-foreground/10",
              i % 3 === 2 ? "w-2/3" : "w-full",
            )}
          />
        </div>
      ))}
    </div>
  );
}

const FOLD_THRESHOLD_LINES = 26;

function previewSrcDocForLanguage(language: string, code: string): string | null {
  const norm = String(language || "").trim().toLowerCase();
  if (norm === "html" || norm === "htm") {
    return code;
  }
  if (norm === "svg") {
    return `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#fff;">${code}</body></html>`;
  }
  return null;
}

export const CodeBlock = ({
  code,
  language,
  showLineNumbers = false,
  isStreaming = false,
  className,
  children,
  ...props
}: CodeBlockProps) => {
  const { resolvedTheme } = useTheme();
  const { t, locale } = useI18n();
  const copy = codeBlockCopy(locale);
  const isDark = resolvedTheme === "dark";
  const shikiTheme = isDark ? "one-dark-pro" : "one-light";
  const [lineNumbers, setLineNumbers] = useState(showLineNumbers);
  const [folded, setFolded] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  useEffect(() => {
    setLineNumbers(showLineNumbers);
  }, [showLineNumbers]);

  const lineCount = Math.max(1, code.split("\n").length);
  const canFold = lineCount >= FOLD_THRESHOLD_LINES;
  const previewDoc = !isStreaming ? previewSrcDocForLanguage(String(language), code) : null;

  const cacheKey = highlightCacheKey(
    shikiTheme,
    lineNumbers,
    language,
    code,
  );
  const [html, setHtml] = useState<string>(() =>
    !isStreaming ? (getCachedSanitizedHighlight(cacheKey) ?? "") : "",
  );
  const [wrap, setWrap] = useLocalStorage("echo:code-block-wrap", true);
  const mountedRef = useRef(false);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightRequestRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    const requestRef = highlightRequestRef;
    const timerRef = highlightTimerRef;
    return () => {
      mountedRef.current = false;
      requestRef.current++;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }

    if (isStreaming) {
      return;
    }
    const cached = getCachedSanitizedHighlight(cacheKey);
    if (cached !== undefined) {
      setHtml(cached);
      return;
    }

    const requestId = ++highlightRequestRef.current;
    const applyHighlight = (result: string) => {
      const clean = DOMPurify.sanitize(result);
      setCachedSanitizedHighlight(cacheKey, clean);
      if (mountedRef.current && highlightRequestRef.current === requestId) {
        setHtml(clean);
      }
    };

    // A rejected highlight (grammar/engine failure) must not surface as an
    // unhandled rejection — the block simply keeps its plain-text render.
    const highlightSafely = (promise: Promise<string>) => {
      promise.then(applyHighlight).catch((error: unknown) => {
        swallow(error, "shiki-highlight");
      });
    };

    // Settled code: highlight immediately and keep LightweightCodeBlock
    // visible until the first highlight lands (or cached hits above).
    highlightSafely(
      highlightCode(code, language, lineNumbers, shikiTheme),
    );

    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [cacheKey, code, language, lineNumbers, isStreaming, shikiTheme]);

  const showHighlighted = !isStreaming && !!html;
  const streamingHeader = isStreaming;

  return (
    <CodeBlockContext.Provider value={{ code, isStreaming }}>
      <div
        data-testid="code-block"
        data-language={language}
        className={cn(
          "group bg-muted/30 text-foreground relative min-w-0 w-full overflow-hidden rounded-lg border",
          className,
        )}
        {...props}
      >
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-micro text-muted-foreground font-mono uppercase">
              {language}
            </span>
            <span className="text-micro text-muted-foreground/80 font-mono">
              {copy.lines(lineCount)}
            </span>
            {streamingHeader && (
              <>
                <span className="text-micro text-muted-foreground">·</span>
                <span className="text-micro text-muted-foreground animate-pulse">
                  {t.streaming.generating}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1">
            {!isStreaming && previewDoc && (
              <Button
                type="button"
                variant={previewOpen ? "secondary" : "ghost"}
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                aria-label={previewOpen ? copy.viewSource : copy.sandboxPreview}
                onClick={() => setPreviewOpen((v) => !v)}
              >
                {previewOpen ? <Code2Icon size={12} /> : <EyeIcon size={12} />}
                <span>{previewOpen ? copy.source : copy.preview}</span>
              </Button>
            )}
            {!isStreaming && canFold && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                aria-label={folded ? copy.expandCode : copy.foldCode}
                onClick={() => setFolded((v) => !v)}
              >
                {folded ? <ChevronDownIcon size={12} /> : <ChevronUpIcon size={12} />}
                <span>{folded ? copy.expandWithLines(lineCount) : copy.fold}</span>
              </Button>
            )}
            {!isStreaming && (
              <Button
                type="button"
                variant={lineNumbers ? "secondary" : "ghost"}
                size="icon"
                className="shrink-0 size-8"
                title={lineNumbers ? copy.hideLineNumbers : copy.showLineNumbers}
                aria-label={lineNumbers ? copy.hideLineNumbers : copy.showLineNumbers}
                onClick={() => setLineNumbers((v) => !v)}
              >
                <HashIcon size={12} />
              </Button>
            )}
            {!isStreaming && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 size-8"
                title={
                  wrap ? t.streaming.codeBlockScroll : t.streaming.codeBlockWrap
                }
                aria-label={
                  wrap ? t.streaming.codeBlockScroll : t.streaming.codeBlockWrap
                }
                onClick={() => setWrap((value) => !value)}
              >
                {wrap ? <ArrowLeftRight size={12} /> : <WrapText size={12} />}
              </Button>
            )}
            {children}
          </div>
        </div>

        <div
          className={cn(
            "relative min-w-0 w-full",
            !isStreaming && folded && "max-h-64 overflow-hidden",
          )}
        >
          {previewOpen && previewDoc ? (
            <iframe
              sandbox=""
              srcDoc={previewDoc}
              title={copy.safePreviewTitle}
              className="h-64 w-full border-0 bg-white"
            />
          ) : showHighlighted ? (
            <div
              className={cn(
                "w-full min-w-0 overflow-auto overscroll-x-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                PRE_CLASS_OVERRIDES,
                wrap ? WRAP_PRE_CLASS : SCROLL_PRE_CLASS,
              )}
              role="region"
              tabIndex={0}
              aria-label={`${language} · ${wrap ? t.streaming.codeBlockWrap : t.streaming.codeBlockScroll}`}
              data-testid="code-block-scroll"
              onKeyDown={horizontalScrollKey}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized via DOMPurify before state/cache insertion.
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : isStreaming ? (
            <div
              className="w-full min-w-0 overflow-auto overscroll-x-contain"
              data-testid="code-block-scroll"
            >
              <LightweightCodeBlock code={code} language={language} wrap={wrap} />
            </div>
          ) : (
            // Settled historical block still waiting for its first
            // highlight: show a geometry-stable placeholder instead of
            // flashing raw text that later "reorganizes" into colors.
            <SettledCodeSkeleton code={code} />
          )}
          {!isStreaming && folded && (
            <div className="absolute inset-x-0 bottom-0 flex justify-center bg-gradient-to-t from-background/95 to-transparent pt-6 pb-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setFolded(false)}
              >
                {copy.expandAll(lineCount)}
              </Button>
            </div>
          )}
        </div>
      </div>
    </CodeBlockContext.Provider>
  );
};

export type CodeBlockCopyButtonProps = ComponentProps<typeof Button> & {
  onCopy?: () => void;
  onError?: (error: Error) => void;
  timeout?: number;
  showWhileStreaming?: boolean;
};

export const CodeBlockCopyButton = ({
  onCopy,
  onError,
  timeout = 2000,
  showWhileStreaming = false,
  children,
  className,
  ...props
}: CodeBlockCopyButtonProps) => {
  const { t } = useI18n();
  const [isCopied, setIsCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const { code, isStreaming } = useContext(CodeBlockContext);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    setIsCopied(false);
    setCopyFailed(false);
    if (timerRef.current) clearTimeout(timerRef.current);
  }, [code]);

  const copyToClipboard = async () => {
    try {
      setCopyFailed(false);
      await copyTextToClipboard(code);
      setIsCopied(true);
      onCopy?.();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setIsCopied(false), timeout);
    } catch (error) {
      setIsCopied(false);
      setCopyFailed(true);
      swallow(error);
      onError?.(error as Error);
    }
  };

  const Icon = isCopied ? CheckIcon : CopyIcon;
  const label = copyFailed
    ? t.clipboard.failedToCopyToClipboard
    : isCopied
      ? t.clipboard.copiedToClipboard
      : t.clipboard.copyToClipboard;

  if (isStreaming && !showWhileStreaming) {
    return null;
  }

  return (
    <>
      <Button
        type="button"
        aria-label={label}
        title={label}
        className={cn("shrink-0 size-8", className)}
        onClick={copyToClipboard}
        size="icon"
        variant="ghost"
        {...props}
      >
        {children ?? <Icon size={12} />}
      </Button>
      <span className="sr-only" role="status" aria-live="polite">
        {isCopied || copyFailed ? label : ""}
      </span>
    </>
  );
};
