import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { echoGlassIconForApp } from "@/core/icons/echo-glass-icons";

/** Use the same artwork as the Dock. The caller owns the size and fallback. */
export function getEchoAppArtwork(appId?: string) {
  const artwork = echoGlassIconForApp(appId);
  if (!artwork?.icon) return null;
  return (
    <span
      aria-hidden="true"
      data-echo-art={artwork.icon}
      data-echo-tone={artwork.tone}
      className="block size-full overflow-hidden rounded-[27%] forced-color-adjust-none"
    >
      <EchoAppIcon icon={artwork.icon} className="block size-full" />
    </span>
  );
}
