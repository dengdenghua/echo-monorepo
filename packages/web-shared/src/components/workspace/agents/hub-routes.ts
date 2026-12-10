/**
 * Which HUB section and view a URL opens, and which deep links redirect to Organization.
 */

export const LOCAL_LIBRARY_INSTALLED_ONLY = false;
// Only the system-level admin persona is hidden from the hub;
// desktop_operator (Raven) is a first-class user-facing CUA persona
// since #22 (CUA productization).
export const HIDDEN_LOCAL_AGENT_IDS = new Set(["admin"]);

export type HubMarketSection = "applications" | "engines" | "plugins" | "skills";
export type HubApplicationView =
  | "featured"
  | "all"
  | "installed"
  | "codex"
  | "skills"
  | "library"
  | "remote";
export type HubTalentView = "roles" | "cloud" | "experts" | "teams" | "remote";

export function resolveHubOrgRedirect(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get("hud") === "1") return null;
  const tab = params.get("tab");
  const view = params.get("view");
  const talent = params.get("talent");
  const isRemote = view === "remote" || talent === "remote";
  if (tab === "agents" || tab === "enterprise" || isRemote || Boolean(talent)) {
    return isRemote
      ? "/workspace/organizations?view=agents&remote=1"
      : "/workspace/organizations?view=agents";
  }
  return null;
}

export function resolveHubMarketRoute(search: string): {
  section: HubMarketSection;
  applicationView: HubApplicationView;
} {
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  if (tab === "skills" || tab === "skill-packs") {
    return { section: "skills", applicationView: "all" };
  }
  if (tab === "engines") {
    return { section: "engines", applicationView: "all" };
  }
  if (tab === "applications" || tab === "apps" || tab === "assets") {
    return { section: "applications", applicationView: "all" };
  }
  if (tab === "plugins" || tab === "packs") {
    const view = params.get("view");
    return {
      section: "plugins",
      applicationView:
        view === "installed" || view === "all" ? view : "featured",
    };
  }
  if (tab === "codex-plugins") {
    return { section: "plugins", applicationView: "codex" };
  }
  return { section: "applications", applicationView: "all" };
}

export function resolveHubTalentView(search: string): HubTalentView {
  const talent = new URLSearchParams(search).get("talent");
  if (
    talent === "cloud" ||
    talent === "experts" ||
    talent === "teams" ||
    talent === "remote"
  ) {
    return talent;
  }
  return "roles";
}
