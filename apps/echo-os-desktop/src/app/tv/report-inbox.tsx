import { FileDown } from "lucide-react";
import { useContext, useRef } from "react";

import { ReportInbox } from "@/components/reports/report-inbox";
import { I18nContext } from "@/core/i18n/context";
import { reportHandoffCopy } from "@/core/i18n/locales/report-handoff";

import { useTVDialogFocus } from "./use-tv-focus";
import "./report-inbox.css";

export function TVReceiveButton({
  onClick,
  preview = false,
}: {
  onClick: () => void;
  preview?: boolean;
}) {
  const { receive } = reportHandoffCopy(
    useContext(I18nContext)?.locale ?? "zh-CN",
  );
  return (
    <button
      type="button"
      className={
        preview ? "tv-moment-pill" : "tv-header-profile-pill tv-report-trigger"
      }
      data-tv-focus
      data-testid={preview ? "tv-report-preview-receive" : "tv-report-receive"}
      onClick={onClick}
      aria-haspopup="dialog"
      aria-label={receive}
      title={receive}
    >
      <FileDown aria-hidden />
      <span>{receive}</span>
    </button>
  );
}

export function TVReportInbox({ onClose }: { onClose: () => void }) {
  const root = useRef<HTMLElement>(null);
  useTVDialogFocus(root);
  return <ReportInbox dialogRef={root} onClose={onClose} />;
}
