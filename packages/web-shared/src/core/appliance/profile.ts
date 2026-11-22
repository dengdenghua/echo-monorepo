import { useCallback, useEffect, useState } from "react";
import type { ShellMode } from "@/core/router/shell-mode";

export type OSProfileName = "full" | "tv-lite";
export type OSComponentStatus =
  | "not_installed"
  | "installing"
  | "installed"
  | "error";

export type OSComponentId =
  | "desktop-env"
  | "computer-session"
  | "knowledge-pack"
  | "media-codecs"
  | "ai-engine";

export interface OSComponentItem {
  id: OSComponentId;
  name: string;
  description: string;
  tier: 1 | 2;
  estimatedMb: number;
  status: OSComponentStatus;
  installed: boolean;
  optionalExtra?: string;
  installedAt?: number;
  error?: string;
}

export interface OSProfileSummary {
  profile: OSProfileName;
  defaultShellMode: ShellMode;
  components: OSComponentItem[];
}

const DEFAULT_SHELL_CACHE_KEY = "echo:os-default-shell-mode";

export const DEFAULT_OS_PROFILE: OSProfileSummary = {
  profile: "full",
  defaultShellMode: "desktop",
  components: [],
};

export function readCachedDefaultShellMode(): ShellMode {
  try {
    return localStorage.getItem(DEFAULT_SHELL_CACHE_KEY) === "tv"
      ? "tv"
      : "desktop";
  } catch {
    return "desktop";
  }
}

function writeCachedDefaultShellMode(mode: ShellMode): void {
  try {
    localStorage.setItem(DEFAULT_SHELL_CACHE_KEY, mode);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export async function fetchOSProfile(): Promise<OSProfileSummary> {
  try {
    const resp = await fetch("/api/appliance/profile", {
      credentials: "include",
    });
    if (!resp.ok) return DEFAULT_OS_PROFILE;
    const data = (await resp.json()) as Partial<OSProfileSummary>;
    if (data.profile !== "tv-lite" && data.profile !== "full") {
      return DEFAULT_OS_PROFILE;
    }
    const defaultShellMode: ShellMode =
      data.defaultShellMode === "tv" ? "tv" : "desktop";
    writeCachedDefaultShellMode(defaultShellMode);
    return {
      profile: data.profile,
      defaultShellMode,
      components: Array.isArray(data.components) ? data.components : [],
    };
  } catch {
    return DEFAULT_OS_PROFILE;
  }
}

export async function installOSComponent(
  componentId: OSComponentId,
): Promise<OSComponentItem> {
  const resp = await fetch(`/api/appliance/components/${componentId}/install`, {
    method: "POST",
    credentials: "include",
  });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (body?.detail) detail = body.detail;
    } catch {
      // keep status text
    }
    throw new Error(detail);
  }
  const payload = (await resp.json()) as { component: OSComponentItem };
  return payload.component;
}

export async function uninstallOSComponent(
  componentId: OSComponentId,
): Promise<{ component: OSComponentItem; userDataPreserved: boolean }> {
  const resp = await fetch(`/api/appliance/components/${componentId}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  return (await resp.json()) as {
    component: OSComponentItem;
    userDataPreserved: boolean;
  };
}

export function isComponentInstalled(
  summary: OSProfileSummary,
  componentId: OSComponentId,
): boolean {
  if (summary.profile !== "tv-lite") return true;
  const item = summary.components.find((c) => c.id === componentId);
  return item ? item.installed : true;
}

export function useOSProfile() {
  const [summary, setSummary] = useState<OSProfileSummary>(DEFAULT_OS_PROFILE);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const next = await fetchOSProfile();
    setSummary(next);
    setLoaded(true);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    void fetchOSProfile().then((next) => {
      if (!active) return;
      setSummary(next);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const install = useCallback(async (componentId: OSComponentId) => {
    const updated = await installOSComponent(componentId);
    setSummary((prev) => ({
      ...prev,
      components: prev.components.map((item) =>
        item.id === componentId ? updated : item,
      ),
    }));
    return updated;
  }, []);

  return {
    summary,
    loaded,
    refresh,
    install,
    isInstalled: (id: OSComponentId) => isComponentInstalled(summary, id),
    findComponent: (id: OSComponentId) =>
      summary.components.find((item) => item.id === id) ?? null,
  };
}
