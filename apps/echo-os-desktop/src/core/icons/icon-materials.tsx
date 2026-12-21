import type { ReactNode } from "react";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";

export type Swatch = readonly [string, string, string];

// The body of each app is one continuous field of colour. Reserve pale
// surfaces for marks whose chroma carries the identity (Photos, Browser).
export const plates: Record<EchoGlassIconId, Swatch> = {
  "echo-brand": ["#2c313c", "#181b23", "#0c0e14"],
  play: ["#ff9451", "#ff515b", "#ef255f"],
  book: ["#ffcb40", "#ff9f1d", "#ff7216"],
  grid: ["#9981ff", "#755af7", "#5436de"],
  monitor: ["#66b9ff", "#596afb", "#663ce1"],
  gear: ["#f3f5f9", "#e0e5ed", "#bdc7d4"],
  search: ["#55c9fe", "#288eff", "#2d5ef2"],
  "play-file": ["#cb82ff", "#a050fe", "#8333dc"],
  picture: ["#8687ff", "#6358e7", "#432bb3"],
  speaker: ["#ff7e96", "#fe466b", "#e6245b"],
  folder: ["#68daff", "#38a8ff", "#1971fa"],
  puzzle: ["#54e7c9", "#12c8a3", "#049887"],
  bag: ["#52e2a0", "#17c685", "#059e78"],
  globe: ["#328fff", "#2957ee", "#4335cc"],
  flower: ["#fffefd", "#fff", "#fff6f2"],
  phone: ["#65e597", "#21ca80", "#06a581"],
  database: ["#75b9fe", "#4677e7", "#3853cc"],
  checklist: ["#fbfcff", "#f7f9ff", "#e9eff9"],
  shield: ["#4bdcd2", "#0eb6ba", "#018598"],
  pulse: ["#394353", "#202d41", "#111b30"],
  chat: ["#88e659", "#40cf66", "#08ad72"],
  drive: ["#ecf2fc", "#e1e8f9", "#ccd9ee"],
  link: ["#61dfff", "#23bde4", "#0383da"],
  terminal: ["#3d4454", "#282e3c", "#171d29"],
  kanban: ["#c28dff", "#9865fa", "#6c46e8"],
  chart: ["#72e495", "#2dc780", "#0eaa83"],
  pen: ["#ffd450", "#ffac22", "#ff8224"],
  quill: ["#69d1ff", "#428df6", "#3559e5"],
  helix: ["#8787fc", "#5e66ed", "#363abb"],
  bolt: ["#ffcf40", "#ffa126", "#ff6c1b"],
  people: ["#ff9154", "#ff6053", "#f23c59"],
  organization: ["#7aa5ff", "#4d72ef", "#3646cf"],
  mail: ["#71d3ff", "#2c9cfe", "#0d62ec"],
  downloads: ["#60c2ff", "#3294fa", "#2969e9"],
  trash: ["#ebeff5", "#d4deea", "#b7c8d9"],
  "trash-full": ["#ebeff5", "#d4deea", "#b7c8d9"],
};

export type Artwork = { back?: ReactNode; middle: ReactNode; front: ReactNode };

// Keep paint definitions local to each SVG. The same app can be open in
// the Dock and the launcher, and either instance may disappear first.
export function iconPaint(prefix: string) {
  const defs: ReactNode[] = [];
  function gradient(a: string, b: string) {
    const key = prefix + "-paint-" + defs.length;
    defs.push(
      <linearGradient key={key} id={key} x1="0" y1="0" x2=".24" y2="1">
        <stop stopColor={a} />
        <stop offset="1" stopColor={b} />
      </linearGradient>,
    );
    return "url(#" + key + ")";
  }
  return { defs, gradient };
}
export type Paint = ReturnType<typeof iconPaint>;
