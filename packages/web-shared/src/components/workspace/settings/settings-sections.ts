export const SETTINGS_SECTIONS = [
  "account",
  "subscription",
  "appearance",
  "conversation",
  "models",
  "hotspot",
  "memory",
  "notification",
  "coding",
  "tools",
  "computerControl",
  "privacy",
  "observability",
  "about",
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export type ComputerControlSubTab = "browser" | "desktop" | "security";

const SETTINGS_SECTION_BY_NAME: ReadonlyMap<string, SettingsSection> = new Map(
  SETTINGS_SECTIONS.map((item) => [item, item]),
);

const LEGACY_SETTINGS_SECTIONS: Record<string, SettingsSection> = {
  mcp: "tools",
  session: "privacy",
  conversation: "conversation",
  personalSpace: "privacy",
  automation: "computerControl",
  browserAutomation: "computerControl",
  desktopAutomation: "computerControl",
  automationSecurity: "computerControl",
  sandbox: "computerControl",
  modelSharing: "hotspot",
  sharing: "hotspot",
};

export function resolveComputerControlSubTab(
  section?: string,
): ComputerControlSubTab {
  if (section === "desktopAutomation") return "desktop";
  if (section === "automationSecurity" || section === "sandbox") {
    return "security";
  }
  return "browser";
}

/** Resolve public and legacy destinations without loading the dialog bundle. */
export function normalizeSettingsSection(section?: string): SettingsSection {
  if (section) {
    const exact = SETTINGS_SECTION_BY_NAME.get(section);
    if (exact) return exact;
    const legacy = LEGACY_SETTINGS_SECTIONS[section];
    if (legacy) return legacy;
  }
  return "appearance";
}
