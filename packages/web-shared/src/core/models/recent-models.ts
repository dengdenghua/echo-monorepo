export type RecentModelEngine =
  | "echo"
  | "codex"
  | "opencode"
  | "codebuddy"
  | "antigravity"
  | "dsh"
  | "gemini";

export interface RecentModelRoute {
  engine: RecentModelEngine;
  model: string;
}

const MAX_RECENT_MODEL_ROUTES = 3;

const recentStorageKey = (principal: string) =>
  `echo:recent-model-routes:${principal}`;

function isRecentModelEngine(value: unknown): value is RecentModelEngine {
  return (
    value === "echo" ||
    value === "codex" ||
    value === "opencode" ||
    value === "codebuddy" ||
    value === "antigravity" ||
    value === "dsh" ||
    value === "gemini"
  );
}

export function readRecentModelRoutes(principal: string): RecentModelRoute[] {
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(recentStorageKey(principal)) || "[]",
    );
    if (!Array.isArray(raw)) return [];
    const routes: RecentModelRoute[] = [];
    for (const item of raw) {
      if (typeof item !== "object" || item === null) continue;
      const engine = Reflect.get(item, "engine");
      const model = Reflect.get(item, "model");
      if (!isRecentModelEngine(engine) || typeof model !== "string" || !model) {
        continue;
      }
      if (
        !routes.some(
          (existing) => existing.engine === engine && existing.model === model,
        )
      ) {
        routes.push({ engine, model });
      }
      if (routes.length >= MAX_RECENT_MODEL_ROUTES) break;
    }
    return routes;
  } catch {
    return [];
  }
}

export function recordRecentModelRoute(
  principal: string,
  engine: RecentModelEngine,
  model: string,
): RecentModelRoute[] {
  const existing = readRecentModelRoutes(principal).filter(
    (entry) => !(entry.engine === engine && entry.model === model),
  );
  const next = [{ engine, model }, ...existing].slice(
    0,
    MAX_RECENT_MODEL_ROUTES,
  );
  try {
    localStorage.setItem(recentStorageKey(principal), JSON.stringify(next));
  } catch {
    /* Optional browser storage. */
  }
  return next;
}
