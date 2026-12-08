export type FrameRatePreset = "live" | "ultra" | "smooth" | "balanced" | "eco";

export const FRAME_INTERVAL_MS: Record<FrameRatePreset, number> = {
  live: 75,
  ultra: 75,
  smooth: 120,
  balanced: 260,
  eco: 450,
};

export const QUICK_PHONE_APPS = [
  { label: "微信", pkg: "com.tencent.mm" },
  { label: "钉钉", pkg: "com.alibaba.android.rimet" },
  { label: "飞书", pkg: "com.ss.android.lark" },
  { label: "小红书", pkg: "com.xingin.xhs" },
  { label: "B站", pkg: "tv.danmaku.bili" },
] as const;

export const mirrorButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-foreground transition hover:bg-background disabled:cursor-not-allowed disabled:opacity-40";

export const mirrorNavigationButtonClass = `${mirrorButtonClass.replace("gap-2", "gap-1").replace("px-3", "px-2")} whitespace-nowrap`;

export const sizeLabel = (size: number) =>
  size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KiB`
      : `${(size / 1024 / 1024).toFixed(1)} MiB`;
