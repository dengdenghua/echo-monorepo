import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";
import type { Swatch } from "./icon-materials";

// On a large display use a little less peak brightness, particularly for
// the two light tiles. Keep the horizontal margins clear on both sides.
export const tvPlates: Partial<Record<EchoGlassIconId, Swatch>> = {
  "echo-brand": ["#1bcabb", "#0289a3", "#085384"],
  play: ["#fc8151", "#f64856", "#d91d58"],
  flower: ["#fff1e4", "#ffe5de", "#fcd3d8"],
  grid: ["#977cf5", "#7659ec", "#512ed3"],
  monitor: ["#4fbef6", "#4074e4", "#3151c8"],
  gear: ["#e1e7ef", "#c8d2df", "#adbacd"],
  phone: ["#41dcc6", "#06b0a8", "#00868d"],
  picture: ["#797bfa", "#6556e4", "#34248d"],
};

const scaleByIcon: Partial<Record<EchoGlassIconId, number>> = {
  folder: 0.92,
  flower: 0.85,
  gear: 0.89,
  monitor: 0.94,
  grid: 0.94,
  "echo-brand": 0.95,
};

export function tvPlacement(icon: EchoGlassIconId) {
  const scale = scaleByIcon[icon] ?? 0.96;
  return "translate(80 48) scale(" + scale + ") translate(-50 -50)";
}
