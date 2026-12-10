import { BotIcon, FolderIcon } from "lucide-react";
import { vi } from "vitest";
import type { MacShellApp } from "./macos-shell";

export const apps: MacShellApp[] = [
  {
    id: "workspace",
    name: "工作台",
    subtitle: "对话、编程、项目",
    icon: BotIcon,
    gradient: "linear-gradient(#7c5cff, #2b54d6)",
    onOpen: vi.fn(),
  },
  {
    id: "files",
    name: "文件",
    subtitle: "文件",
    icon: FolderIcon,
    gradient: "linear-gradient(#6bc9ff, #1d78d4)",
    onOpen: vi.fn(),
  },
];

export const unverifiedAgentHealth = {
  state: "ready" as const,
  version: "0.2.0",
  sourceId: null,
  verifiedBundle: false,
};