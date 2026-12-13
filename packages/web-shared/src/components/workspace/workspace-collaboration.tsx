import {
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/core/i18n/hooks";
import {
  listLeases,
  listMembers,
  releaseLease,
  type Workspace,
  type FileLease,
} from "@/core/workspace/api";
import {
  editedText,
  leaseExpiry,
  listFiles,
  readText,
  writeText,
} from "@/core/workspace/files";
import { WorkspaceMembersPanel } from "./workspace-members-panel";
import { FileLeaseIndicator } from "./file-lease-indicator";
import { subscribeWorkspaceFileUpdates } from "./workspace-file-updates-api";
import { workspaceFilesCopy } from "./workspace-files-copy";

type FolderState = {
  entries: Awaited<ReturnType<typeof listFiles>>["entries"];
  leases: FileLease[];
  writable: boolean;
};

type Draft = {
  path: string;
  original: string;
  value: string;
  digest: string | null;
  editable: boolean;
  creating: boolean;
};

const relative = (path: string) => path.replace(/^\/+/, "");

function useWorkspaceFolder(id: string, actor: string) {
  const [folder, setFolder] = useState<FolderState>();
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const [tree, leases, members] = await Promise.all([
        listFiles(id),
        listLeases(id),
        listMembers(id),
      ]);
      if (generation.current !== ticket) return;
      const role = members.find((member) => member.member_id === actor)?.role;
      setFolder({
        entries: tree.entries,
        leases,
        writable: role === "owner" || role === "editor",
      });
      setFailed(false);
    } catch {
      if (generation.current !== ticket) return;
      setFolder(undefined);
      setFailed(true);
    }
  }, [id, actor]);

  useEffect(() => {
    void reload();
    const unsubscribe = subscribeWorkspaceFileUpdates(id, reload);
    return () => {
      ++generation.current;
      unsubscribe();
    };
  }, [id, reload]);
  const nextExpiry = Math.min(
    ...(folder?.leases ?? [])
      .map((l) => leaseExpiry(l.expires_at))
      .filter((ms) => ms > Date.now()),
  );
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(reload, nextExpiry - Date.now() + 100);
    return () => window.clearTimeout(timer);
  }, [nextExpiry, reload]);
  return { folder, failed, reload };
}

export default function WorkspaceCollaboration({
  actor,
  workspace,
  onClose,
}: {
  actor: string;
  workspace: Workspace;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const copy = workspaceFilesCopy(locale);
  const { folder, failed, reload } = useWorkspaceFolder(workspace.id, actor);
  const [showMembers, setShowMembers] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    draft &&
    (draft.value !== draft.original || (draft.creating && draft.path !== ""));
  const canLeave = () => !busy && (!dirty || window.confirm(copy.discard));

  function reset() {
    setDraft(undefined);
    setError("");
  }
  async function select(path: string, editable: boolean) {
    if (!canLeave()) return;
    reset();
    setBusy(true);
    try {
      const data = await readText(workspace.id, path);
      setDraft({
        path,
        original: data.content,
        value: data.content,
        digest: data.sha256 ?? null,
        editable: editable && !data.truncated && !!data.sha256,
        creating: false,
      });
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!draft?.editable || !folder?.writable || busy) return;
    const path = draft.creating ? draft.path.trim() : draft.path;
    if (
      draft.creating &&
      (!path ||
        /[\\/:]/.test(path) ||
        path === "." ||
        path === ".." ||
        folder.entries.some((file) => relative(file.path) === path))
    ) {
      setError(copy.invalid);
      return;
    }
    if (!draft.creating && !draft.digest) return;
    setBusy(true);
    setError("");
    try {
      const lease = t.remoteWorkspace.lease;
      await writeText(
        workspace.id,
        path,
        editedText(draft.original, draft.value),
        draft.digest,
        {
          ...copy,
          locked: (id, seconds) =>
            lease.lockedBy(id) + " · " + lease.remaining(seconds),
        },
      );
      toast.success(copy.saved);
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : copy.failed);
    } finally {
      await reload();
      setBusy(false);
    }
  }
  async function release(lease: FileLease) {
    if (busy) return;
    setBusy(true);
    try {
      await releaseLease(workspace.id, lease.lease_id);
      await reload();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && canLeave()) onClose();
      }}
    >
      <DialogContent className="flex max-h-[86dvh] w-[min(680px,calc(100vw-2rem))] flex-col gap-3 overflow-hidden p-4 sm:max-w-[680px]">
        <DialogHeader className="min-w-0 text-left">
          <DialogTitle className="truncate pr-8">{workspace.name}</DialogTitle>
          <DialogDescription className="truncate">
            {copy.manage}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1 border-b pb-2">
          <Button
            size="sm"
            variant={!showMembers ? "secondary" : "ghost"}
            aria-pressed={!showMembers}
            onClick={() => {
              if (showMembers) {
                void reload();
                setShowMembers(false);
              }
            }}
          >
            {copy.files}
          </Button>
          <Button
            size="sm"
            variant={showMembers ? "secondary" : "ghost"}
            aria-pressed={showMembers}
            onClick={() => {
              if (!showMembers && canLeave()) {
                reset();
                setShowMembers(true);
              }
            }}
          >
            {t.remoteWorkspace.members.title}
          </Button>
          {!showMembers && (
            <Button
              className="ml-auto"
              size="icon"
              variant="ghost"
              aria-label={t.workLocation.refresh}
              onClick={() => void reload()}
            >
              <RefreshCwIcon className="size-4" />
            </Button>
          )}
        </div>
        {showMembers ? (
          <div className="min-h-0 overflow-auto">
            <WorkspaceMembersPanel
              workspaceId={workspace.id}
              currentMemberId={actor}
            />
          </div>
        ) : (
          <div
            className="min-h-0 space-y-3 overflow-auto"
            aria-label={copy.files}
            role="region"
          >
            {failed && <p role="alert">{copy.failed}</p>}
            {folder && (
              <>
                {folder.writable ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (canLeave()) {
                        setError("");
                        setDraft({
                          path: "",
                          original: "",
                          value: "",
                          digest: null,
                          editable: true,
                          creating: true,
                        });
                      }
                    }}
                  >
                    <FolderPlusIcon className="size-4" />
                    {copy.newFile}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {copy.readOnly}
                  </span>
                )}
                {!folder.entries.length && (
                  <p className="text-sm text-muted-foreground">{copy.empty}</p>
                )}
                <ul className="max-h-[32dvh] divide-y overflow-auto">
                  {folder.entries.map((file) => {
                    const path = relative(file.path);
                    const lease = folder.leases.find(
                      (l) =>
                        relative(l.file_path) === path &&
                        leaseExpiry(l.expires_at) > Date.now(),
                    );
                    const mine = lease?.holder_id === actor;
                    const editable = folder.writable && file.type === "file";
                    return (
                      <li
                        key={path}
                        className="flex flex-wrap items-center gap-2 py-2"
                      >
                        <button
                          type="button"
                          disabled={busy || file.type !== "file"}
                          title={path}
                          className="flex min-w-0 flex-1 basis-32 items-center gap-2 rounded-md p-1 text-left text-sm enabled:hover:bg-muted"
                          onClick={() => void select(path, false)}
                        >
                          {file.type === "file" ? (
                            <FileIcon className="size-4 shrink-0" />
                          ) : (
                            <FolderIcon className="size-4 shrink-0" />
                          )}
                          <span className="truncate">{path}</span>
                        </button>
                        {lease && (
                          <FileLeaseIndicator
                            workspaceId={workspace.id}
                            lease={lease}
                            compact={false}
                            filePath={editable ? path : undefined}
                          />
                        )}
                        {editable && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void select(path, true)}
                          >
                            {lease && !mine ? copy.editAnyway : t.common.edit}
                          </Button>
                        )}
                        {lease && mine && (
                          <>
                            {lease.takeover_requested_by && (
                              <span
                                role="status"
                                className="basis-full break-all text-sm"
                              >
                                {lease.takeover_requested_by} · {copy.requested}
                              </span>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy || draft?.path === path}
                              onClick={() => void release(lease)}
                            >
                              {copy.release}
                            </Button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {draft && (
                  <div className="space-y-2 rounded-lg border p-3">
                    {draft.creating ? (
                      <Input
                        aria-label={copy.name}
                        placeholder={copy.name}
                        disabled={busy}
                        value={draft.path}
                        onChange={(e) =>
                          setDraft({ ...draft, path: e.target.value })
                        }
                      />
                    ) : (
                      <div className="break-all text-sm">
                        {draft.path}{" "}
                        {(!draft.editable || !folder.writable) && copy.readOnly}
                      </div>
                    )}
                    <Textarea
                      aria-label={copy.contents}
                      className="min-h-32 font-mono"
                      disabled={busy}
                      readOnly={!draft.editable || !folder.writable}
                      value={draft.value}
                      onChange={(e) =>
                        setDraft({ ...draft, value: e.target.value })
                      }
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          if (canLeave()) reset();
                        }}
                      >
                        {t.common.close}
                      </Button>
                      {draft.editable && folder.writable && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => void save()}
                        >
                          {t.common.save}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
