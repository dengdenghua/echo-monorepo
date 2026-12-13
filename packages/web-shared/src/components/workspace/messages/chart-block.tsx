import { parse as parseBestEffortJson } from "best-effort-json-parser";
import {
  BarChart3Icon,
  CheckIcon,
  Code2Icon,
  CopyIcon,
  DownloadIcon,
  LineChartIcon,
  TrendingUpIcon,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

export type ChartKind = "bar" | "line" | "area" | "pie" | "donut";

export interface ChartSeries {
  name: string;
  data: number[];
  color?: string;
}

export interface ParsedChartSpec {
  type: ChartKind;
  title?: string;
  subtitle?: string;
  unit?: string;
  labels: string[];
  series: ChartSeries[];
}

const DEFAULT_PALETTE = [
  "#08788A", // Echo Core cyan-teal
  "#3B82F6", // Signal blue
  "#10B981", // Emerald
  "#F59E0B", // Amber
  "#EC4899", // Resonance pink
  "#8B5CF6", // Violet
  "#EF4444", // Coral red
];

const CHART_COPY = {
  "zh-CN": {
    chart: "图表",
    source: "源码",
    viewChart: "图表",
    copyJson: "复制 JSON",
    copied: "已复制",
    exportCsv: "导出 CSV",
    exportPng: "导出 PNG",
    bar: "柱状图",
    line: "折线图",
    area: "面积图",
    streaming: "图表生成中…",
    parseError: "图表 JSON 格式暂无法解析，可切换源码查看。",
    total: "合计",
  },
  "en-US": {
    chart: "Chart",
    source: "Source",
    viewChart: "Chart",
    copyJson: "Copy JSON",
    copied: "Copied",
    exportCsv: "Export CSV",
    exportPng: "Export PNG",
    bar: "Bar",
    line: "Line",
    area: "Area",
    streaming: "Rendering chart…",
    parseError: "Unable to parse chart JSON. Switch to Source to inspect.",
    total: "Total",
  },
  "ja-JP": {
    chart: "チャート",
    source: "ソース",
    viewChart: "チャート",
    copyJson: "JSONをコピー",
    copied: "コピー済み",
    exportCsv: "CSV出力",
    exportPng: "PNG出力",
    bar: "棒グラフ",
    line: "折れ線",
    area: "面グラフ",
    streaming: "チャート生成中…",
    parseError: "チャートJSONを解析できません。ソース表示を確認してください。",
    total: "合計",
  },
  "ko-KR": {
    chart: "차트",
    source: "소스",
    viewChart: "차트",
    copyJson: "JSON 복사",
    copied: "복사됨",
    exportCsv: "CSV 내보내기",
    exportPng: "PNG 내보내기",
    bar: "막대",
    line: "선형",
    area: "영역",
    streaming: "차트 생성 중…",
    parseError: "차트 JSON을 구문 분석할 수 없습니다. 소스 보기로 확인하세요.",
    total: "합계",
  },
} as const;

function copyFor(locale: string) {
  if (locale.startsWith("zh")) return CHART_COPY["zh-CN"];
  if (locale.startsWith("ja")) return CHART_COPY["ja-JP"];
  if (locale.startsWith("ko")) return CHART_COPY["ko-KR"];
  return CHART_COPY["en-US"];
}

function normalizeChartType(raw: unknown): ChartKind {
  const s = String(raw || "bar").trim().toLowerCase();
  if (s === "line") return "line";
  if (s === "area") return "area";
  if (s === "pie") return "pie";
  if (s === "donut" || s === "doughnut" || s === "ring") return "donut";
  return "bar";
}

function toFiniteNumber(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v.replace(/[,%\s]/g, "");
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  if (v && typeof v === "object" && "value" in v) {
    return toFiniteNumber((v as { value?: unknown }).value);
  }
  return 0;
}

/**
 * Normalize multiple popular LLM chart JSON shapes (simple Echo schema,
 * ECharts-like `{ xAxis, series }`, and flat `{ data: [{ name, value }] }`)
 * into one canonical `ParsedChartSpec`.
 */
export function parseChartSpec(rawCode: string): ParsedChartSpec | null {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    try {
      obj = parseBestEffortJson(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;

  const title =
    typeof rec.title === "string"
      ? rec.title
      : rec.title && typeof rec.title === "object" && "text" in rec.title
        ? String((rec.title as { text?: unknown }).text ?? "")
        : undefined;
  const subtitle =
    typeof rec.subtitle === "string"
      ? rec.subtitle
      : rec.title && typeof rec.title === "object" && "subtext" in rec.title
        ? String((rec.title as { subtext?: unknown }).subtext ?? "")
        : undefined;
  const unit = typeof rec.unit === "string" ? rec.unit : undefined;

  // Format 1: `{ labels / categories / xAxis, series: [...] }`
  const rawXAxis =
    rec.labels ??
    rec.categories ??
    (rec.xAxis && typeof rec.xAxis === "object" && "data" in rec.xAxis
      ? (rec.xAxis as { data?: unknown }).data
      : undefined);

  if (Array.isArray(rec.series) && rec.series.length > 0) {
    const firstSeries = rec.series[0] as Record<string, unknown> | undefined;
    const rawType = rec.type ?? rec.chartType ?? firstSeries?.type;
    const type = normalizeChartType(rawType);

    // ECharts pie style: `series: [{ type: 'pie', data: [{ name, value }] }]`
    if (
      (type === "pie" || type === "donut") &&
      firstSeries &&
      Array.isArray(firstSeries.data) &&
      firstSeries.data.length > 0 &&
      typeof firstSeries.data[0] === "object" &&
      firstSeries.data[0] !== null
    ) {
      const items = firstSeries.data as Array<Record<string, unknown>>;
      const labels = items.map((item, idx) =>
        String(item.name ?? item.label ?? `#${idx + 1}`),
      );
      const values = items.map((item) => toFiniteNumber(item.value ?? item.y));
      return {
        type,
        title,
        subtitle,
        unit,
        labels,
        series: [
          {
            name: String(firstSeries.name ?? title ?? "Value"),
            data: values,
          },
        ],
      };
    }

    const series: ChartSeries[] = rec.series
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .map((s, idx) => ({
        name: String(s.name ?? s.label ?? `Series ${idx + 1}`),
        data: Array.isArray(s.data) ? s.data.map(toFiniteNumber) : [],
        color: typeof s.color === "string" ? s.color : undefined,
      }))
      .filter((s) => s.data.length > 0);

    if (series.length === 0) return null;
    const maxLen = Math.max(...series.map((s) => s.data.length));
    const labels = Array.isArray(rawXAxis)
      ? rawXAxis.map((item) => String(item))
      : Array.from({ length: maxLen }, (_, idx) => `${idx + 1}`);
    while (labels.length < maxLen) labels.push(`${labels.length + 1}`);

    return { type, title, subtitle, unit, labels: labels.slice(0, maxLen), series };
  }

  // Format 2: `{ data: [{ label/name/x, value/y, ... }] }`
  if (Array.isArray(rec.data) && rec.data.length > 0) {
    const rows = rec.data.filter(
      (r): r is Record<string, unknown> => Boolean(r && typeof r === "object"),
    );
    if (rows.length === 0) return null;
    const type = normalizeChartType(rec.type ?? rec.chartType);
    const xKey =
      typeof rec.xKey === "string"
        ? rec.xKey
        : ["label", "name", "x", "category", "date", "month", "quarter"].find(
            (k) => k in rows[0]!,
          ) ?? Object.keys(rows[0]!)[0]!;
    const labels = rows.map((r, idx) => String(r[xKey] ?? `#${idx + 1}`));
    const numericKeys = Object.keys(rows[0]!).filter(
      (k) =>
        k !== xKey &&
        rows.some(
          (r) =>
            typeof r[k] === "number" ||
            (typeof r[k] === "string" && Number.isFinite(Number(r[k]))),
        ),
    );
    if (numericKeys.length === 0) return null;
    const series: ChartSeries[] = numericKeys.map((key) => ({
      name: key,
      data: rows.map((r) => toFiniteNumber(r[key])),
    }));
    return { type, title, subtitle, unit, labels, series };
  }

  return null;
}

function serializeChartCsv(spec: ParsedChartSpec): string {
  const header = ["Label", ...spec.series.map((s) => s.name)];
  const rows = spec.labels.map((label, idx) => [
    label,
    ...spec.series.map((s) => String(s.data[idx] ?? "")),
  ]);
  return [header, ...rows]
    .map((r) => r.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
    .join("\r\n");
}

function formatAxisNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

export function ChartBlock({
  code,
  isStreaming = false,
  className,
}: {
  code: string;
  isStreaming?: boolean;
  className?: string;
}) {
  const { locale } = useI18n();
  const copy = copyFor(locale);
  const spec = useMemo(() => parseChartSpec(code), [code]);
  const [viewMode, setViewMode] = useState<"chart" | "source">("chart");
  const [typeOverride, setTypeOverride] = useState<ChartKind | null>(null);
  const [hiddenSeries, setHiddenSeries] = useState<Set<string>>(() => new Set());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeType = typeOverride ?? spec?.type ?? "bar";
  const isCartesian = activeType === "bar" || activeType === "line" || activeType === "area";

  const visibleSeries = useMemo(() => {
    if (!spec) return [];
    const filtered = spec.series.filter((s) => !hiddenSeries.has(s.name));
    return filtered.length > 0 ? filtered : spec.series;
  }, [spec, hiddenSeries]);

  const toggleSeries = (name: string) => {
    setHiddenSeries((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleCopyJson = async () => {
    await copyTextToClipboard(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleExportCsv = () => {
    if (!spec) return;
    const blob = new Blob([serializeChartCsv(spec)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(spec.title || "chart").replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportPng = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const xml = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = 640 * scale;
      canvas.height = 300 * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const isDark = document.documentElement.classList.contains("dark");
        ctx.fillStyle = isDark ? "#101216" : "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, 640, 300);
        const pngUrl = canvas.toDataURL("image/png");
        const link = document.createElement("a");
        link.href = pngUrl;
        link.download = `${(spec?.title || "chart").replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <div
      data-testid="chart-block"
      className={cn(
        "bg-muted/25 text-foreground my-3 w-full min-w-0 overflow-hidden rounded-xl border border-border",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <BarChart3Icon className="text-primary size-3.5 shrink-0" />
          <span className="truncate text-xs font-medium">
            {spec?.title || copy.chart}
          </span>
          {spec?.unit ? (
            <span className="text-muted-foreground text-[11px]">
              ({spec.unit})
            </span>
          ) : null}
          {isStreaming ? (
            <span className="text-muted-foreground animate-pulse text-[11px]">
              · {copy.streaming}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {spec && isCartesian && viewMode === "chart" ? (
            <div className="bg-background/70 mr-1 inline-flex items-center rounded-md border p-0.5">
              {(
                [
                  ["bar", BarChart3Icon, copy.bar],
                  ["line", LineChartIcon, copy.line],
                  ["area", TrendingUpIcon, copy.area],
                ] as const
              ).map(([kind, Icon, label]) => (
                <button
                  key={kind}
                  type="button"
                  title={label}
                  aria-label={label}
                  onClick={() => setTypeOverride(kind)}
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded text-xs transition-colors",
                    activeType === kind
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              ))}
            </div>
          ) : null}
          {spec && !isStreaming ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleExportCsv}
              >
                <DownloadIcon className="mr-1 size-3" />
                CSV
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={handleExportPng}
              >
                PNG
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            title={copied ? copy.copied : copy.copyJson}
            aria-label={copied ? copy.copied : copy.copyJson}
            onClick={() => void handleCopyJson()}
          >
            {copied ? (
              <CheckIcon className="size-3.5 text-emerald-500" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
          </Button>
          <Button
            type="button"
            variant={viewMode === "source" ? "secondary" : "ghost"}
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() =>
              setViewMode((prev) => (prev === "chart" ? "source" : "chart"))
            }
          >
            <Code2Icon className="size-3" />
            <span>{viewMode === "chart" ? copy.source : copy.viewChart}</span>
          </Button>
        </div>
      </div>

      {viewMode === "source" || !spec ? (
        <div className="p-3">
          {!spec && !isStreaming ? (
            <p className="text-muted-foreground mb-2 text-xs">
              {copy.parseError}
            </p>
          ) : null}
          <pre className="bg-background/60 max-h-72 overflow-auto rounded-lg p-3 font-mono text-xs leading-5">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div className="relative p-3 sm:p-4">
          {spec.subtitle ? (
            <p className="text-muted-foreground mb-2 text-xs">
              {spec.subtitle}
            </p>
          ) : null}

          {activeType === "pie" || activeType === "donut" ? (
            <PieSvgChart
              svgRef={svgRef}
              spec={spec}
              donut={activeType === "donut"}
              hoverIdx={hoverIdx}
              onHover={setHoverIdx}
              totalLabel={copy.total}
            />
          ) : (
            <CartesianSvgChart
              svgRef={svgRef}
              spec={spec}
              series={visibleSeries}
              kind={activeType}
              hoverIdx={hoverIdx}
              onHover={setHoverIdx}
            />
          )}

          {/* Interactive hover readout bar */}
          {hoverIdx != null && spec.labels[hoverIdx] != null ? (
            <div
              data-testid="chart-tooltip"
              className="bg-background/95 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-1.5 text-xs shadow-xs"
            >
              <span className="font-medium">{spec.labels[hoverIdx]}</span>
              {(activeType === "pie" || activeType === "donut"
                ? spec.series.slice(0, 1)
                : visibleSeries
              ).map((s, idx) => {
                const color =
                  s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]!;
                const val = s.data[hoverIdx] ?? 0;
                return (
                  <span key={s.name} className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block size-2 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className="text-muted-foreground">{s.name}:</span>
                    <span className="font-mono font-medium">
                      {val.toLocaleString()}
                      {spec.unit ? ` ${spec.unit}` : ""}
                    </span>
                  </span>
                );
              })}
            </div>
          ) : null}

          {/* Clickable legend */}
          {spec.series.length > 1 && isCartesian ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {spec.series.map((s, idx) => {
                const color =
                  s.color ?? DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]!;
                const isHidden = hiddenSeries.has(s.name);
                return (
                  <button
                    key={s.name}
                    type="button"
                    onClick={() => toggleSeries(s.name)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity",
                      isHidden
                        ? "border-border/50 opacity-45"
                        : "border-border bg-background/70",
                    )}
                  >
                    <span
                      className="inline-block size-2 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span>{s.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function CartesianSvgChart({
  svgRef,
  spec,
  series,
  kind,
  hoverIdx,
  onHover,
}: {
  svgRef: React.RefObject<SVGSVGElement | null>;
  spec: ParsedChartSpec;
  series: ChartSeries[];
  kind: "bar" | "line" | "area";
  hoverIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const width = 640;
  const height = 270;
  const padL = 52;
  const padR = 20;
  const padT = 18;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allValues = series.flatMap((s) => s.data);
  const rawMax = Math.max(0, ...allValues);
  const rawMin = Math.min(0, ...allValues);
  const span = rawMax - rawMin || 1;
  const yMax = rawMax + span * 0.08;
  const yMin = rawMin < 0 ? rawMin - span * 0.08 : 0;
  const ySpan = yMax - yMin || 1;

  const yPos = (val: number) => padT + ((yMax - val) / ySpan) * plotH;
  const zeroY = yPos(0);
  const count = Math.max(1, spec.labels.length);
  const slotW = plotW / count;
  const ticks = 4;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full select-none"
      role="img"
      aria-label={spec.title || "Chart"}
      onMouseLeave={() => onHover(null)}
    >
      {/* Horizontal gridlines + Y labels */}
      {Array.from({ length: ticks + 1 }, (_, i) => {
        const val = yMin + (ySpan * i) / ticks;
        const y = yPos(val);
        return (
          <g key={i}>
            <line
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke="currentColor"
              strokeOpacity={0.1}
              strokeDasharray={i === 0 ? undefined : "3 3"}
            />
            <text
              x={padL - 8}
              y={y + 4}
              textAnchor="end"
              fill="currentColor"
              fillOpacity={0.55}
              fontSize={10.5}
              fontFamily="var(--font-mono, monospace)"
            >
              {formatAxisNumber(val)}
            </text>
          </g>
        );
      })}

      {/* Hover column highlight */}
      {hoverIdx != null ? (
        <rect
          x={padL + hoverIdx * slotW}
          y={padT}
          width={slotW}
          height={plotH}
          fill="currentColor"
          fillOpacity={0.04}
          rx={4}
        />
      ) : null}

      {/* Bars or Lines/Areas */}
      {kind === "bar"
        ? series.map((s, sIdx) => {
            const color =
              s.color ?? DEFAULT_PALETTE[sIdx % DEFAULT_PALETTE.length]!;
            const groupW = Math.min(slotW * 0.74, 68);
            const barW = Math.max(4, groupW / series.length - 3);
            return s.data.map((val, i) => {
              const cx = padL + i * slotW + slotW / 2;
              const startX = cx - groupW / 2 + sIdx * (groupW / series.length);
              const y = Math.min(yPos(val), zeroY);
              const h = Math.max(1.5, Math.abs(zeroY - yPos(val)));
              return (
                <rect
                  key={`${s.name}-${i}`}
                  x={startX + 1.5}
                  y={y}
                  width={barW}
                  height={h}
                  rx={3}
                  fill={color}
                  fillOpacity={hoverIdx === null || hoverIdx === i ? 0.9 : 0.45}
                  className="transition-opacity duration-150"
                />
              );
            });
          })
        : series.map((s, sIdx) => {
            const color =
              s.color ?? DEFAULT_PALETTE[sIdx % DEFAULT_PALETTE.length]!;
            const pts = s.data.map((val, i) => ({
              x: padL + i * slotW + slotW / 2,
              y: yPos(val),
            }));
            const linePath = pts
              .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
              .join(" ");
            const areaPath =
              kind === "area" && pts.length > 0
                ? `${linePath} L ${pts[pts.length - 1]!.x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts[0]!.x.toFixed(1)} ${zeroY.toFixed(1)} Z`
                : null;
            return (
              <g key={s.name}>
                {areaPath ? (
                  <path d={areaPath} fill={color} fillOpacity={0.16} />
                ) : null}
                <path
                  d={linePath}
                  fill="none"
                  stroke={color}
                  strokeWidth={2.2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {pts.map((p, i) => (
                  <circle
                    key={i}
                    cx={p.x}
                    cy={p.y}
                    r={hoverIdx === i ? 4.8 : 3}
                    fill={color}
                    stroke="var(--background, #fff)"
                    strokeWidth={1.5}
                  />
                ))}
              </g>
            );
          })}

      {/* X axis labels + invisible hit targets */}
      {spec.labels.map((label, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const step = count > 10 ? Math.ceil(count / 8) : 1;
        return (
          <g key={i}>
            {i % step === 0 ? (
              <text
                x={cx}
                y={height - 14}
                textAnchor="middle"
                fill="currentColor"
                fillOpacity={hoverIdx === i ? 0.95 : 0.6}
                fontSize={10.5}
              >
                {label.length > 10 ? `${label.slice(0, 9)}…` : label}
              </text>
            ) : null}
            <rect
              x={padL + i * slotW}
              y={padT}
              width={slotW}
              height={plotH + padB}
              fill="transparent"
              onMouseEnter={() => onHover(i)}
              onClick={() => onHover(i)}
              className="cursor-pointer"
            />
          </g>
        );
      })}
    </svg>
  );
}

function PieSvgChart({
  svgRef,
  spec,
  donut,
  hoverIdx,
  onHover,
  totalLabel,
}: {
  svgRef: React.RefObject<SVGSVGElement | null>;
  spec: ParsedChartSpec;
  donut: boolean;
  hoverIdx: number | null;
  onHover: (idx: number | null) => void;
  totalLabel: string;
}) {
  const values = spec.series[0]?.data ?? [];
  const total = values.reduce((acc, v) => acc + Math.max(0, v), 0) || 1;
  const cx = 165;
  const cy = 135;
  const r = 98;
  const innerR = donut ? 54 : 0;

  let angle = -Math.PI / 2;
  const slices = values.map((val, idx) => {
    const share = Math.max(0, val) / total;
    const sweep = share * Math.PI * 2;
    const start = angle;
    const end = angle + sweep;
    angle = end;
    const largeArc = sweep > Math.PI ? 1 : 0;
    const x1 = cx + r * Math.cos(start);
    const y1 = cy + r * Math.sin(start);
    const x2 = cx + r * Math.cos(end);
    const y2 = cy + r * Math.sin(end);
    const path =
      innerR > 0
        ? [
            `M ${x1} ${y1}`,
            `A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`,
            `L ${cx + innerR * Math.cos(end)} ${cy + innerR * Math.sin(end)}`,
            `A ${innerR} ${innerR} 0 ${largeArc} 0 ${cx + innerR * Math.cos(start)} ${cy + innerR * Math.sin(start)}`,
            "Z",
          ].join(" ")
        : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
    return {
      path,
      color: DEFAULT_PALETTE[idx % DEFAULT_PALETTE.length]!,
      label: spec.labels[idx] ?? `#${idx + 1}`,
      value: val,
      pct: Math.round(share * 1000) / 10,
    };
  });

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 640 270"
      className="h-auto w-full select-none"
      role="img"
      aria-label={spec.title || "Pie chart"}
      onMouseLeave={() => onHover(null)}
    >
      {slices.map((s, idx) => (
        <path
          key={idx}
          d={s.path}
          fill={s.color}
          fillOpacity={hoverIdx === null || hoverIdx === idx ? 0.92 : 0.4}
          stroke="var(--background, #fff)"
          strokeWidth={2}
          className="cursor-pointer transition-opacity duration-150"
          onMouseEnter={() => onHover(idx)}
          onClick={() => onHover(idx)}
        />
      ))}
      {donut ? (
        <g textAnchor="middle">
          <text
            x={cx}
            y={cy - 4}
            fill="currentColor"
            fillOpacity={0.55}
            fontSize={11}
          >
            {totalLabel}
          </text>
          <text
            x={cx}
            y={cy + 16}
            fill="currentColor"
            fontSize={15}
            fontWeight={600}
            fontFamily="var(--font-mono, monospace)"
          >
            {formatAxisNumber(total)}
          </text>
        </g>
      ) : null}
      {/* Side legend inside SVG for clean PNG export */}
      {slices.slice(0, 8).map((s, idx) => {
        const y = 36 + idx * 28;
        return (
          <g
            key={idx}
            className="cursor-pointer"
            onMouseEnter={() => onHover(idx)}
          >
            <rect
              x={315}
              y={y - 9}
              width={10}
              height={10}
              rx={3}
              fill={s.color}
            />
            <text x={333} y={y} fill="currentColor" fontSize={12}>
              {s.label.length > 16 ? `${s.label.slice(0, 15)}…` : s.label}
            </text>
            <text
              x={615}
              y={y}
              textAnchor="end"
              fill="currentColor"
              fillOpacity={0.65}
              fontSize={11.5}
              fontFamily="var(--font-mono, monospace)"
            >
              {s.value.toLocaleString()} ({s.pct}%)
            </text>
          </g>
        );
      })}
    </svg>
  );
}
