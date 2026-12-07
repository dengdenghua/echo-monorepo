import { describe, expect, it } from "vitest";

import type { EngineStatus } from "@/core/engines/api";
import { engineStatusLine } from "@/core/engines/status-line";
import {
  engineStoreCopy,
  type EngineInstallErrorCode,
} from "@/core/i18n/locales/engine-store";

const ALL_ERROR_CODES: EngineInstallErrorCode[] = [
  "download_failed",
  "disk_full",
  "busy",
  "install_failed",
  "update_failed",
  "network_timeout",
  "proxy_error",
  "registry_etarget",
  "integrity_mismatch",
  "verify_failed",
  "permission_denied",
  "unsupported_platform",
];

function makeFailedEngine(
  error: string,
  error_detail?: string | null,
): EngineStatus {
  return {
    id: "codebuddy",
    name: "CodeBuddy",
    version: "2.188.0",
    license: "Proprietary",
    homepage: "https://copilot.tencent.com",
    supported: true,
    state: "not_installed",
    can_uninstall: false,
    can_rollback: false,
    job: {
      engine: "codebuddy",
      version: "2.188.0",
      state: "failed",
      received: 0,
      total: 0,
      error,
      error_detail: error_detail ?? null,
    },
  };
}

describe("engineStatusLine and localized error codes", () => {
  it("provides non-empty localized copy for every structured install error across locales", () => {
    for (const locale of ["zh-CN", "en-US", "ja-JP", "ko-KR"]) {
      const copy = engineStoreCopy(locale);
      for (const code of ALL_ERROR_CODES) {
        expect(copy.errors[code]).toBeTruthy();
        expect(copy.errors[code].length).toBeGreaterThan(4);
      }
    }
  });

  it("maps structured backend error codes and preserves sanitized detail", () => {
    const copy = engineStoreCopy("zh-CN");
    const status = engineStatusLine(
      makeFailedEngine("registry_etarget", "npm error code ETARGET"),
      copy,
    );
    expect(status.tone).toBe("destructive");
    expect(status.text).toBe(copy.errors.registry_etarget);
    expect(status.detail).toBe("npm error code ETARGET");
  });

  it("falls back to install_failed and omits blank detail", () => {
    const copy = engineStoreCopy("en-US");
    const status = engineStatusLine(makeFailedEngine("unknown_xyz", "   "), copy);
    expect(status.tone).toBe("destructive");
    expect(status.text).toBe(copy.errors.install_failed);
    expect(status.detail).toBeUndefined();
  });
});
