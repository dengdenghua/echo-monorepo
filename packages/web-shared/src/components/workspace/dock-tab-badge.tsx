import {
  Code2Icon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  SparklesIcon,
} from "lucide-react";
import { useState } from "react";

import {
  detectFileBadgeKind,
  type DesktopDockTab,
} from "@/core/workspace/desktop-tabs";
import { cn } from "@/lib/utils";

const WEB_AVATAR_PALETTE = [
  "bg-[#2563EB] text-white",
  "bg-[#0891B2] text-white",
  "bg-[#7C3AED] text-white",
  "bg-[#059669] text-white",
  "bg-[#D97706] text-white",
  "bg-[#E11D48] text-white",
] as const;

function webBadgeTone(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return (
    WEB_AVATAR_PALETTE[hash % WEB_AVATAR_PALETTE.length] ?? WEB_AVATAR_PALETTE[0]
  );
}

function webBadgeGlyph(label: string): string {
  const clean = label.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const match = clean.match(/[A-Za-z0-9\u4e00-\u9fa5]/);
  return match ? match[0].toUpperCase() : "";
}

export function DockTabBadge({
  tab,
  className,
}: {
  tab: Pick<DesktopDockTab, "kind" | "title" | "subtitle" | "faviconUrl">;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  if (tab.kind === "file") {
    const fileKind = detectFileBadgeKind(tab.subtitle || tab.title);
    if (fileKind === "pdf") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#EF4444] text-micro font-bold tracking-tighter text-white shadow-xs",
            className,
          )}
        >
          PDF
        </span>
      );
    }
    if (fileKind === "word") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#2563EB] text-[12px] font-bold text-white shadow-xs",
            className,
          )}
        >
          W
        </span>
      );
    }
    if (fileKind === "excel") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#16A34A] text-[12px] font-bold text-white shadow-xs",
            className,
          )}
        >
          X
        </span>
      );
    }
    if (fileKind === "ppt") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#EA580C] text-[12px] font-bold text-white shadow-xs",
            className,
          )}
        >
          P
        </span>
      );
    }
    if (fileKind === "text") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#0284C7] text-[12px] font-bold text-white shadow-xs",
            className,
          )}
        >
          T
        </span>
      );
    }
    if (fileKind === "code") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#4F46E5] text-white shadow-xs",
            className,
          )}
        >
          <Code2Icon className="size-3.5" />
        </span>
      );
    }
    if (fileKind === "image") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#DB2777] text-white shadow-xs",
            className,
          )}
        >
          <ImageIcon className="size-3.5" />
        </span>
      );
    }
    if (fileKind === "video") {
      return (
        <span
          className={cn(
            "grid size-[26px] place-items-center rounded-md bg-[#7C3AED] text-white shadow-xs",
            className,
          )}
        >
          <FilmIcon className="size-3.5" />
        </span>
      );
    }
    return (
      <span
        className={cn(
          "grid size-[26px] place-items-center rounded-md bg-slate-600 text-white shadow-xs",
          className,
        )}
      >
        <FileTextIcon className="size-3.5" />
      </span>
    );
  }

  if (tab.kind === "app") {
    return (
      <span
        className={cn(
          "grid size-[26px] place-items-center rounded-md bg-indigo-600 text-white shadow-xs",
          className,
        )}
      >
        <SparklesIcon className="size-3.5" />
      </span>
    );
  }

  if (tab.faviconUrl && !imgFailed) {
    return (
      <span
        className={cn(
          "grid size-[26px] place-items-center overflow-hidden rounded-md border border-border/70 bg-background shadow-xs",
          className,
        )}
      >
        <img
          src={tab.faviconUrl}
          alt=""
          onError={() => setImgFailed(true)}
          className="size-4 object-contain"
        />
      </span>
    );
  }

  const label = tab.subtitle || tab.title;
  const glyph = webBadgeGlyph(label);
  return (
    <span
      className={cn(
        "grid size-[26px] place-items-center rounded-full text-xs font-semibold shadow-xs",
        webBadgeTone(label),
        className,
      )}
    >
      {glyph || <GlobeIcon className="size-3.5" />}
    </span>
  );
}
