import fs from "node:fs";
import path from "node:path";

const EXTS = [
  ".ts",
  ".tsx",
  ".mts",
  ".mjs",
  ".js",
  ".jsx",
  ".css",
  ".json",
];

function toPosixPath(filePath) {
  return filePath.replace(/\\/g, "/");
}

function resolveExistingFile(basePath) {
  const candidates = [basePath];
  for (const ext of EXTS) {
    candidates.push(basePath + ext);
  }
  for (const ext of [".ts", ".tsx", ".mts", ".mjs", ".js", ".jsx"]) {
    candidates.push(path.join(basePath, "index" + ext));
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) {
        return toPosixPath(candidate);
      }
    } catch {
      // Try next extension candidate.
    }
  }
  return null;
}

/**
 * Layered `@/` resolver for Monorepo apps sharing `@echo/web-shared`.
 * Resolves `@/<subpath>` against `appSrcDir` first, then falls back to
 * `sharedSrcDir`. Also resolves shared shims (`motion/react`, `mermaid`,
 * `mermaid-real`, and bare `shiki`) without requiring per-app copies.
 */
export function createLayeredAliasPlugin({
  appSrcDir,
  sharedSrcDir,
  mermaidRealPath,
}) {
  const normalizedAppSrc = path.resolve(appSrcDir);
  const normalizedSharedSrc = path.resolve(sharedSrcDir);
  const resolvedMermaidRealPath =
    mermaidRealPath && fs.existsSync(mermaidRealPath)
      ? toPosixPath(fs.realpathSync(mermaidRealPath))
      : mermaidRealPath
        ? toPosixPath(mermaidRealPath)
        : mermaidRealPath;

  return {
    name: "echo-monorepo-layered-alias",
    enforce: "pre",
    resolveId(source) {
      if (!source || source.startsWith("\0")) return null;

      const queryIndex = source.indexOf("?");
      const bare = queryIndex >= 0 ? source.slice(0, queryIndex) : source;
      const query = queryIndex >= 0 ? source.slice(queryIndex) : "";

      if (bare === "motion/react") {
        const hit =
          resolveExistingFile(path.join(normalizedAppSrc, "lib/motion-shim")) ??
          resolveExistingFile(path.join(normalizedSharedSrc, "lib/motion-shim"));
        if (hit) return hit + query;
      }
      if (bare === "mermaid") {
        const hit =
          resolveExistingFile(path.join(normalizedAppSrc, "lib/mermaid-shim")) ??
          resolveExistingFile(
            path.join(normalizedSharedSrc, "lib/mermaid-shim"),
          );
        if (hit) return hit + query;
      }
      if (bare === "mermaid-real" && resolvedMermaidRealPath) {
        return resolvedMermaidRealPath + query;
      }
      if (bare === "shiki") {
        const hit =
          resolveExistingFile(path.join(normalizedAppSrc, "lib/shiki-shim")) ??
          resolveExistingFile(path.join(normalizedSharedSrc, "lib/shiki-shim"));
        if (hit) return hit + query;
      }

      if (bare.startsWith("@/")) {
        const subpath = bare.slice(2);
        const appHit = resolveExistingFile(path.join(normalizedAppSrc, subpath));
        if (appHit) return appHit + query;
        const sharedHit = resolveExistingFile(
          path.join(normalizedSharedSrc, subpath),
        );
        if (sharedHit) return sharedHit + query;
      }

      return null;
    },
  };
}
