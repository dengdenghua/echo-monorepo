import { useCallback, useEffect, useState } from "react";
import { HistoryIcon, RotateCcwIcon, SparklesIcon, Trash2Icon } from "lucide-react";

export interface LocalTimeMachineSnapshot {
  id: string;
  targetDir: string;
  folderName: string;
  label: string;
  fileCount: number;
  totalBytes: number;
  createdAt: number;
}

interface TimeMachineBridgeApi {
  createSnapshot?: (
    targetDir: string,
    label?: string,
  ) => Promise<{ ok: boolean; snapshot?: LocalTimeMachineSnapshot; error?: string }>;
  listSnapshots?: (targetDir?: string) => Promise<LocalTimeMachineSnapshot[]>;
  restoreSnapshot?: (
    snapshotId: string,
  ) => Promise<{ ok: boolean; restoredFiles?: number; error?: string }>;
  deleteSnapshot?: (
    snapshotId: string,
  ) => Promise<{ ok: boolean; error?: string }>;
}

function getTimeMachineBridge(): TimeMachineBridgeApi | null {
  if (typeof window === "undefined") return null;
  const tm = (window as unknown as { echo?: { timeMachine?: TimeMachineBridgeApi } }).echo
    ?.timeMachine;
  return tm && typeof tm.listSnapshots === "function" ? tm : null;
}

function defaultSnapshotDirFromEcho(): Promise<string> {
  const desktop = (
    window as unknown as {
      echo?: {
        desktop?: {
          listItems?: () => Promise<Array<{ path?: string }>>;
        };
      };
    }
  ).echo?.desktop;
  if (!desktop?.listItems) return Promise.resolve("");
  return desktop
    .listItems()
    .then((items) => {
      const firstPath = items?.[0]?.path;
      if (!firstPath) return "";
      const normalized = firstPath.replace(/\\+/g, "/");
      const slash = normalized.lastIndexOf("/");
      return slash > 0 ? normalized.slice(0, slash) : "";
    })
    .catch(() => "");
}

export function LocalTimeMachineBar({
  targetDir: explicitTargetDir = "",
}: {
  targetDir?: string;
}) {
  const bridge = getTimeMachineBridge();
  const [resolvedDir, setResolvedDir] = useState(explicitTargetDir);
  const [snapshots, setSnapshots] = useState<LocalTimeMachineSnapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const tm = getTimeMachineBridge();
    if (!tm?.listSnapshots) return;
    let target = explicitTargetDir || resolvedDir;
    if (!target) {
      target = await defaultSnapshotDirFromEcho();
      if (target) setResolvedDir(target);
    }
    const items = await tm.listSnapshots(target || undefined).catch(() => []);
    if (Array.isArray(items)) setSnapshots(items);
  }, [explicitTargetDir, resolvedDir]);

  useEffect(() => {
    if (!bridge) return;
    void refresh();
  }, [bridge, refresh]);

  if (!bridge) return null;

  const handleCreate = async () => {
    const tm = getTimeMachineBridge();
    if (!tm?.createSnapshot || busy) return;
    setBusy(true);
    try {
      const target = explicitTargetDir || resolvedDir || (await defaultSnapshotDirFromEcho());
      if (!target) {
        setStatusMsg("未找到可快照的个人目录");
        return;
      }
      const res = await tm.createSnapshot(target, "AI 时间机器保护点");
      if (res?.ok) {
        setStatusMsg(`已生成快照（${res.snapshot?.fileCount ?? 0} 个文件）`);
        await refresh();
      } else {
        setStatusMsg(res?.error || "生成快照失败");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (snap: LocalTimeMachineSnapshot) => {
    const tm = getTimeMachineBridge();
    if (!tm?.restoreSnapshot || busy) return;
    setBusy(true);
    try {
      const res = await tm.restoreSnapshot(snap.id);
      if (res?.ok) {
        setStatusMsg(`已 1 秒回滚 ${res.restoredFiles ?? 0} 个文件到「${snap.folderName}」`);
      } else {
        setStatusMsg(res?.error || "回滚失败");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    const tm = getTimeMachineBridge();
    if (!tm?.deleteSnapshot || busy) return;
    setBusy(true);
    try {
      await tm.deleteSnapshot(id);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="local-time-machine-bar"
      className="mx-3 mb-2 rounded-xl border border-core/20 bg-card/70 px-3 py-2 text-xs backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <HistoryIcon className="size-3.5 text-core" />
          本地文件夹时间机器（1 秒安全回滚）
        </span>
        <div className="flex items-center gap-2">
          {statusMsg && (
            <span data-testid="time-machine-status" className="text-[11px] text-core">
              {statusMsg}
            </span>
          )}
          <button
            type="button"
            data-testid="time-machine-create-btn"
            disabled={busy}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1 rounded-lg bg-core/15 px-2.5 py-1 text-[11px] font-medium text-core hover:bg-core/25 transition"
          >
            <SparklesIcon className="size-3" />
            立即拍摄保护快照
          </button>
        </div>
      </div>
      {snapshots.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {snapshots.slice(0, 4).map((snap) => (
            <div
              key={snap.id}
              data-testid={`time-machine-item-${snap.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-2 py-1 text-[11px]"
            >
              <span className="font-medium text-foreground">{snap.folderName}</span>
              <span className="text-muted-foreground">({snap.fileCount})</span>
              <button
                type="button"
                data-testid={`time-machine-restore-${snap.id}`}
                disabled={busy}
                onClick={() => void handleRestore(snap)}
                className="inline-flex items-center gap-0.5 rounded px-1 text-core hover:bg-core/15"
              >
                <RotateCcwIcon className="size-3" />
                回滚
              </button>
              <button
                type="button"
                aria-label={`删除快照 ${snap.id}`}
                disabled={busy}
                onClick={() => void handleDelete(snap.id)}
                className="rounded p-0.5 text-muted-foreground hover:text-breach"
              >
                <Trash2Icon className="size-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
