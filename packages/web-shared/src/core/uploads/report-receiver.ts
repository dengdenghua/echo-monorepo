import { isDesktopShell } from "@/core/backend/desktop-shell";
import { getBackendBaseURL } from "@/core/config";

export type ReceiverLink = { url: string; local: boolean };

// Only advertise known browser entries. Never copy a workspace hash, a query,
// a native renderer port, a credential, or a debug backend into the address.
export function reportReceiverLink(): ReceiverLink | null {
  if (typeof window === "undefined" || isDesktopShell()) return null;
  const { hostname, protocol, origin, pathname, username, password } = new URL(
    window.location.href,
  );
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  if (
    username ||
    password ||
    (protocol !== "https:" && !(local && protocol === "http:")) ||
    !/^\/(?:ui\/|receiver\/)?(?:index\.html)?$/.test(pathname)
  )
    return null;
  const backend = getBackendBaseURL();
  // A URL override is local to this tab. A second browser cannot inherit it.
  if (backend && backend !== origin) return null;
  return {
    url: origin + pathname.replace(/index\.html$/, "") + "#/receive-report",
    local,
  };
}
