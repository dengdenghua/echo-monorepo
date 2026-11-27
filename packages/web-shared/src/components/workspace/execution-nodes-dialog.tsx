import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceDialogsCopy } from "@/core/i18n/locales/workspace-dialogs";
import {
  executionRequest,
  downloadNodeArtifact,
  type ExecutionNode,
  type NodeTask,
  type EngineInvocation,
} from "@/core/workspace/execution-nodes";
import type { Workspace } from "@/core/workspace/api";

export function ExecutionNodesDialog({
  open,
  onOpenChange,
  spaces,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  spaces: Workspace[];
}) {
  const { locale } = useI18n();
  const copy = workspaceDialogsCopy(locale).executionNodes;
  const [workspace, setWorkspace] = useState("");
  const [nodes, setNodes] = useState<ExecutionNode[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [role, setRole] = useState("");
  const [goal, setGoal] = useState("");
  const [tasks, setTasks] = useState<NodeTask[]>([]);
  const [invocations, setInvocations] = useState<EngineInvocation[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const roles = nodes
    .filter((n) => selected.includes(n.node_id))
    .reduce<
      string[]
    >((all, node, index) => (index === 0 ? node.roles : all.filter((r) => node.roles.includes(r))), []);
  const statuses = copy.statuses;
  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const data = await executionRequest<{ tasks: NodeTask[] }>("/tasks");
        if (active) setTasks(data.tasks);
        const history = await executionRequest<{
          invocations: EngineInvocation[];
        }>("/invocations");
        if (active) setInvocations(history.invocations);
      } catch (e) {
        if (active) setError(String(e));
      }
      if (active) timer = setTimeout(() => void refresh(), 3000);
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open]);
  useEffect(() => {
    if (!open || !workspace) return;
    let active = true;
    setNodes([]);
    setSelected([]);
    setRole("");
    setError("");
    void executionRequest<{ nodes: ExecutionNode[] }>(
      `/nodes?workspace_id=${encodeURIComponent(workspace)}`,
    )
      .then((data) => {
        if (active) setNodes(data.nodes);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [open, workspace]);
  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {copy.title}
          </DialogTitle>
          <DialogDescription>{copy.subtitle}</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{copy.scopeNote}</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        <label className="text-sm">
          {copy.sharedProjectLabel}
          <select
            aria-label={copy.sharedProjectLabel}
            className="w-full rounded border bg-background p-2"
            value={workspace}
            disabled={busy}
            onChange={(e) => {
              setWorkspace(e.target.value);
              setRequestId(crypto.randomUUID());
            }}
          >
            <option value="">{copy.chooseProject}</option>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {workspace && nodes.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {copy.noDeviceForProject}
          </p>
        )}
        {nodes.map((node) => (
          <label key={node.node_id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={busy}
              checked={selected.includes(node.node_id)}
              onChange={(e) => {
                setSelected((old) =>
                  e.target.checked
                    ? [...old, node.node_id]
                    : old.filter((id) => id !== node.node_id),
                );
                setRole("");
                setRequestId(crypto.randomUUID());
              }}
            />
            {node.label} ·{" "}
            {node.online ? copy.online : copy.offlineQueueAvailable}
          </label>
        ))}
        <label className="text-sm">
          {copy.roleLabel}
          <select
            className="w-full rounded border bg-background p-2"
            value={role}
            disabled={busy}
            onChange={(e) => {
              setRole(e.target.value);
              setRequestId(crypto.randomUUID());
            }}
          >
            <option value="">
              {copy.chooseAvailableRole}
            </option>
            {roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <textarea
          aria-label={copy.taskInstructionsLabel}
          className="min-h-24 rounded border bg-background p-2 text-sm"
          value={goal}
          disabled={busy}
          placeholder={copy.taskInstructionsPlaceholder}
          onChange={(e) => {
            setGoal(e.target.value);
            setRequestId(crypto.randomUUID());
          }}
        />
        <Button
          disabled={
            busy || !workspace || !role || !goal.trim() || !selected.length
          }
          onClick={() =>
            void act(async () => {
              const task = await executionRequest<NodeTask>("/tasks", {
                request_id: requestId,
                workspace_id: workspace,
                node_ids: selected,
                role,
                goal,
              });
              setTasks((old) => [
                task,
                ...old.filter((t) => t.run_id !== task.run_id),
              ]);
              setGoal("");
              setRequestId(crypto.randomUUID());
              setNotice(copy.taskSavedNote);
            })
          }
        >
          {copy.submitBackgroundTask}
        </Button>
        {tasks
          .filter((t) => !workspace || t.input.workspace_id === workspace)
          .map((task) => (
            <div
              className="space-y-2 rounded border p-3 text-sm"
              key={task.run_id}
            >
              <div className="font-medium">{task.input.goal}</div>
              {task.input.input_snapshot && (
                <p className="text-xs text-muted-foreground">
                  {copy.pinnedFiles(task.input.input_snapshot.file_count)}
                  {task.input.input_snapshot.skipped_count > 0 &&
                    copy.excludedEntries(
                      task.input.input_snapshot.skipped_count,
                    )}
                </p>
              )}
              <p>
                {statuses[task.status] || task.status} ·{" "}
                {copy.attempts} {task.attempt}
                {task.lease_owner ? ` · ${task.lease_owner.split(":")[0]}` : ""}
              </p>
              {task.error && <p className="text-destructive">{task.error}</p>}
              {task.result?.output && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                  {task.result.output}
                </pre>
              )}
              <div className="flex flex-wrap gap-2">
                {!["completed", "failed", "cancelled"].includes(
                  task.status,
                ) && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const updated = await executionRequest<NodeTask>(
                            `/tasks/${task.run_id}/actions`,
                            {
                              action:
                                task.status === "waiting" ? "resume" : "pause",
                            },
                          );
                          setTasks((old) =>
                            old.map((t) =>
                              t.run_id === task.run_id ? updated : t,
                            ),
                          );
                        })
                      }
                    >
                      {task.status === "waiting" ? copy.resume : copy.pause}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const updated = await executionRequest<NodeTask>(
                            `/tasks/${task.run_id}/actions`,
                            { action: "cancel" },
                          );
                          setTasks((old) =>
                            old.map((t) =>
                              t.run_id === task.run_id ? updated : t,
                            ),
                          );
                        })
                      }
                    >
                      {copy.cancelTask}
                    </Button>
                  </>
                )}
                {task.result?.artifacts.map((artifact, i) => (
                  <Button
                    key={artifact.path}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void act(() =>
                        downloadNodeArtifact(task.run_id, i, artifact.path),
                      )
                    }
                  >
                    {copy.download} {artifact.path}
                  </Button>
                ))}
                {!!task.result?.artifacts.length && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await executionRequest(
                          `/tasks/${task.run_id}/actions`,
                          { action: "apply" },
                        );
                        setNotice(copy.deliveryApplied);
                      })
                    }
                  >
                    {copy.applyDeliveryToProject}
                  </Button>
                )}
              </div>
            </div>
          ))}
        <details className="rounded border p-3 text-sm">
          <summary className="cursor-pointer">
            {copy.engineHistoryTitle} (
            {invocations.length})
          </summary>
          <p className="my-2 text-xs text-muted-foreground">
            {copy.engineHistoryDesc}
          </p>
          {invocations.map((run) => (
            <div key={run.run_id} className="my-2 border-t pt-2">
              <p>{run.input.goal}</p>
              <p className="text-xs text-muted-foreground">
                {run.input.engine} · {run.input.device_id} ·{" "}
                {run.status === "completed"
                  ? copy.finished
                  : statuses[run.status] || run.status}
              </p>
              {run.error && <p className="text-destructive">{run.error}</p>}
              {run.status === "running" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const updated = await executionRequest<EngineInvocation>(
                        `/invocations/${run.run_id}/cancel`,
                        {},
                      );
                      setInvocations((old) =>
                        old.map((item) =>
                          item.run_id === run.run_id ? updated : item,
                        ),
                      );
                    })
                  }
                >
                  {copy.stopExecution}
                </Button>
              )}
            </div>
          ))}
        </details>
      </DialogContent>
    </Dialog>
  );
}
