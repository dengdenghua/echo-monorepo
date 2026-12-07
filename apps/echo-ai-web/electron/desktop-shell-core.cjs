/**
 * Desktop organizer core — pure, electron-free logic.
 *
 * Extracted from main.cjs so the path-validation and journal behavior of the
 * desktop bridge is unit-testable without launching Electron. Every function
 * takes its inputs explicitly (desktop dir, file paths); main.cjs wires the
 * real app paths in.
 */
"use strict";

const path = require("path");
const fs = require("fs");

const DANGEROUS_OPEN_EXTENSIONS = new Set([
  ".exe",
  ".msi",
  ".bat",
  ".cmd",
  ".ps1",
  ".psm1",
  ".psd1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".hta",
  ".scr",
  ".cpl",
  ".msc",
  ".reg",
  ".lnk",
  ".url",
  ".inf",
  ".app",
  ".command",
  ".sh",
  ".bash",
  ".zsh",
  ".pkg",
  ".dmg",
  ".jar",
  ".py",
  ".rb",
  ".pl",
  ".php",
  ".com",
  ".pif",
]);

function normalizeForComparison(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isWithinRoot(targetPath, rootPath) {
  const target = normalizeForComparison(targetPath);
  const root = normalizeForComparison(rootPath);
  const sep = process.platform === "win32" ? "\\" : "/";
  const rootPrefix = root.endsWith(sep) ? root : root + sep;
  return target === root || target.startsWith(rootPrefix);
}

function resolveRealTarget(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

/**
 * Reject UNC paths, Windows extended/NT prefixes, NUL bytes, control chars,
 * and Windows alternate data stream (ADS) colons. Returns normalized path or null.
 */
function isSafeLocalPath(candidate) {
  if (typeof candidate !== "string") return null;
  const trimmed = candidate.trim();
  if (!trimmed || /[\0-\x1f]/.test(trimmed)) return null;
  if (
    trimmed.startsWith("\\\\") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("\\??\\")
  ) {
    return null;
  }
  if (!path.isAbsolute(trimmed)) return null;
  const afterDrive = /^[A-Za-z]:/.test(trimmed) ? trimmed.slice(2) : trimmed;
  if (afterDrive.includes(":")) return null;
  return path.resolve(trimmed);
}

function validateRevealItemPath(candidate) {
  const safePath = isSafeLocalPath(candidate);
  if (!safePath) {
    return { ok: false, error: "Unsafe local file path" };
  }
  return { ok: true, path: safePath };
}

function validateOpenItemPath(candidate, allowedRoots = []) {
  const safePath = isSafeLocalPath(candidate);
  if (!safePath) {
    return { ok: false, error: "Unsafe local file path" };
  }
  const ext = path.extname(safePath).toLowerCase();
  if (DANGEROUS_OPEN_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Opening executable files (${ext}) is blocked` };
  }
  const realTarget = resolveRealTarget(safePath);
  const realExt = path.extname(realTarget).toLowerCase();
  if (DANGEROUS_OPEN_EXTENSIONS.has(realExt)) {
    return {
      ok: false,
      error: `Opening executable files (${realExt}) is blocked`,
    };
  }
  if (Array.isArray(allowedRoots) && allowedRoots.length > 0) {
    const allowed = allowedRoots
      .filter((r) => typeof r === "string" && r.trim())
      .map((r) => resolveRealTarget(r));
    if (!allowed.some((root) => isWithinRoot(realTarget, root))) {
      return { ok: false, error: "Path is outside allowed directories" };
    }
  }
  return { ok: true, path: safePath };
}

/**
 * True only for a direct child of ``desktopDir``. The desktop itself, a
 * parent, or a nested path is rejected — keeps the destructive bridges
 * (trash / move) narrow so a compromised renderer cannot touch arbitrary
 * files.
 */
function isDirectDesktopItem(candidate, desktopDir) {
  const desktop = path.resolve(desktopDir);
  const resolved = path.resolve(String(candidate || ""));
  return resolved !== desktop && path.dirname(resolved) === desktop;
}

/**
 * Resolve the destination for a move without escaping the desktop.
 *
 * ``destDir`` may be a desktop-relative folder name or an absolute path; the
 * resolved destination must live strictly inside ``desktopDir`` and the
 * source must be a direct desktop item. Returns ``{ target }`` or
 * ``{ error }`` — never throws for user-controlled input.
 */
function resolveMoveTarget(srcPath, destDir, desktopDir) {
  const desktop = path.resolve(desktopDir);
  if (!isDirectDesktopItem(srcPath, desktop)) {
    return { error: "Only direct items on the Desktop can be moved" };
  }
  const dest = path.isAbsolute(destDir)
    ? path.resolve(destDir)
    : path.resolve(desktop, destDir);
  if (dest === desktop || !dest.startsWith(desktop + path.sep)) {
    return { error: "Destination must be a folder inside the Desktop" };
  }
  return { target: path.join(dest, path.basename(srcPath)) };
}

/**
 * Build a desktop entry record from a name, absolute path, and stat.
 * ``st`` is a Node ``fs.Stats``-like object (``isDirectory``, ``size``,
 * ``mtimeMs``).
 */
function buildDesktopItem(name, absPath, st) {
  const ext = path.extname(name).replace(/^\./, "").toLowerCase();
  const kind = st.isDirectory()
    ? name.endsWith(".app")
      ? "app"
      : "folder"
    : "file";
  const subtitle = st.isDirectory()
    ? new Date(st.mtimeMs).toLocaleDateString()
    : `${(st.size / 1024).toFixed(0)} KB · ${new Date(
        st.mtimeMs,
      ).toLocaleDateString()}`;
  return { id: absPath, name, subtitle, path: absPath, kind, extension: ext };
}

/** Read the organizer journal; malformed/missing → empty list. */
function readJournalFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return [];
  }
}

/** Persist the organizer journal (pretty JSON). */
function writeJournalFile(filePath, entries) {
  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2));
}

module.exports = {
  isDirectDesktopItem,
  isSafeLocalPath,
  validateOpenItemPath,
  validateRevealItemPath,
  resolveMoveTarget,
  buildDesktopItem,
  readJournalFile,
  writeJournalFile,
};
