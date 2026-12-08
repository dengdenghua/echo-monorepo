export interface SpotlightLocalFileItem {
  name: string;
  path: string;
  folder?: string;
  kind?: "file" | "dir";
  matchKind?: "name" | "content";
  snippet?: string;
}

export interface SpotlightFilePreview {
  ok?: boolean;
  kind?: "text" | "image" | "meta";
  name?: string;
  path?: string;
  sizeBytes?: number;
  text?: string;
  truncated?: boolean;
  dataUrl?: string;
  error?: string;
}

export interface SpotlightClipboardItem {
  id: string;
  text: string;
  preview: string;
  source?: string;
}

export interface MacSpotlightWindowItem {
  id: string;
  title: string;
  subtitle?: string;
  minimized?: boolean;
  focused?: boolean;
  onFocus: () => void;
}

export interface MacSpotlightCommandItem {
  id: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  onRun: () => void;
}

export interface MacSpotlightAgentItem {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  onSelect: () => void;
}

export interface MacSpotlightTaskItem {
  id: string;
  title: string;
  statusLabel: string;
  agentName?: string;
  onOpen: () => void;
}
