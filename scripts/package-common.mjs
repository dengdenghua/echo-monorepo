import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function desktopApp(app) {
  if (!["ai", "os"].includes(app)) throw new Error("Expected --app ai or --app os");
  const dir = path.join(root, "apps", app === "ai" ? "echo-ai-web" : "echo-os-desktop");
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error(`Invalid version for ${app}`);
  return { dir, name: pkg.name, version: pkg.version, codex: pkg.devDependencies?.["@openai/codex"] };
}

export function hasFile(file) {
  const stat = file && fs.statSync(file, { throwIfNoEntry: false });
  return Boolean(stat?.isFile() && stat.size > 0);
}

export function requireFiles(files) {
  const missing = files.filter(file => !hasFile(file));
  if (missing.length) throw new Error(`Missing or empty package inputs: ${missing.join(", ")}`);
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let size;
    while ((size = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, size));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

// Echo Chromium publishes the shell independently of both frontend versions.
// Record the source hash before the platform signing step changes the binary.
const shellVersions = new Map([
  ["1de936126a39248623dc4b414aad165ac7e54917376fac53eda04439ac573558", "v0.2.1"],
  ["75b100295c09e618007c9fefadb09c15b52ec5a2b39ba890e7fd2d112bdb7c91", "v0.3.0"],
  ["783fa1343cb02f44b77004ab51ea79c089fb65aa085fea034b2f9fb31cc0dcdc", "v0.3.0"],
]);

export function shellIdentity(executable) {
  const sourceShellSha256 = sha256File(executable);
  return { sourceShellSha256, runtimeVersion: shellVersions.get(sourceShellSha256) ?? null };
}

// In the legacy SDK an invoke can finish after _failAll() has closed the pipe.
// Retrying the reply then rejects outside the event loop and terminates Node
// before the managed backend exits. Retire this shim once the SDK handles it.
const legacyReply = `      } catch (err) {
        await this.call("ipc.reply", {
          invokeId: msg.invokeId,
          ok: false,
          error: err?.message || String(err),
        });
      }`;
const guardedReply = `      } catch (err) {
        if (this.closed) return;
        try {
          await this.call("ipc.reply", {
            invokeId: msg.invokeId,
            ok: false,
            error: err?.message || String(err),
          });
        } catch (replyError) {
          if (!this.closed) throw replyError;
        }
      }`;

export function copyEchoSdk(sourceDir, destDir) {
  const entry = path.join(destDir, "index.mjs");
  for (const item of [destDir, entry, path.join(sourceDir, "index.mjs")]) {
    if (fs.lstatSync(item, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Refusing linked SDK path: ${item}`);
    }
  }
  fs.cpSync(sourceDir, destDir, { recursive: true, force: true });
  const sdkSourceSha256 = sha256File(entry);
  const sdkPatches = [];
  const source = fs.readFileSync(entry, "utf8");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const original = legacyReply.replaceAll("\n", eol);
  if (source.includes(original)) {
    if (source.indexOf(original) !== source.lastIndexOf(original)) {
      throw new Error("Ambiguous SDK ipc.reply implementation");
    }
    fs.writeFileSync(entry, source.replace(original, guardedReply.replaceAll("\n", eol)));
    sdkPatches.push("ipc-reply-on-close");
  }
  return { sdkSourceSha256, sdkSha256: sha256File(entry), sdkPatches };
}

// Never recursively remove a caller-supplied path. Only an empty output or a
// previously generated bundle of the same app and target may be refreshed.
export function checkDestination(dir, expected) {
  if (!fs.existsSync(dir)) return;
  const stat = fs.lstatSync(dir);
  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    if (!fs.readdirSync(dir).length) return;
    const marker = path.join(dir, "manifest.json");
    if (hasFile(marker) && !fs.lstatSync(marker).isSymbolicLink()) {
      const current = JSON.parse(fs.readFileSync(marker, "utf8"));
      if (Object.entries(expected).every(([key, val]) => current[key] === val)) return;
    }
  }
  throw new Error(`Refusing to overwrite unrelated output ${dir}. Choose a fresh --out directory.`);
}
