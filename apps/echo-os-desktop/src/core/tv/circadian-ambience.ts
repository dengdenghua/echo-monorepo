export type CircadianPhase = "dawn" | "day" | "dusk" | "night";

export interface CircadianTheme {
  phase: CircadianPhase;
  label: string;
  scrimCss: string;
  accentColor: string;
}

const CARD_PALETTES: ReadonlyArray<{ start: string; end: string; glow: string }> = [
  { start: "#0f2c4c", end: "#101828", glow: "rgba(56, 189, 248, 0.35)" },
  { start: "#1e293b", end: "#0c4a6e", glow: "rgba(103, 232, 249, 0.32)" },
  { start: "#2e1f47", end: "#171923", glow: "rgba(192, 132, 252, 0.32)" },
  { start: "#133a33", end: "#0b1922", glow: "rgba(52, 211, 153, 0.3)" },
  { start: "#3b2314", end: "#1c1917", glow: "rgba(251, 191, 36, 0.3)" },
  { start: "#3b1d2e", end: "#161622", glow: "rgba(244, 114, 182, 0.3)" },
];

export function resolveCircadianTheme(date: Date = new Date()): CircadianTheme {
  const hour = date.getHours();
  if (hour >= 5 && hour < 9) {
    return {
      phase: "dawn",
      label: "晨曦柔光",
      scrimCss:
        "linear-gradient(180deg, rgba(251, 191, 36, 0.14) 0%, rgba(15, 23, 42, 0.55) 60%, rgba(9, 13, 24, 0.85) 100%)",
      accentColor: "#fbbf24",
    };
  }
  if (hour >= 9 && hour < 17) {
    return {
      phase: "day",
      label: "日间通透",
      scrimCss:
        "linear-gradient(180deg, rgba(56, 189, 248, 0.10) 0%, rgba(15, 23, 42, 0.45) 60%, rgba(9, 13, 24, 0.82) 100%)",
      accentColor: "#38bdf8",
    };
  }
  if (hour >= 17 && hour < 21) {
    return {
      phase: "dusk",
      label: "暮色暖辉",
      scrimCss:
        "linear-gradient(180deg, rgba(249, 115, 22, 0.16) 0%, rgba(24, 24, 48, 0.6) 60%, rgba(9, 11, 20, 0.88) 100%)",
      accentColor: "#fb923c",
    };
  }
  return {
    phase: "night",
    label: "深夜护眼",
    scrimCss:
      "linear-gradient(180deg, rgba(15, 23, 42, 0.45) 0%, rgba(8, 12, 24, 0.72) 60%, rgba(3, 6, 14, 0.94) 100%)",
    accentColor: "#818cf8",
  };
}

/** Deterministic 16:9 glass card backdrop so third-party icons look cohesive on TV. */
export function uniformCardBackdrop(seed: string): {
  background: string;
  glow: string;
} {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 997;
  }
  const palette = CARD_PALETTES[Math.abs(hash) % CARD_PALETTES.length] ?? CARD_PALETTES[0]!;
  return {
    background: `linear-gradient(135deg, ${palette.start} 0%, ${palette.end} 100%)`,
    glow: palette.glow,
  };
}
