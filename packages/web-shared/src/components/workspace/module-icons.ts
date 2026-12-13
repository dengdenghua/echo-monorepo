import {
  AppWindowIcon,
  BookOpenIcon,
  CompassIcon,
  DatabaseIcon,
  FileImageIcon,
  FileTextIcon,
  FilmIcon,
  HardDriveIcon,
  MailIcon,
  SquareKanbanIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import type { ComponentType, SVGProps } from "react";

import type { WorkbenchBuiltinIcon } from "@/core/workbench/apps";
import {
  RailAssistantIcon,
  RailAutomationIcon,
  RailHubIcon,
  RailKnowledgeIcon,
} from "./rail-icons";

// One icon per workbench app wherever it is drawn: the sidebar, the phone
// drawer, HUB 应用, the browser home and the desktop launcher. Each surface
// used to keep its own map, so 设计画布 was a workflow, a palette or a photo
// depending on where you looked, and the launcher drew two apps per glyph.
export const WORKBENCH_APP_ICONS = {
  database: DatabaseIcon,
  projects: SquareKanbanIcon,
  design: WorkflowIcon,
  narrative: BookOpenIcon,
  community: CompassIcon,
  mail: MailIcon,
} satisfies Record<WorkbenchBuiltinIcon, LucideIcon>;

// Icons live here rather than in the catalog so `core/modules` stays free of
// component imports (it is pure data + logic, unit-tested without React).
// The desktop sidebar and the phone drawer draw the same module the same way.
export const MODULE_ICONS: Record<
  string,
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  hr: RailHubIcon,
  assistant: RailAssistantIcon,
  intelligence: RailAutomationIcon,
  projects: WORKBENCH_APP_ICONS.projects,
  design: WORKBENCH_APP_ICONS.design,
  narrative: WORKBENCH_APP_ICONS.narrative,
  community: WORKBENCH_APP_ICONS.community,
  mail: WORKBENCH_APP_ICONS.mail,
  "local-database": WORKBENCH_APP_ICONS.database,
  knowledge: RailKnowledgeIcon,
  "library.apps": AppWindowIcon,
  "library.docs": FileTextIcon,
  "library.images": FileImageIcon,
  "library.videos": FilmIcon,
  "library.computer": HardDriveIcon,
};

/** Subtle tinted badge classes for dock / app shortcut rows (light & dark safe). */
export const DOCK_ICON_TONES: Record<string, string> = {
  "local-knowledge":
    "bg-amber-500/12 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/25",
  knowledge:
    "bg-amber-500/12 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/25",
  observability:
    "bg-sky-500/12 text-sky-700 ring-1 ring-inset ring-sky-500/20 dark:bg-sky-400/15 dark:text-sky-300 dark:ring-sky-400/25",
  "wb:mail":
    "bg-blue-500/12 text-blue-700 ring-1 ring-inset ring-blue-500/20 dark:bg-blue-400/15 dark:text-blue-300 dark:ring-blue-400/25",
  mail: "bg-blue-500/12 text-blue-700 ring-1 ring-inset ring-blue-500/20 dark:bg-blue-400/15 dark:text-blue-300 dark:ring-blue-400/25",
  "wb:community":
    "bg-teal-500/12 text-teal-700 ring-1 ring-inset ring-teal-500/20 dark:bg-teal-400/15 dark:text-teal-300 dark:ring-teal-400/25",
  community:
    "bg-teal-500/12 text-teal-700 ring-1 ring-inset ring-teal-500/20 dark:bg-teal-400/15 dark:text-teal-300 dark:ring-teal-400/25",
  "wb:projects":
    "bg-indigo-500/12 text-indigo-700 ring-1 ring-inset ring-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-300 dark:ring-indigo-400/25",
  projects:
    "bg-indigo-500/12 text-indigo-700 ring-1 ring-inset ring-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-300 dark:ring-indigo-400/25",
  "wb:design":
    "bg-rose-500/12 text-rose-700 ring-1 ring-inset ring-rose-500/20 dark:bg-rose-400/15 dark:text-rose-300 dark:ring-rose-400/25",
  design:
    "bg-rose-500/12 text-rose-700 ring-1 ring-inset ring-rose-500/20 dark:bg-rose-400/15 dark:text-rose-300 dark:ring-rose-400/25",
  "wb:narrative":
    "bg-orange-500/12 text-orange-700 ring-1 ring-inset ring-orange-500/20 dark:bg-orange-400/15 dark:text-orange-300 dark:ring-orange-400/25",
  narrative:
    "bg-orange-500/12 text-orange-700 ring-1 ring-inset ring-orange-500/20 dark:bg-orange-400/15 dark:text-orange-300 dark:ring-orange-400/25",
  "wb:intelligence":
    "bg-amber-500/12 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/25",
  automation:
    "bg-amber-500/12 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/25",
  intelligence:
    "bg-amber-500/12 text-amber-700 ring-1 ring-inset ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300 dark:ring-amber-400/25",
};

const DEFAULT_DOCK_ICON_TONE =
  "bg-foreground/[0.06] text-foreground/80 ring-1 ring-inset ring-foreground/10";

export function getDockIconTone(id: string): string {
  return DOCK_ICON_TONES[id] ?? DEFAULT_DOCK_ICON_TONE;
}
