import { useRef, useState } from "react";

import { fileReferencePreviewCopy } from "@/core/i18n/locales/linked-file-reference";
import { safeIframeSrc } from "@/core/utils/safe-url";

type Point = { x: number; y: number };
export function imageRegion(start: Point, end: Point) {
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const x = Math.min(clamp(start.x), clamp(end.x));
  const y = Math.min(clamp(start.y), clamp(end.y));
  return {
    x,
    y,
    width: Math.abs(clamp(end.x) - clamp(start.x)),
    height: Math.abs(clamp(end.y) - clamp(start.y)),
  };
}

export function MediaReference({
  url,
  type,
  path,
  zh,
  locale,
  onQuote,
}: {
  url: string;
  type: string;
  path: string;
  zh?: boolean;
  locale?: string;
  onQuote?: (reference: string) => void;
}) {
  const copy = fileReferencePreviewCopy(locale ?? zh).media;
  const start = useRef<Point | undefined>(undefined);
  const [region, setRegion] = useState<ReturnType<typeof imageRegion>>();
  const [page, setPage] = useState("1");
  const [displayPage, setDisplayPage] = useState(1);
  const validPage = /^[1-9]\d{0,5}$/.test(page);
  const isImage = type.startsWith("image/");
  const safePdfUrl = safeIframeSrc(url);
  const point = (event: React.PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    };
  };
  return (
    <div className="space-y-2">
      {isImage ? (
        <>
          {onQuote && (
            <p className="text-xs text-muted-foreground">{copy.dragHint}</p>
          )}
          <div className="flex justify-center">
            <div
              className={`relative inline-flex max-w-full ${onQuote ? "touch-none cursor-crosshair" : ""}`}
              onPointerDown={
                onQuote
                  ? (event) => {
                      if (event.button !== 0) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      start.current = point(event);
                      setRegion(undefined);
                    }
                  : undefined
              }
              onPointerMove={(event) => {
                if (start.current)
                  setRegion(imageRegion(start.current, point(event)));
              }}
              onPointerUp={(event) => {
                if (!start.current) return;
                const next = imageRegion(start.current, point(event));
                start.current = undefined;
                setRegion(
                  next.width >= 0.005 && next.height >= 0.005
                    ? next
                    : undefined,
                );
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerCancel={() => {
                start.current = undefined;
                setRegion(undefined);
              }}
            >
              <img
                src={url}
                alt={path}
                draggable={false}
                className="block max-h-[55vh] max-w-full select-none object-contain"
              />
              {region && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute border-2 border-primary bg-primary/15"
                  style={{
                    left: `${region.x * 100}%`,
                    top: `${region.y * 100}%`,
                    width: `${region.width * 100}%`,
                    height: `${region.height * 100}%`,
                  }}
                />
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          {safePdfUrl && (
            <iframe
              title={path}
              src={`${safePdfUrl}#page=${displayPage}`}
              sandbox="allow-scripts allow-same-origin allow-downloads"
              className="h-[55vh] w-full"
            />
          )}
          {onQuote && (
            <div className="flex items-center gap-2 text-sm">
              <label>
                {copy.pageToReference}
                <input
                  aria-label={copy.pageToReference}
                  inputMode="numeric"
                  value={page}
                  onChange={(e) => setPage(e.target.value)}
                  className="ml-2 w-20 rounded border bg-transparent p-1"
                />
              </label>
              <button
                disabled={!validPage}
                onClick={() => setDisplayPage(Number(page))}
              >
                {copy.goToPage}
              </button>
            </div>
          )}
          {onQuote && (
            <p className="text-xs text-muted-foreground">{copy.pdfSyncNote}</p>
          )}
        </>
      )}
      {onQuote && (
        <div className="flex items-center gap-3 text-sm">
          <button
            className="rounded border px-3 py-2"
            disabled={!isImage && !validPage}
            onClick={() =>
              onQuote(
                isImage
                  ? `图片：${path}\n${region ? `框选区域（原图左上角为原点，百分比）：x=${(region.x * 100).toFixed(2)}%, y=${(region.y * 100).toFixed(2)}%, width=${(region.width * 100).toFixed(2)}%, height=${(region.height * 100).toFixed(2)}%` : "整张图片"}`
                  : `PDF：${path}\n引用第 ${page} 页（用户指定）`,
              )
            }
          >
            {isImage
              ? region
                ? copy.referenceRegion
                : copy.referenceImage
              : copy.referencePage}
          </button>
          {region && (
            <button onClick={() => setRegion(undefined)}>
              {copy.clearSelection}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
