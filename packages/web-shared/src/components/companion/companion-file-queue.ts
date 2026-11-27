export const COMPANION_FILE_DROP_EVENT = "echo:companion-file-drop";

export interface CompanionFileDropDetail {
  files: File[];
  /** Live listeners (such as IntentDesktopSurface) set claimed=true when ingested directly. */
  claimed?: boolean;
}

type CompanionFileListener = (files: File[]) => void;

let queuedCompanionFiles: File[] = [];
const listeners = new Set<CompanionFileListener>();

function notifyListeners(): void {
  const snapshot = [...queuedCompanionFiles];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function enqueueCompanionFiles(files: readonly File[]): File[] {
  const valid = files.filter((file): file is File => file instanceof File);
  if (valid.length === 0) return [...queuedCompanionFiles];
  queuedCompanionFiles = [...queuedCompanionFiles, ...valid];
  notifyListeners();
  return [...queuedCompanionFiles];
}

export function peekCompanionFiles(): File[] {
  return [...queuedCompanionFiles];
}

export function drainCompanionFiles(): File[] {
  if (queuedCompanionFiles.length === 0) return [];
  const drained = [...queuedCompanionFiles];
  queuedCompanionFiles = [];
  notifyListeners();
  return drained;
}

export function clearCompanionFiles(): void {
  if (queuedCompanionFiles.length === 0) return;
  queuedCompanionFiles = [];
  notifyListeners();
}

export function subscribeCompanionFiles(
  listener: CompanionFileListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
