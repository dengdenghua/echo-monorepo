import { untypedApi } from "@/core/api/request";

import type {
  BodyType,
  ModelEntity,
  ModelPart,
  Pose,
  PropEntity,
  SceneMotion,
  TimelineTrack,
  Vector3State,
} from "./director-stage-types";

export type DirectorSceneApiPayload = {
  scene?: {
    skyColor?: string;
    scale?: number[];
    position?: number[];
    rotation?: number[];
    backgroundMode?: "panorama" | "flat";
    backgroundImage?: string | null;
    backgroundImageName?: string | null;
    horizontalRotation?: number;
    sphereRadius?: number;
    showRoleLabels?: boolean;
  };
  entities?: Array<{
    id?: string;
    type?: string;
    name?: string;
    pose?: Pose;
    bodyType?: BodyType;
    position?: number[];
    rotation?: number[];
    scale?: number[];
    parts?: ModelPart[];
    assetId?: string;
    shape?: PropEntity["shape"];
    size?: number[];
    color?: string;
  }>;
  timeline?: { durationSec?: number; tracks?: TimelineTrack[] };
  motions?: SceneMotion[];
};

export function fetchDirectorScene(sceneId: string, signal: AbortSignal) {
  return untypedApi.get<DirectorSceneApiPayload>(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}?view=full`,
    { signal, reason: "load director stage scene" },
  );
}

export function extractModelEntities(
  entities: DirectorSceneApiPayload["entities"],
): ModelEntity[] {
  return (entities ?? []).filter(
    (entity): entity is ModelEntity =>
      entity.type === "model" &&
      typeof entity.id === "string" &&
      typeof entity.name === "string" &&
      Array.isArray(entity.parts),
  );
}

export function extractPropEntities(
  entities: DirectorSceneApiPayload["entities"],
): PropEntity[] {
  return (entities ?? []).filter(
    (entity): entity is PropEntity =>
      entity.type === "prop" &&
      typeof entity.id === "string" &&
      typeof entity.name === "string" &&
      typeof entity.assetId === "string" &&
      typeof entity.shape === "string" &&
      Array.isArray(entity.size) &&
      typeof entity.color === "string",
  );
}

export function saveDirectorSceneEdits(
  sceneId: string,
  params: {
    sky: string;
    sceneScale: number;
    scenePosition: Vector3State;
    sceneRotation: Vector3State;
    backgroundMode: "panorama" | "flat";
    backgroundImage: string | null;
    backgroundImageName: string;
    horizontalRotation: number;
    sphereRadius: number;
    showRoleLabels: boolean;
    pose: Pose;
    bodyType: BodyType;
    position: Vector3State;
  },
) {
  return untypedApi.post(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}/edit`,
    {
      body: {
        operations: [
          {
            type: "set_scene",
            skyColor: params.sky,
            scale: [
              params.sceneScale / 100,
              params.sceneScale / 100,
              params.sceneScale / 100,
            ],
            position: [
              params.scenePosition.x,
              params.scenePosition.y,
              params.scenePosition.z,
            ],
            rotation: [
              params.sceneRotation.x,
              params.sceneRotation.y,
              params.sceneRotation.z,
            ],
          },
          {
            type: "set_environment",
            skyColor: params.sky,
            backgroundMode: params.backgroundMode,
            backgroundImage: params.backgroundImage,
            backgroundImageName: params.backgroundImageName,
            horizontalRotation: params.horizontalRotation,
            sphereRadius: params.sphereRadius,
            showRoleLabels: params.showRoleLabels,
          },
          {
            type: "set_pose",
            entityId: "character-1",
            pose: params.pose,
            bodyType: params.bodyType,
          },
          {
            type: "set_transform",
            entityId: "character-1",
            position: [params.position.x, params.position.y, params.position.z],
          },
        ],
      },
      reason: "autosave director stage scene",
    },
  );
}

export function uploadDirectorVisualSnapshot(sceneId: string, dataUrl: string) {
  return untypedApi.put(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}/visual-snapshot`,
    {
      body: { data_url: dataUrl, view: "director" },
      reason: "save director stage visual snapshot",
    },
  );
}

export function stepDirectorStageHistory(
  sceneId: string,
  action: "undo" | "redo",
) {
  return untypedApi.post(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}/history`,
    {
      body: { action, steps: 1 },
      reason: "step director stage history",
    },
  );
}

export function postAddCameraPath(
  sceneId: string,
  params: {
    sky: string;
    pose: Pose;
    bodyType: BodyType;
    position: Vector3State;
    points: number[][];
  },
) {
  return untypedApi.post<{ results?: Array<{ trackId?: string }> }>(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}/edit`,
    {
      body: {
        operations: [
          { type: "set_scene", skyColor: params.sky },
          {
            type: "set_pose",
            entityId: "character-1",
            pose: params.pose,
            bodyType: params.bodyType,
          },
          {
            type: "set_transform",
            entityId: "character-1",
            position: [params.position.x, params.position.y, params.position.z],
          },
          {
            type: "add_camera_path",
            cameraId: "camera-1",
            name: "环绕运镜",
            points: params.points,
            durationSec: 5,
          },
        ],
      },
      reason: "add director stage camera path",
    },
  );
}

export function postAddCharacterAnimation(sceneId: string) {
  return untypedApi.post<{ results?: Array<{ trackId?: string }> }>(
    `/api/plugins/director-stage/scenes/${encodeURIComponent(sceneId)}/edit`,
    {
      body: {
        operations: [
          {
            type: "add_animation_clip",
            characterId: "character-1",
            motionId: "walk",
            name: "行走循环",
            startSec: 0,
            durationSec: 3,
          },
        ],
      },
      reason: "add director stage animation clip",
    },
  );
}
