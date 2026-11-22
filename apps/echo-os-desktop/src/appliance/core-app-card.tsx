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
    <article className="flex flex-col gap-3 rounded-2xl bg-card/80 p-4 text-foreground">
      <div className="flex items-start gap-3">
        <EchoEntityIcon
          id={app.id}
          name={app.name}
          iconKey={app.icon}
          kind="app"
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{app.name}</h3>
          <p className="text-xs text-muted-foreground">系统内置 · 已安装</p>
          <p className="text-xs text-muted-foreground">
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
      <p className="flex-1 text-sm text-muted-foreground">{app.description}</p>
      <div className="flex flex-wrap justify-end gap-2 text-xs">
        {workbench && (
          <button
            className="rounded-full border px-3 py-2"
            aria-pressed={pinned}
            onClick={() => setModuleEnabled(app.moduleId, !pinned, agentId)}
          >
            {pinned ? "从侧栏移除" : "添加到侧栏"}
          </button>
        )}
        {standalone && onOpen && (
          <button
            className="rounded-full border px-3 py-2"
            onClick={() => onOpen(app.workspaceRoute)}
          >
            独立窗口打开
          </button>
        )}
        {workbench && (
          <button
            className="rounded-full bg-primary px-3 py-2 text-primary-foreground"
            onClick={openWorkbench}
          >
            在工作台中打开
          </button>
        )}
      </div>
    </article>
  );
}
