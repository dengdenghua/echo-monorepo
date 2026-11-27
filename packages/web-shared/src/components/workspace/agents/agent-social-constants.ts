export const ALLOWED_MOODS_LIST = [
  "focused",
  "chill",
  "inspired",
  "busy",
  "resting",
  "celebrating",
] as const;

export const MOOD_DOT_CLASSES: Record<string, string> = {
  focused: "bg-emerald-500",
  chill: "bg-sky-500",
  inspired: "bg-amber-500",
  busy: "bg-violet-500",
  resting: "bg-slate-400",
  celebrating: "bg-rose-500",
};
