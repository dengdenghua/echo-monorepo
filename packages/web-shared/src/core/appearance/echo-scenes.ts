/** The same artwork identifiers are persisted by the work and living-room surfaces. */
export const ECHO_SCENES = [
  { id: "origin", label: "原声", accent: "#1785bf", highlight: "#5adeef" },
  {
    id: "nature",
    label: "自然 · 暮湾",
    accent: "#b04933",
    highlight: "#ffb58f",
  },
  {
    id: "glass",
    label: "琉璃 · 折光",
    accent: "#8254bb",
    highlight: "#d2b7ff",
  },
  {
    id: "universe",
    label: "深空 · 星弧",
    accent: "#26689c",
    highlight: "#87d4ff",
  },
  {
    id: "serenity",
    label: "静谧 · 玫瑰沙丘",
    accent: "#aa4432",
    highlight: "#ffb19a",
  },
  {
    id: "living",
    label: "生境 · 雾林",
    accent: "#137161",
    highlight: "#8be4c2",
  },
] as const;

export type EchoScene = (typeof ECHO_SCENES)[number]["id"];

export function isEchoScene(id: unknown): id is EchoScene {
  return ECHO_SCENES.some((scene) => scene.id === id);
}

/** Local solar-inspired phases. No location, permission or network access. */
export function echoDayScene(hour: number): EchoScene {
  if (hour >= 5 && hour < 9) return "living";
  if (hour >= 9 && hour < 17) return "serenity";
  if (hour >= 17 && hour < 20) return "nature";
  return "universe";
}
