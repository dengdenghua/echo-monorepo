import {
  BookUserIcon,
  BotIcon,
  Building2Icon,
  HardDriveIcon,
  HashIcon,
  LinkIcon,
  NetworkIcon,
  PlusCircleIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { SidebarCollapseButton } from "@/components/workspace/sidebar-collapse-button";
import type { Organization } from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { cn } from "@/lib/utils";

export type OrgHubView =
  | "org"
  | "invites"
  | "create-join"
  | "agents"
  | "teams";

export type OrgSection =
  | "all"
  | "departments"
  | "members"
  | "channels"
  | "drive"
  | "invites"
  | "audit";

const QUICK_VIEWS = [
  {
    id: "invites",
    icon: UserPlusIcon,
    badgeClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    labelKey: "invites",
  },
  {
    id: "create-join",
    icon: PlusCircleIcon,
    badgeClass: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    labelKey: "createOrJoin",
  },
  {
    id: "agents",
    icon: BotIcon,
    badgeClass: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
    labelKey: "aiMembers",
  },
  {
    id: "teams",
    icon: UsersIcon,
    badgeClass: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    labelKey: "teams",
  },
] as const;

const ORG_SUB_ITEMS = [
  {
    id: "departments",
    icon: NetworkIcon,
    labelKey: "orgStructure",
  },
  {
    id: "members",
    icon: UsersIcon,
    labelKey: "members",
  },
  {
    id: "channels",
    icon: HashIcon,
    labelKey: "channels",
  },
  {
    id: "drive",
    icon: HardDriveIcon,
    labelKey: "orgDrive",
  },
  {
    id: "invites",
    icon: LinkIcon,
    labelKey: "orgInvites",
  },
  {
    id: "audit",
    icon: ShieldCheckIcon,
    labelKey: "auditLog",
  },
] as const;

export function OrgDirectorySidebar({
  organizations,
  selectedOrgId,
  activeView,
  orgSection,
  copy,
  refreshing,
  onRefresh,
  onSelectView,
  onSelectOrg,
  onSelectOverview,
  onCollapse,
}: {
  organizations: Organization[];
  selectedOrgId: string;
  activeView: OrgHubView;
  orgSection: OrgSection;
  copy: OrgCopy;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectView: (view: OrgHubView) => void;
  onSelectOrg: (orgId: string, section?: OrgSection) => void;
  onSelectOverview?: () => void;
  onCollapse?: () => void;
}) {
  return (
    <aside
      data-testid="org-directory-sidebar"
      aria-label={copy.directory}
      className="flex w-full shrink-0 flex-col border-b border-border bg-muted/20 md:h-full md:w-64 md:overflow-y-auto md:border-b-0 md:border-r"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <BookUserIcon className="size-4" />
          </span>
          <span className="truncate text-sm font-semibold">{copy.hubTitle}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={refreshing}
            aria-label={copy.refresh}
            onClick={onRefresh}
          >
            <RefreshCwIcon
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </Button>
          {onCollapse ? (
            <SidebarCollapseButton
              open
              onToggle={onCollapse}
              testId="org-sidebar-collapse"
            />
          ) : null}
        </div>
      </div>

      <div className="space-y-0.5 p-2">
        {QUICK_VIEWS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectView(item.id)}
              className={cn(
                "flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "bg-background text-foreground shadow-xs"
                  : "text-foreground/85 hover:bg-muted",
              )}
            >
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-md",
                  item.badgeClass,
                )}
              >
                <Icon className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {copy[item.labelKey]}
              </span>
            </button>
          );
        })}
      </div>

      {organizations.length === 0 && (
        <>
          <div className="mx-3 my-1 border-t border-border" />
          <div className="space-y-1 p-2 pb-4">
            <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
              {copy.myOrganizations}
            </div>
            <button
              type="button"
              aria-current={activeView === "org" ? "page" : undefined}
              onClick={() => onSelectOverview?.()}
              className={cn(
                "flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                activeView === "org"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-foreground/85 hover:bg-muted",
              )}
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/12 text-primary">
                <Building2Icon className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">{copy.overview}</span>
            </button>
          </div>
        </>
      )}

      {organizations.length > 0 && (
        <>
          <div className="mx-3 my-1 border-t border-border" />
          <nav aria-label={copy.title} className="space-y-1 p-2 pb-4">
            <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
              {copy.myOrganizations}
            </div>
            {organizations.map((org) => {
              const isSelected = activeView === "org" && org.id === selectedOrgId;
              const initial = org.name.trim().slice(0, 1).toUpperCase() || "O";
              return (
                <div key={org.id} className="space-y-0.5">
                  <div
                    className={cn(
                      "flex items-center gap-1 rounded-lg px-1.5 py-1 transition-colors",
                      isSelected ? "bg-background shadow-xs" : "hover:bg-muted",
                    )}
                  >
                    <button
                      type="button"
                      aria-current={isSelected ? "page" : undefined}
                      onClick={() => onSelectOrg(org.id, "all")}
                      className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/12 text-xs font-semibold text-primary">
                        {initial}
                      </span>
                      <span className="min-w-0 flex-1 break-words">
                        {org.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectOrg(org.id, "all")}
                      className="shrink-0 rounded px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {copy.manage}
                    </button>
                  </div>

                  {isSelected && (
                    <div className="ml-4 space-y-0.5 border-l border-border pl-2.5">
                      {ORG_SUB_ITEMS.map((sub) => {
                        const SubIcon = sub.icon;
                        const activeSub = orgSection === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            aria-pressed={activeSub}
                            onClick={() => onSelectOrg(org.id, sub.id)}
                            className={cn(
                              "flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              activeSub
                                ? "bg-muted font-medium text-foreground"
                                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                            )}
                          >
                            <SubIcon className="size-3.5 shrink-0" />
                            <span className="truncate">
                              {copy[sub.labelKey]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </>
      )}
    </aside>
  );
}
