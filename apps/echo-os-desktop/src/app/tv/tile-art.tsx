import {
  BookOpen,
  Clapperboard,
  FilePlay,
  FolderOpen,
  Puzzle,
  Search,
  Volume2,
  Wallpaper,
  LayoutGrid,
  Monitor,
  Settings,
} from "lucide-react";
import {
  TV_TILE_ICONS,
  type TVTileIconKey,
} from "@/core/icons/echo-glass-icons";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "./tile-art.css";

const symbols: Record<TVTileIconKey, typeof Search | null> = {
  echo: null,
  library: Clapperboard,
  knowledge: BookOpen,
  apps: LayoutGrid,
  computer: Monitor,
  settings: Settings,
  search: Search,
  file: FilePlay,
  wallpaper: Wallpaper,
  device: Volume2,
  sources: FolderOpen,
  plugins: Puzzle,
};

/**
 * tvOS 26 widescreen (5:3) layered Liquid Glass app icon.
 * Each tile renders three independent depth groups (`.tv-layer-back`,
 * `.tv-layer-mid`, `.tv-layer-front`) that shift at distinct parallax rates
 * when focused/tilted; the line symbol is kept for high-contrast mode.
 */
export function TVTileArt({ app }: { app: TVTileIconKey }) {
  const Symbol = symbols[app];
  const { icon } = TV_TILE_ICONS[app];
  return (
    <span className="tv-tile-art" data-tile={app} aria-hidden="true">
      <EchoAppIcon icon={icon} variant="tv" className="tv-tile-object" />
      {Symbol ? (
        <Symbol className="tv-art-outline" focusable="false" />
      ) : (
        <span className="tv-art-outline tv-art-brand" />
      )}
    </span>
  );
}
