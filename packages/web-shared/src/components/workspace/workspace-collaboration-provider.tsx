import { UsersIcon } from "lucide-react";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { currentActorId } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import type { Workspace } from "@/core/workspace/api";
import { useAuth } from "@/providers/AuthProvider";
import { workspaceFilesCopy } from "./workspace-files-copy";

const WorkspaceCollaboration = lazy(() => import("./workspace-collaboration"));
type Selection = { workspace: Workspace; onClose?: () => void };
const OpenCollaboration = createContext<((next: Selection) => void) | null>(
  null,
);

// The desktop sidebar and the mobile sheet unmount independently of the editor.
export function WorkspaceCollaborationProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  return (
    <OpenCollaboration.Provider value={setSelection}>
      {children}
      {selection && (
        <Suspense fallback={null}>
          <SelectedWorkspace
            workspace={selection.workspace}
            onClose={() => {
              setSelection(null);
              selection.onClose?.();
            }}
          />
        </Suspense>
      )}
    </OpenCollaboration.Provider>
  );
}

function SelectedWorkspace({ workspace, onClose }: Required<Selection>) {
  const actor = currentActorId(useAuth().user);
  return (
    <WorkspaceCollaboration
      key={JSON.stringify([workspace.id, actor])}
      actor={actor}
      workspace={workspace}
      onClose={onClose}
    />
  );
}

export function WorkspaceCollaborationButton({
  workspace,
  onOpen,
  onClose,
}: {
  workspace: Workspace;
  onOpen?: () => void;
  onClose?: () => void;
}) {
  const { locale } = useI18n();
  const open = useContext(OpenCollaboration);
  if (!open) return null;
  const label = workspaceFilesCopy(locale).manage + " · " + workspace.name;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        onOpen?.();
        open({ workspace, onClose });
      }}
    >
      <UsersIcon className="size-4" />
    </button>
  );
}
