// Plan from inventories captured after fresh installs. Never treat a path from
// a report as a filesystem operand. Mutations are confined to private QA roots.
import fs from "node:fs";
import path from "node:path";
import {
  compilerPin, inventory, lifecycleComparison, matchInventory, payloadDigest, pinDirectory, verifyFile,
} from "./windows-lifecycle-policy.mjs";

const digest = /^[0-9a-f]{64}$/;

export function qualifyReference(report, { app, version, previousVersion = version, previous, current }) {
  const comparison = lifecycleComparison(previousVersion, version);
  const checks = ["ok", "samePath", "ownerReady", "uiSessionVerified", "portsReleased",
    "rendererPortsReleased", "processesExited", "meiClean"];
  if (report?.app !== app || report.version !== version || report.previousVersion !== previousVersion ||
      report.compilerSha256 !== compilerPin || report.comparison !== comparison ||
      report.lifecycle !== "same-path-overlay-uninstall-reinstall" || report.rollbackVia !== "uninstall-reinstall" ||
      report.previousInstallerSha256 !== previous.sha256 || report.installerSha256 !== current.sha256 ||
      report.previousBackendSha256 !== previous.backend || report.backendSha256 !== current.backend ||
      report.previousSdkSha256 !== previous.sdk || report.sdkSha256 !== current.sdk ||
      report.previousRendererSha256 !== previous.renderer || report.rendererSha256 !== current.renderer ||
      ![report.previousPayloadSha256, report.currentPayloadSha256].every(v => typeof v === "string" && digest.test(v)) ||
      report.previousPayloadSha256 === report.currentPayloadSha256 ||
      ((comparison === "upgrade-rollback" || report.rollbackPayloadSha256 !== undefined) &&
        report.rollbackPayloadSha256 !== report.previousPayloadSha256) ||
      ![report.previousFiles, report.currentFiles].every(v => Number.isSafeInteger(v) && v > 0) ||
      !checks.every(k => report[k] === true) || report.memory?.failure ||
      !Array.isArray(report.launches) || report.launches.length !== 5 ||
      !Array.isArray(report.cycles) || report.cycles.length !== 2) {
    throw new Error("Incompatible full-payload lifecycle reference");
  }
  for (const [i, mode] of ["create", "read", "read", "read", "isolated"].entries()) {
    const launch = report.launches[i];
    const old = i === 0 || i === 2;
    if (launch?.step !== i + 1 || launch.version !== (old ? previousVersion : version) || launch.mode !== mode ||
        launch.profile !== (i === 4 ? "second" : "first") || launch.build !== (old ? "previous" : "current") ||
        launch.rendererSha256 !== (old ? previous.renderer : current.renderer) ||
        launch.backendSha256 !== (old ? previous : current).backend || launch.sdkSha256 !== (old ? previous : current).sdk) {
      throw new Error("Incomplete launch history in lifecycle reference");
    }
  }
  const exclusiveCount = report.cycles[0]?.preservedPreviousFiles;
  for (const [index, cycle] of report.cycles.entries()) {
    if (cycle?.cycle !== index + 1 || cycle.currentFilesRemoved !== report.currentFiles ||
        !Number.isSafeInteger(exclusiveCount) || exclusiveCount < 0 || exclusiveCount > report.previousFiles ||
        cycle.preservedPreviousFiles !== exclusiveCount || cycle.sentinelPreserved !== true ||
        !digest.test(cycle.uninstallerSha256) || !digest.test(cycle.uninstallLogSha256)) {
      throw new Error("Incomplete removal evidence in lifecycle reference");
    }
  }
  return {
    previous: report.previousPayloadSha256, current: report.currentPayloadSha256,
    previousCount: report.previousFiles, currentCount: report.currentFiles, exclusiveCount,
  };
}

// Reject ambiguous names even on a case-sensitive test machine. File/directory
// transitions and aliases cannot safely be expressed as a simple overlay.
function checkNames(previous, current) {
  const seen = new Map();
  for (const manifest of [previous, current]) {
    for (const [name, sha] of manifest) {
      if (!digest.test(sha)) throw new Error("Invalid payload digest");
      const parts = name.split("/");
      let prefix = "";
      for (const [i, part] of parts.entries()) {
        if (!part || /[\x00-\x1f\\:*?"<>|]|[. ]$/.test(part) ||
            /^(?:COM[1-9]|LPT[1-9]|CON|NUL|AUX|PRN)(?:\.|$)/i.test(part)) {
          throw new Error("Invalid Windows payload name");
        }
        const key = prefix + part;
        const folded = key.normalize("NFC").toUpperCase();
        const typed = key + (i === parts.length - 1 ? "" : "/");
        if (seen.has(folded) && seen.get(folded) !== typed) throw new Error("Ambiguous Windows payload name");
        seen.set(folded, typed);
        prefix = typed;
      }
    }
  }
}

export function planUpgrade(previous, current, reference) {
  checkNames(previous, current);
  const exclusive = [...previous].filter(([name]) => !current.has(name));
  if (previous.size !== reference.previousCount || current.size !== reference.currentCount ||
      payloadDigest(previous) !== reference.previous || payloadDigest(current) !== reference.current ||
      exclusive.length !== reference.exclusiveCount) {
    throw new Error("Fresh inventories do not match the full-payload reference");
  }
  return {
    exclusive: exclusive.map(([name, sha256]) => ({ name, sha256 })),
    exclusiveSha256: payloadDigest(exclusive),
    sharedFiles: previous.size - exclusive.length,
    newFiles: current.size - previous.size + exclusive.length,
  };
}

// Pin subdirectories as soon as A is recovered, before even its first launch.
export function captureInstallation(dir) {
  const folders = new Map();
  const files = inventory(dir, folder => folders.set(folder, pinDirectory(folder)));
  function check(folder) {
    const guard = folders.get(folder);
    if (!guard) throw new Error("Unknown directory in private installation");
    guard();
  }
  function beforeUpgrade() {
    const visited = new Set();
    const actual = inventory(dir, folder => { check(folder); visited.add(folder); });
    if (visited.size !== folders.size) throw new Error("Missing directory in private installation");
    return actual;
  }
  return { files, beforeUpgrade, check };
}

// A file is moved only from a known A-only slot to a fresh, flat, private
// directory on the same volume. A preflight failure restores moved entries
// in reverse order. Never overwrite an occupied rollback slot.
export function quarantinePrevious({ root, target, prior, current, reference, expected }) {
  if (path.dirname(target) !== root || !/^echo-qa-[a-zA-Z0-9]{6}$/.test(path.basename(root)) ||
      !/^Echo-Install-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(path.basename(target))) {
    throw new Error("Expected a private upgrade target");
  }
  const rootGuard = pinDirectory(root);
  const plan = planUpgrade(prior.files, current, reference);
  const extra = [...expected].filter(([name]) => !prior.files.has(name));
  if (extra.length !== 1 || !/^keep-[0-9a-f]{48}\.txt$/.test(extra[0][0]) || current.has(extra[0][0])) {
    throw new Error("Expected only the private test sentinel");
  }
  matchInventory(expected, new Map([...prior.files, ...extra]), "Previous payload ownership");
  matchInventory(prior.beforeUpgrade(), expected, "Previous build before upgrade");
  const folder = fs.mkdtempSync(path.join(root, "previous-only-"));
  const folderGuard = pinDirectory(folder);
  const moved = new Map();
  const active = new Map(expected);
  function verifyArchive() {
    rootGuard();
    folderGuard();
    matchInventory(inventory(folder), moved, "Quarantined previous files");
  }
  function transfer(entry, index, reverse) {
    rootGuard();
    folderGuard();
    const original = path.join(target, entry.name);
    if (!original.startsWith(target + path.sep)) throw new Error("Upgrade path escaped private target");
    prior.check(target);
    prior.check(path.dirname(original));
    const slot = String(index);
    const archive = path.join(folder, slot);
    const [from, to] = reverse ? [archive, original] : [original, archive];
    verifyFile(from, entry.sha256);
    if (fs.lstatSync(to, { throwIfNoEntry: false })) throw new Error("Occupied private upgrade slot");
    fs.renameSync(from, to);
    if (reverse) {
      moved.delete(slot);
      active.set(entry.name, entry.sha256);
    } else {
      moved.set(slot, entry.sha256);
      active.delete(entry.name);
    }
    verifyFile(to, entry.sha256);
  }
  function undo() {
    for (let i = moved.size - 1; i >= 0; i--) transfer(plan.exclusive[i], i, true);
    verifyArchive();
    matchInventory(prior.beforeUpgrade(), expected, "Undo quarantine");
  }
  try {
    plan.exclusive.forEach((entry, i) => transfer(entry, i, false));
    verifyArchive();
    matchInventory(prior.beforeUpgrade(), active, "Previous build after quarantine");
  } catch (error) {
    try { undo(); } catch (recovery) {
      throw new AggregateError([error, recovery], "Quarantine failed and safe restoration was blocked");
    }
    throw error;
  }
  return { plan, active, verifyArchive };
}
