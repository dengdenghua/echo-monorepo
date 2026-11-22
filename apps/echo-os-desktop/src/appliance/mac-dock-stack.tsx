import { memo } from "react";
import { cn } from "@/lib/utils";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "@/styles/echo-glass-icons.css";

/**
 * Downloads stack in the right partition of the Dock, drawn with the same
 * macOS-style app icon family as every other Dock item.
 */
export const MacDockDownloadsStack = memo(function MacDockDownloadsStack({
  className,
}: {
  className?: string;
}) {
  return (
    <div
      className={cn("mac-dock-stack-folder", className)}
      aria-label="下载"
      data-dock-stack
    >
      <span
        className="mac-dock-glass-plate"
        data-plate-kind="squircle"
        aria-hidden="true"
      >
        <EchoAppIcon icon="downloads" className="mac-dock-app-svg" />
      </span>
    </div>
  );
});
