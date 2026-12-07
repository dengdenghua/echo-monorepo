import { engineMegabytes, engineProgress, type EngineStatus } from "./api";
import type { EngineStoreCopy } from "@/core/i18n/locales/engine-store";

export type EngineStatusTone = "muted" | "primary" | "destructive";

/** The one line under an engine's name: what it is now, or how the install went. */
export function engineStatusLine(
  engine: EngineStatus,
  copy: EngineStoreCopy,
): { text: string; tone: EngineStatusTone; detail?: string } {
  const job = engine.job;
  if (engine.state === "pending_activation")
    return {
      text: copy.pendingActivation(
        engine.pending_version ?? "",
        engine.active_tasks ?? 0,
      ),
      tone: "primary",
    };
  if (job?.state === "checking")
    return { text: copy.checking, tone: "primary" };
  if (engine.state === "installing") {
    if (job?.state === "installing") {
      return { text: copy.unpacking, tone: "primary" };
    }
    const source = copy.sources[job?.source ?? "mirror"];
    return {
      text: copy.downloading(engineProgress(engine), source),
      tone: "primary",
    };
  }
  if (job?.state === "failed") {
    // Error codes come from the backend; unknown ones read as a failed install.
    const errors: Partial<Record<string, string>> = copy.errors;
    const detail = job.error_detail?.trim() || undefined;
    return {
      text: errors[job.error ?? ""] ?? copy.errors.install_failed,
      tone: "destructive",
      ...(detail ? { detail } : {}),
    };
  }
  if (!engine.supported) return { text: copy.unsupported, tone: "muted" };
  if (engine.state === "update_available") {
    return {
      text: copy.updateAvailable(engine.latest_version ?? engine.version),
      tone: "primary",
    };
  }
  if (
    engine.state === "ready" &&
    engine.update_available &&
    engine.latest_version
  ) {
    const current =
      engine.installed_version ??
      engine.detected_version ??
      (engine.source === "bundled" ? engine.version : null);
    return {
      text: copy.newVersionAvailable(engine.latest_version, current),
      tone: "primary",
    };
  }
  if (engine.state === "ready") {
    const baseText =
      engine.source === "bundled"
        ? copy.bundled(engine.version)
        : engine.source === "configured"
          ? engine.detected_version
            ? `${copy.configured} · ${engine.detected_version}`
            : copy.configured
          : engine.source === "system"
            ? engine.detected_version
              ? copy.systemVersion(engine.detected_version)
              : copy.system
            : copy.ready(engine.installed_version ?? engine.version);
    const text = engine.latest_version
      ? `${baseText} · ${copy.upToDate}`
      : baseText;
    return { text, tone: "muted" };
  }
  const suffixParts: string[] = [];
  if (typeof engine.download_size === "number" && engine.download_size > 0) {
    suffixParts.push(copy.size(engineMegabytes(engine.download_size)));
  }
  if (engine.latest_version) {
    suffixParts.push(`v${engine.latest_version}`);
  }
  return {
    text:
      suffixParts.length > 0
        ? `${copy.notInstalled} · ${suffixParts.join(" · ")}`
        : copy.notInstalled,
    tone: "muted",
  };
}

/** Whether the store has something to install for this engine here. */
export function engineNeedsInstall(engine: EngineStatus | undefined): boolean {
  return Boolean(
    engine?.supported &&
    (engine.state === "not_installed" || engine.state === "update_available"),
  );
}
