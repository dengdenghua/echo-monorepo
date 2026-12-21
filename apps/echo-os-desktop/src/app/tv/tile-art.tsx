import {
  Clapperboard,
  FilePlay,
  FolderOpen,
  Images,
  Search,
  Smartphone,
  Sparkles,
  LayoutGrid,
  Monitor,
  Settings,
  Zap,
} from "lucide-react";
import {
  TV_TILE_ICONS,
  type TVTileIconKey,
} from "@/core/icons/echo-glass-icons";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "@/styles/echo-glass-icons.css";
import "./tile-art.css";

type Tile = TVTileIconKey | "folder";
const symbols: Record<Tile, typeof Search | null> = {
  echo: null,
  library: Clapperboard,
  photos: Images,
  apps: LayoutGrid,
  computer: Monitor,
  settings: Settings,
  search: Search,
  file: FilePlay,
  remote: Smartphone,
  scenes: Zap,
  screensaver: Sparkles,
  sources: FolderOpen,
  folder: FolderOpen,
};

/** The artwork supplies its own surface. Keep an outline for forced colors. */
export function TVTileArt({ app }: { app: Tile }) {
  const Symbol = symbols[app];
  const { icon, tone } = TV_TILE_ICONS[app === "folder" ? "sources" : app];
  return (
    <span
      className="tv-tile-art"
      data-tile={app}
      data-echo-art={icon}
      data-echo-tone={tone}
      aria-hidden="true"
    >
      <EchoAppIcon icon={icon} variant="tv" className="tv-tile-object" />
      {Symbol ? (
        <Symbol className="tv-art-outline" focusable="false" />
      ) : (
        <span className="tv-art-outline tv-art-brand" />
      )}
    </span>
  );
}
