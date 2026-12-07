import { createContext, useContext } from "react";

interface WorkbenchShellContextValue {
  openWebDialog: () => void;
  openAssistant: (prompt?: string) => void;
  assistantOpen: boolean;
}

const DEFAULT_VALUE: WorkbenchShellContextValue = {
  openWebDialog: () => {},
  openAssistant: () => {},
  assistantOpen: false,
};

export const WorkbenchShellContext =
  createContext<WorkbenchShellContextValue>(DEFAULT_VALUE);

export function useWorkbenchShellActions(): WorkbenchShellContextValue {
  return useContext(WorkbenchShellContext);
}
