import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = import.meta.url.startsWith("file:")
  ? dirname(fileURLToPath(import.meta.url))
  : resolve(process.cwd(), "../../packages/web-shared/src/test");

export const WEB_SHARED_ROOT = resolve(here, "../..");
export const MONOREPO_ROOT = resolve(WEB_SHARED_ROOT, "../..");

/**
 * Resolve a frontend-relative source path against the active app root first,
 * falling back to `@echo/web-shared` in monorepo runs.
 */
export function resolveFrontendSource(relPath: string): string {
  const appCandidate = join(process.cwd(), relPath);
  if (existsSync(appCandidate)) return appCandidate;
  return join(WEB_SHARED_ROOT, relPath);
}

/**
 * Return unique existing `src/` roots (app override + shared package) for
 * cross-cutting source scans.
 */
export function resolveFrontendSrcRoots(): string[] {
  const candidates = [join(WEB_SHARED_ROOT, "src"), join(process.cwd(), "src")];
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const dir of candidates) {
    const resolved = resolve(dir);
    if (!seen.has(resolved) && existsSync(resolved)) {
      seen.add(resolved);
      roots.push(resolved);
    }
  }
  return roots;
}
