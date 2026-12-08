export type ActionKind = "click" | "move" | "type" | "key" | "wait";

export type ObservationMode = "snapshot" | "live";

export type BusyAction =
  | "status"
  | "capture"
  | "ground"
  | "vision"
  | "plan"
  | "preview"
  | "execute"
  | "release"
  | "stream"
  | null;

export type LogItem = {
  id: string;
  title: string;
  detail: string;
  tone: "ok" | "warn" | "error";
};

export type ScreenPoint = { x: number; y: number };

export type VisualTarget = ScreenPoint & {
  label: string;
  tone: "preview" | "candidate" | "selected";
};

export type ScreenshotImageBox = {
  left: number;
  top: number;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
};

export type DeviceState = {
  label: string;
  detail: string;
  tone: "ok" | "warn" | "error" | "loading";
};

export type RuntimeState = DeviceState & {
  health: string;
  logTitle: string;
  blocksActions: boolean;
  actions: string[];
};

export type ActiveAction = {
  label: string;
  detail: string;
  tone: "idle" | "active" | "warn" | "ok";
};

export type LeaseState = {
  label: string;
  detail: string;
  tone: "idle" | "own" | "blocked";
  canRelease: boolean;
};

export type TranslateComputer = (source: string) => string;
