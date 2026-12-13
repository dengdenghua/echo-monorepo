import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2Icon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";

import { OrgAgentsWorkspace } from "@/components/organizations/org-agents-workspace";
import {
  OrgDirectorySidebar,
  type OrgHubView,
  type OrgSection,
} from "@/components/organizations/org-directory-sidebar";
import {
  OrgCreateJoinPanel,
  OrgInvitesPanel,
  OrgTeamsDirectoryPanel,
} from "@/components/organizations/org-hub-panels";
import { OrganizationDetail } from "@/components/organizations/organization-detail";
import {
  orgError,
  useOrgAction,
} from "@/components/organizations/use-org-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarCollapseButton } from "@/components/workspace/sidebar-collapse-button";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";
import { useCollapsibleSidebar } from "@/hooks/use-collapsible-sidebar";
import {
  createOrganization,
  listOrganizations,
} from "@/core/organizations/api";
import { ORG_COPY, type OrgCopy } from "@/core/organizations/copy";
import { organizationActor } from "@/core/organizations/permissions";
import { useAuth } from "@/providers/AuthProvider";

function parseHubViewParam(searchParams: URLSearchParams): OrgHubView | null {
  const rawView = searchParams.get("view")?.trim();
  if (
    rawView === "org" ||
    rawView === "invites" ||
    rawView === "create-join" ||
    rawView === "agents" ||
    rawView === "teams"
  ) {
    return rawView;
  }
  const rawTab = searchParams.get("tab")?.trim();
  if (rawTab === "agents" || rawTab === "enterprise") return "agents";
  if (rawView === "remote" || searchParams.get("talent") === "remote") {
    return "agents";
  }
  return null;
}

function OrganizationWorkspace({
  actor,
  copy,
}: {
  actor: string;
  copy: OrgCopy;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useQuery({
    queryKey: ["organizations", actor],
    queryFn: ({ signal }) => listOrganizations(signal),
    retry: false,
  });
  const action = useOrgAction(copy, () => query.refetch());
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const {
    open: sidebarOpen,
    setOpen: setSidebarOpen,
    toggle: toggleSidebar,
    isNarrow,
  } = useCollapsibleSidebar("echo:org-sidebar-open.v1", {
    listenShortcut: true,
    collapseBelowPx: 1024,
  });
  const [view, setView] = useState<OrgHubView>(
    () => parseHubViewParam(searchParams) ?? "org",
  );
  const [section, setSection] = useState<OrgSection>("all");

  useEffect(() => {
    setView(parseHubViewParam(searchParams) ?? "org");
  }, [searchParams]);

  const remoteRequested =
    searchParams.get("remote") === "1" ||
    searchParams.get("view") === "remote" ||
    searchParams.get("talent") === "remote";

  const syncViewSearchParams = (nextView: OrgHubView) => {
    const next = new URLSearchParams(searchParams);
    if (nextView === "org") {
      next.delete("view");
    } else {
      next.set("view", nextView);
    }
    next.delete("tab");
    next.delete("remote");
    next.delete("talent");
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  };

  const clearRemoteParam = () => {
    if (
      !searchParams.has("remote") &&
      searchParams.get("view") !== "remote" &&
      searchParams.get("talent") !== "remote"
    ) {
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.set("view", "agents");
    next.delete("remote");
    next.delete("talent");
    next.delete("tab");
    setSearchParams(next, { replace: true });
  };

  const organizations = query.data ?? [];
  const organization =
    organizations.find((entry) => entry.id === selected) ?? organizations[0];

  return (
    <WorkspaceContainer
      mobileNavigation
      className="h-full min-h-0 px-0 pb-0 md:px-0"
    >
      <WorkspaceBody className="items-stretch overflow-hidden pt-0">
        <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {sidebarOpen && isNarrow ? (
            <div
              aria-hidden="true"
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-black/30 lg:hidden"
            />
          ) : null}
          {sidebarOpen ? (
            <OrgDirectorySidebar
              organizations={organizations}
              selectedOrgId={organization?.id ?? ""}
              activeView={view}
              orgSection={section}
              copy={copy}
              refreshing={query.isFetching || action.busy}
              className={
                isNarrow
                  ? "fixed inset-y-0 left-0 z-40 h-full w-64 overflow-y-auto border-r bg-background shadow-lg"
                  : undefined
              }
              onRefresh={() => void query.refetch()}
              onCollapse={toggleSidebar}
              onSelectView={(nextView) => {
                setView(nextView);
                syncViewSearchParams(nextView);
                if (isNarrow) setSidebarOpen(false);
              }}
              onSelectOrg={(orgId, nextSection = "all") => {
                setSelected(orgId);
                setView("org");
                setSection(nextSection);
                syncViewSearchParams("org");
                if (isNarrow) setSidebarOpen(false);
              }}
              onSelectOverview={() => {
                setView("org");
                setSection("all");
                syncViewSearchParams("org");
                if (isNarrow) setSidebarOpen(false);
              }}
            />
          ) : null}

          <div className="min-h-0 min-w-0 flex-1 p-4 sm:p-6 md:overflow-y-auto">
            {!sidebarOpen ? (
              <div className="mx-auto mb-3 flex w-full max-w-5xl items-center">
                <SidebarCollapseButton
                  open={false}
                  onToggle={toggleSidebar}
                  testId="org-sidebar-expand"
                />
              </div>
            ) : null}
            <div className="mx-auto w-full max-w-5xl space-y-5 pb-8">
              {view === "invites" && (
                <OrgInvitesPanel actor={actor} copy={copy} />
              )}

              {view === "create-join" && (
                <OrgCreateJoinPanel
                  actor={actor}
                  copy={copy}
                  onOrgCreated={(created) => {
                    setSelected(created.id);
                    setView("org");
                    setSection("all");
                    syncViewSearchParams("org");
                    void query.refetch();
                  }}
                />
              )}

              {view === "agents" && (
                <OrgAgentsWorkspace
                  copy={copy}
                  initialRemoteOpen={remoteRequested}
                  onRemoteClose={clearRemoteParam}
                />
              )}

              {view === "teams" && (
                <OrgTeamsDirectoryPanel actor={actor} copy={copy} />
              )}

              {view === "org" && (
                <>
                  <header>
                    <h1 className="text-2xl font-semibold">{copy.title}</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {copy.intro}
                    </p>
                  </header>

                  {!!actor ? (
                    <form
                      className="workspace-panel flex flex-wrap items-end gap-3 rounded-xl px-5 py-4"
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (!name.trim() || action.busy) return;
                        void action.run(async () => {
                          const created = await createOrganization(
                            name.trim(),
                            actor,
                          );
                          setSelected(created.id);
                          setSection("all");
                          setName("");
                        });
                      }}
                    >
                      <label className="min-w-0 max-w-sm flex-1 space-y-1.5 text-sm">
                        <span className="block font-medium">{copy.name}</span>
                        <Input
                          required
                          maxLength={256}
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                        />
                      </label>
                      <Button disabled={!name.trim() || action.busy}>
                        {copy.create}
                      </Button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
                      <span>{copy.signedIn}</span>
                      <Button asChild size="sm" variant="outline">
                        <Link to="/login">{copy.signInAction}</Link>
                      </Button>
                    </div>
                  )}

                  {action.error && (
                    <p role="alert" className="text-destructive">
                      {action.error}
                    </p>
                  )}

                  {query.isPending && <p role="status">{copy.loading}</p>}

                  {query.error && (
                    <div role="alert" className="space-y-2">
                      <p>{orgError(query.error, copy)}</p>
                      <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                      >
                        {copy.retry}
                      </Button>
                    </div>
                  )}

                  {query.data && !query.error && !organizations.length && (
                    <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/15 px-6 py-8 text-center">
                      <div className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                        <Building2Icon className="size-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">{copy.empty}</p>
                        {!!actor && (
                          <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                            {copy.emptyHint}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <Button asChild size="sm" variant="outline">
                          <Link
                            to={preserveWorkbenchPresentation(
                              "/workspace/organizations?view=agents",
                              searchParams.toString(),
                            )}
                          >
                            {copy.aiMembers}
                          </Link>
                        </Button>
                        <Button asChild size="sm" variant="ghost">
                          <Link
                            to={preserveWorkbenchPresentation(
                              "/workspace/organizations?view=create-join",
                              searchParams.toString(),
                            )}
                          >
                            {copy.createOrJoin}
                          </Link>
                        </Button>
                      </div>
                    </div>
                  )}

                  {query.data &&
                    !query.error &&
                    !!organizations.length &&
                    organization && (
                      <OrganizationDetail
                        key={`${actor}:${organization.id}`}
                        organization={organization}
                        actor={actor}
                        copy={copy}
                        section={section}
                        onSectionChange={setSection}
                        reloadOrganizations={() => query.refetch()}
                      />
                    )}
                </>
              )}
            </div>
          </div>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}

export default function OrganizationsPage() {
  const { user, isAuthenticated, authStatus, isLoading } = useAuth();
  const { locale } = useI18n();
  const copy = ORG_COPY[locale];
  const actor = organizationActor(
    user,
    isAuthenticated && authStatus?.enabled === true,
  );
  if (isLoading) return <p role="status">{copy.loading}</p>;
  // Remount every account scope: discard drafts, confirmations and late mutation results.
  return (
    <OrganizationWorkspace
      key={`${user?.actor_id || user?.user_id || "local"}:${actor}`}
      actor={actor}
      copy={copy}
    />
  );
}
