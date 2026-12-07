import { useLocation, useNavigate } from "react-router-dom";
import { useActiveAgentId } from "@/core/agents/active";
import {
  setModuleEnabled,
  useUserEnabledModuleIds,
} from "@/core/modules/enabled-modules";
import {
  supportsPresentation,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";

/** System apps share their identity and sidebar preference with the workbench. */
export function CoreAppCard({
  app,
  onOpen,
  onOpenWorkbench,
}: {
  app: WorkbenchBuiltinApp;
  onOpen?: (route: string) => void;
  onOpenWorkbench?: (route: string) => void;
}) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const standalone = supportsPresentation(app, "standalone");
  const workbench = supportsPresentation(app, "workbench");
  const openWorkbench = () =>
    onOpenWorkbench
      ? onOpenWorkbench(app.workspaceRoute)
      : navigate(preserveWorkbenchPresentation(app.workspaceRoute, search));
  const agentId = useActiveAgentId() ?? "general";
  const pinned = useUserEnabledModuleIds(agentId).includes(app.moduleId);
  return (
    <article className="flex flex-col gap-3 rounded-[18px] bg-card/72 p-4 text-foreground shadow-[0_1px_0_rgba(255,255,255,.9),0_10px_30px_rgba(51,65,85,.07)] transition hover:-translate-y-0.5 hover:bg-card/86 hover:shadow-[0_16px_36px_rgba(51,65,85,.12)]">
      <div className="flex items-start gap-3">
        <EchoEntityIcon
          id={app.id}
          name={app.name}
          iconKey={app.icon}
          kind="app"
          size="xl"
        />
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-foreground">
              {app.name}
            </h3>
            <span className="shrink-0 rounded-full bg-core/10 px-2 py-0.5 text-[11px] font-medium text-core">
              系统内置
            </span>
          </div>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
            已安装 ·{" "}
            {standalone && workbench
              ? "独立窗口 · 工作台内嵌"
              : standalone
                ? "独立窗口"
                : workbench
                  ? "工作台内嵌"
                  : "未声明呈现方式"}
          </p>
        </div>
      </div>
      <p className="line-clamp-2 flex-1 text-[12px] leading-5 text-muted-foreground">
        {app.description}
      </p>
      <div className="mt-auto flex flex-wrap items-center justify-end gap-1.5 pt-1 text-[12px]">
        {workbench && (
          <button
            className="whitespace-nowrap rounded-full border border-border/80 bg-background/65 px-3 py-1.5 font-medium text-foreground transition hover:bg-muted"
            aria-pressed={pinned}
            onClick={() => setModuleEnabled(app.moduleId, !pinned, agentId)}
          >
            {pinned ? "从侧栏移除" : "添加到侧栏"}
          </button>
        )}
        {standalone && onOpen && (
          <button
            className="whitespace-nowrap rounded-full border border-border/80 bg-background/65 px-3 py-1.5 font-medium text-foreground transition hover:bg-muted"
            onClick={() => onOpen(app.workspaceRoute)}
          >
            独立窗口打开
          </button>
        )}
        {workbench && (
          <button
            className="whitespace-nowrap rounded-full bg-primary px-3 py-1.5 font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
            onClick={openWorkbench}
          >
            在工作台中打开
          </button>
        )}
      </div>
    </article>
  );
}
