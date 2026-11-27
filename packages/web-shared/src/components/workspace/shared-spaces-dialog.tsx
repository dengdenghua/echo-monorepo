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
import { listWorkspaces, type Workspace } from "@/core/workspace/api";
import {
  attachSharedSpace,
  detachSharedSpace,
  listSharedSpaces,
  syncSharedSpace,
  type SharedSpace,
  type SyncPreview,
} from "@/core/workspace/shared-spaces";
import { MountPointDialog } from "./mount-point-dialog";
import { ExecutionNodesDialog } from "./execution-nodes-dialog";

export function SharedSpacesDialog({
  threadId,
  open,
  onOpenChange,
}: {
  threadId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale } = useI18n();
  const copy = workspaceDialogsCopy(locale).sharedSpaces;
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [available, setAvailable] = useState<Workspace[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mount, setMount] = useState(false);
  const [executionOpen, setExecutionOpen] = useState(false);
  const [preview, setPreview] = useState<{
    id: string;
    plan: SyncPreview;
  } | null>(null);
  const refresh = async () => {
    const [attached, all] = await Promise.all([
      listSharedSpaces(threadId),
      listWorkspaces(),
    ]);
    setSpaces(attached.spaces);
    setAvailable(all);
  };
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPreview(null);
    setError("");
    setSpaces([]);
    setAvailable([]);
    setBusy(true);
    void Promise.all([listSharedSpaces(threadId), listWorkspaces()])
      .then(([attached, all]) => {
        if (!cancelled) {
          setSpaces(attached.spaces);
          setAvailable(all);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, threadId]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) onOpenChange(value);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {copy.title}
            </DialogTitle>
            <DialogDescription>{copy.subtitle}</DialogDescription>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">{copy.runtimeNote}</p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {spaces.map((space) => (
            <div key={space.id} className="space-y-2 rounded-md border p-3">
              <div className="text-sm font-medium">{space.name}</div>
              <div className="break-all text-xs text-muted-foreground">
                {space.path || space.detail}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !space.ready}
                  onClick={() =>
                    void run(async () => {
                      setPreview({
                        id: space.id,
                        plan: await syncSharedSpace(threadId, space.id),
                      });
                    })
                  }
                >
                  {copy.previewSync}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await detachSharedSpace(threadId, space.id);
                      setPreview(null);
                      await refresh();
                    })
                  }
                >
                  {copy.detach}
                </Button>
              </div>
            </div>
          ))}
          {preview && (
            <div className="space-y-2 rounded-md border p-3" aria-live="polite">
              <p className="text-sm">
                {preview.plan.applied
                  ? copy.syncCompleted
                  : copy.pendingChanges}
              </p>
              <p className="break-all text-xs text-muted-foreground">
                {preview.plan.local_path} ↔ {preview.plan.shared_path}
              </p>
              <ul className="max-h-40 overflow-y-auto text-xs">
                {preview.plan.actions.map((item) => (
                  <li key={item.path}>
                    {item.direction === "push"
                      ? copy.localToShared
                      : copy.sharedToLocal}
                    : {item.path}
                  </li>
                ))}
                {preview.plan.conflicts.map((path) => (
                  <li key={path} className="text-warning">
                    {copy.conflictPreserved}: {path}
                  </li>
                ))}
              </ul>
              {preview.plan.actions.length === 0 && (
                <p className="text-xs">{copy.noEligibleChanges}</p>
              )}
              {preview.plan.skipped.length > 0 && (
                <details className="text-xs">
                  <summary>
                    {copy.excludedSummaryTitle} (
                    {preview.plan.skipped.length})
                  </summary>
                  {preview.plan.skipped.map((path) => (
                    <div key={path}>{path}</div>
                  ))}
                </details>
              )}
              {!preview.plan.applied && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setPreview({
                        id: preview.id,
                        plan: await syncSharedSpace(
                          threadId,
                          preview.id,
                          preview.plan.token,
                        ),
                      });
                    })
                  }
                >
                  {copy.syncNonConflicting}
                </Button>
              )}
            </div>
          )}
          <label className="space-y-1 text-sm">
            {copy.attachSharedSpace}
            <select
              className="w-full rounded-md border bg-background p-2"
              value=""
              disabled={busy}
              onChange={(e) => {
                const id = e.target.value;
                if (id)
                  void run(async () => {
                    await attachSharedSpace(threadId, id);
                    setPreview(null);
                    await refresh();
                  });
              }}
            >
              <option value="">
                {copy.chooseConnectedDirectory}
              </option>
              {available
                .filter((ws) => !spaces.some((item) => item.id === ws.id))
                .map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
            </select>
          </label>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => setMount(true)}
          >
            {copy.connectSharedDirectory}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setExecutionOpen(true)}>
            {copy.runTaskOnAnotherDevice}
          </Button>
        </DialogContent>
      </Dialog>
      <MountPointDialog
        open={mount}
        onOpenChange={setMount}
        defaultMountType="local"
        onCreated={() => void run(refresh)}
      />
      <ExecutionNodesDialog open={executionOpen} onOpenChange={setExecutionOpen} spaces={available} />
    </>
  );
}
