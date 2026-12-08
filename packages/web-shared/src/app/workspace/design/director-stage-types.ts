export type Pose =
  | "stand"
  | "tpose"
  | "walk"
  | "run"
  | "jump"
  | "sit"
  | "squat"
  | "kneel"
  | "lie"
  | "drive"
  | "wave"
  | "hands_up"
  | "bow"
  | "akimbo"
  | "think"
  | "fight"
  | "aim"
  | "sword"
  | "spell";

export type BodyType = "mannequin" | "female" | "child";

export type ModelPart = {
  id: string;
  name: string;
  shape: "box" | "sphere" | "cylinder" | "cone";
  size: number[];
  position: number[];
  rotation: number[];
  color: string;
  metalness?: number;
  roughness?: number;
};

export type ModelEntity = {
  id: string;
  type: "model";
  name: string;
  position?: number[];
  rotation?: number[];
  scale?: number[];
  parts: ModelPart[];
};

export type PropEntity = {
  id: string;
  type: "prop";
  name: string;
  assetId: string;
  shape: "box" | "sphere" | "cylinder" | "cone";
  size: number[];
  color: string;
  position?: number[];
  rotation?: number[];
  scale?: number[];
};

export type TimelineTrack = {
  id: string;
  type: "camera_path" | "object_path" | "character_animation" | string;
  entityId?: string;
  motionId?: string;
  name?: string;
  startSec?: number;
  durationSec?: number;
  points?: number[][];
  lookAt?: number[];
  orient?: "follow" | "keep";
  enabled?: boolean;
};

export type SceneMotion = {
  id: string;
  source?: string;
  loop?: boolean;
  cycleMs?: number;
};

export type Vector3State = { x: number; y: number; z: number };

export type DirectorSelection = "scene" | "character" | "model" | "prop";

export const POSES: Array<{ id: Pose; label: string }> = [
  { id: "stand", label: "站立" },
  { id: "tpose", label: "T Pose" },
  { id: "walk", label: "行走" },
  { id: "run", label: "奔跑" },
  { id: "jump", label: "跳跃" },
  { id: "sit", label: "坐下" },
  { id: "squat", label: "深蹲" },
  { id: "kneel", label: "跪姿" },
  { id: "lie", label: "躺卧" },
  { id: "drive", label: "驾驶" },
  { id: "wave", label: "挥手" },
  { id: "hands_up", label: "举手" },
  { id: "bow", label: "鞠躬" },
  { id: "akimbo", label: "叉腰" },
  { id: "think", label: "思考" },
  { id: "fight", label: "格斗" },
  { id: "aim", label: "瞄准" },
  { id: "sword", label: "持剑" },
  { id: "spell", label: "施法" },
];
