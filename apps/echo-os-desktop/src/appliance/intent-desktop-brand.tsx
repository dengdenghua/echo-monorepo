import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "./intent-desktop-brand.css";

/** The shared artwork already includes its own plate. */
export function DesktopBrand({ pending = false }: { pending?: boolean }) {
  return (
    <span
      className="echo-os-brand"
      aria-hidden
      data-pending={pending || undefined}
    >
      <EchoAppIcon icon="echo-brand" variant="square" />
    </span>
  );
}
