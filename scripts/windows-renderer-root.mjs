// Shared by the native Windows packager, installed launcher and QA. Keep this
// module self-contained so the installed copy needs only the bundled Node.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const helper = "windows-renderer-root.mjs";

export function rendererDirName(sha256) {
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error("Invalid Windows renderer SHA-256");
  }
  return "ui-" + sha256;
}

function ordinary(file, directory) {
  const stat = fs.lstatSync(file, { bigint: true });
  const expected = directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n;
  if (!expected || stat.isSymbolicLink() || fs.realpathSync.native(file) !== file) {
    throw new Error("Linked or redirected Windows renderer path");
  }
  return stat;
}

function assertSame(before, after) {
  if (["dev", "ino", "size", "mtimeNs", "ctimeNs", "nlink"].some(key => before[key] !== after[key])) {
    throw new Error("Windows renderer changed during inspection");
  }
}

function readOrdinary(file, read) {
  const before = ordinary(file, false);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    assertSame(before, fs.fstatSync(fd, { bigint: true }));
    const result = read(fd, before.size);
    assertSame(before, fs.fstatSync(fd, { bigint: true }));
    assertSame(before, fs.lstatSync(file, { bigint: true }));
    return result;
  } finally {
    fs.closeSync(fd);
  }
}

export function readWindowsManifest(root) {
  ordinary(root, true);
  return readOrdinary(path.join(root, "manifest.json"), fd => JSON.parse(fs.readFileSync(fd, "utf8")));
}

// Use exact slash-separated names with ordinal sorting, independent of locale,
// creation order, timestamps or staging location. Directories (including empty
// ones) have a trailing slash and a null digest. Files hash the original bytes.
export function rendererDigest(distDir) {
  const rows = [];
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let hasIndex = false;
  function visit(folder, prefix) {
    const before = ordinary(folder, true);
    const names = new Set();
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = entry.name;
      const folded = name.normalize("NFC").toUpperCase();
      if (names.has(folded) || /[\x00-\x1f\\/:*?"<>|]|[. ]$/.test(name) ||
          /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)) {
        throw new Error("Ambiguous Windows renderer file name");
      }
      names.add(folded);
      const file = path.join(folder, name);
      const relative = prefix + name;
      if (entry.isDirectory()) {
        rows.push([relative + "/", null]);
        visit(file, relative + "/");
      } else {
        const digest = readOrdinary(file, (fd, size) => {
          if (relative === "index.html" && size > 0n) hasIndex = true;
          const hash = createHash("sha256");
          let bytes;
          while ((bytes = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, bytes));
          return hash.digest("hex");
        });
        rows.push([relative, digest]);
      }
    }
    assertSame(before, ordinary(folder, true));
  }
  visit(distDir, "");
  if (!hasIndex) throw new Error("Missing or empty Windows renderer index.html");
  rows.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

// An upgrade may leave previous, independently owned versions beside this
// one. Only the exact directory named by the installed manifest is eligible.
export function verifyWindowsRenderer(root, manifest) {
  if (manifest?.platform !== "win32") throw new Error("Expected a Windows renderer manifest");
  const name = rendererDirName(manifest.rendererSha256);
  ordinary(root, true);
  const matches = fs.readdirSync(root).filter(item => item.toLowerCase() === name);
  if (matches.length !== 1 || matches[0] !== name) throw new Error("Missing or ambiguous Windows renderer root");
  const distDir = path.join(root, name);
  if (rendererDigest(distDir) !== manifest.rendererSha256) throw new Error("Windows renderer SHA-256 mismatch");
  return distDir;
}

// For a single, freshly assembled payload only. Older packages use app-dist
// and have neither the digest nor this runtime verifier. Never use this
// compatibility branch to select resources in the new installed launcher.
export function verifyFreshWindowsRenderer(root, manifest) {
  ordinary(root, true);
  const files = fs.readdirSync(root);
  const ui = files.filter(name => /^ui-/i.test(name));
  const legacy = files.filter(name => /^app-dist$/i.test(name));
  const runtime = path.join(root, "runtime");
  ordinary(runtime, true);
  const modules = fs.readdirSync(runtime).filter(name => name.toLowerCase() === helper);
  if (Object.hasOwn(manifest, "rendererSha256")) {
    if (ui.length !== 1 || legacy.length || modules.length !== 1 || modules[0] !== helper) {
      throw new Error("Invalid fresh Windows renderer layout");
    }
    ordinary(path.join(runtime, helper), false);
    return verifyWindowsRenderer(root, manifest);
  }
  if (ui.length || modules.length || legacy.length !== 1 || legacy[0] !== "app-dist") {
    throw new Error("Invalid legacy Windows renderer layout");
  }
  const distDir = path.join(root, "app-dist");
  ordinary(distDir, true);
  return distDir;
}

// Only package-desktop's disposable .stage-XXXXXX/bundle may be transformed.
// A failure aborts assembly and the caller discards that private stage.
export function stageWindowsRenderer(bundle) {
  if (path.basename(bundle) !== "bundle" || !/^\.stage-[a-zA-Z0-9]{6}$/.test(path.basename(path.dirname(bundle)))) {
    throw new Error("Expected a private Windows packaging stage");
  }
  const manifest = readWindowsManifest(bundle);
  if (manifest.platform !== "win32" || Object.hasOwn(manifest, "rendererSha256")) {
    throw new Error("Expected an unmodified Windows staging manifest");
  }
  const source = verifyFreshWindowsRenderer(bundle, manifest);
  const sha256 = rendererDigest(source);
  const target = path.join(bundle, rendererDirName(sha256));
  const runtime = path.join(bundle, "runtime");
  fs.copyFileSync(fileURLToPath(import.meta.url), path.join(runtime, helper), fs.constants.COPYFILE_EXCL);
  fs.renameSync(source, target);
  const updated = { ...manifest, rendererSha256: sha256 };
  const pending = path.join(bundle, "manifest.json.new");
  fs.writeFileSync(pending, JSON.stringify(updated, null, 2) + "\n", { flag: "wx" });
  fs.renameSync(pending, path.join(bundle, "manifest.json"));
  return updated;
}
