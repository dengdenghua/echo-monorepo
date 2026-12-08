import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import * as THREE from "three";

import { captureDirectorFrame } from "@/core/rendering/director-stage-renderer";
import { disposeObject3D } from "@/core/rendering/dispose-object3d";

import {
  postAddCameraPath,
  postAddCharacterAnimation,
  saveDirectorSceneEdits,
  stepDirectorStageHistory,
  uploadDirectorVisualSnapshot,
} from "./director-stage-api";
import {
  applyPose,
  makeDeclarativeModel,
  makeProp,
} from "./director-stage-three";
import type {
  BodyType,
  ModelEntity,
  Pose,
  PropEntity,
  TimelineTrack,
  Vector3State,
} from "./director-stage-types";

export function useDirectorStagePersistence({
  sceneId,
  hydrated,
  skipSaveRef,
  saveTimerRef,
  snapshotTimerRef,
  rendererRef,
  threeSceneRef,
  cameraRef,
  sceneRootRef,
  characterRef,
  modelLayerRef,
  propLayerRef,
  sky,
  sceneScale,
  scenePosition,
  sceneRotation,
  backgroundMode,
  backgroundImage,
  backgroundImageName,
  horizontalRotation,
  sphereRadius,
  showRoleLabels,
  pose,
  bodyType,
  position,
  models,
  props,
  tracks,
  playheadSec,
  playing,
  setPlaying,
  setTracks,
  setDurationSec,
  setHasPath,
  setRefreshToken,
  setSaveState,
  setSnapshotState,
}: {
  sceneId: string;
  hydrated: boolean;
  skipSaveRef: MutableRefObject<boolean>;
  saveTimerRef: MutableRefObject<number | null>;
  snapshotTimerRef: MutableRefObject<number | null>;
  rendererRef: MutableRefObject<THREE.WebGLRenderer | null>;
  threeSceneRef: MutableRefObject<THREE.Scene | null>;
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  sceneRootRef: MutableRefObject<THREE.Group | null>;
  characterRef: MutableRefObject<THREE.Group | null>;
  modelLayerRef: MutableRefObject<THREE.Group | null>;
  propLayerRef: MutableRefObject<THREE.Group | null>;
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
  models: ModelEntity[];
  props: PropEntity[];
  tracks: TimelineTrack[];
  playheadSec: number;
  playing: boolean;
  setPlaying: Dispatch<SetStateAction<boolean>>;
  setTracks: Dispatch<SetStateAction<TimelineTrack[]>>;
  setDurationSec: Dispatch<SetStateAction<number>>;
  setHasPath: Dispatch<SetStateAction<boolean>>;
  setRefreshToken: Dispatch<SetStateAction<number>>;
  setSaveState: Dispatch<
    SetStateAction<"loading" | "saved" | "saving" | "error">
  >;
  setSnapshotState: Dispatch<
    SetStateAction<"idle" | "syncing" | "saved" | "error">
  >;
}) {
  useEffect(() => {
    if (!hydrated) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      void saveDirectorSceneEdits(sceneId, {
        sky,
        sceneScale,
        scenePosition,
        sceneRotation,
        backgroundMode,
        backgroundImage,
        backgroundImageName,
        horizontalRotation,
        sphereRadius,
        showRoleLabels,
        pose,
        bodyType,
        position,
      })
        .then(() => {
          setSaveState("saved");
        })
        .catch(() => setSaveState("error"));
    }, 450);
    saveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
    };
  }, [
    backgroundImage,
    backgroundImageName,
    backgroundMode,
    bodyType,
    horizontalRotation,
    hydrated,
    pose,
    position,
    saveTimerRef,
    sceneId,
    scenePosition,
    sceneRotation,
    sceneScale,
    setSaveState,
    showRoleLabels,
    skipSaveRef,
    sky,
    sphereRadius,
  ]);

  useEffect(() => {
    const layer = modelLayerRef.current;
    if (!layer) return;
    for (const child of [...layer.children]) {
      disposeObject3D(child);
      layer.remove(child);
    }
    models.forEach((model) => layer.add(makeDeclarativeModel(model)));
  }, [modelLayerRef, models]);

  useEffect(() => {
    const layer = propLayerRef.current;
    if (!layer) return;
    for (const child of [...layer.children]) {
      disposeObject3D(child);
      layer.remove(child);
    }
    props.forEach((prop) => layer.add(makeProp(prop)));
  }, [propLayerRef, props]);

  useEffect(() => {
    const character = characterRef.current;
    if (!character) return;
    character.position.set(position.x, position.y, position.z);
    character.userData.basePosition = [position.x, position.y, position.z];
    const scale =
      bodyType === "child" ? 0.72 : bodyType === "female" ? 0.94 : 1;
    character.scale.set(
      bodyType === "female" ? scale * 0.88 : scale,
      scale,
      bodyType === "female" ? scale * 0.88 : scale,
    );
    applyPose(character, pose);
  }, [bodyType, characterRef, pose, position]);

  useEffect(() => {
    const root = sceneRootRef.current;
    if (!root) return;
    const scale = Math.max(0.5, Math.min(1.6, sceneScale / 100));
    root.scale.setScalar(scale);
    root.position.set(scenePosition.x, scenePosition.y, scenePosition.z);
    root.rotation.set(
      THREE.MathUtils.degToRad(sceneRotation.x),
      THREE.MathUtils.degToRad(sceneRotation.y),
      THREE.MathUtils.degToRad(sceneRotation.z),
    );
  }, [scenePosition, sceneRootRef, sceneRotation, sceneScale]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) renderer.setClearColor(new THREE.Color(sky), 1);
  }, [rendererRef, sky]);

  useEffect(() => {
    if (!hydrated || !rendererRef.current || playing) return;
    if (snapshotTimerRef.current !== null)
      window.clearTimeout(snapshotTimerRef.current);
    setSnapshotState("syncing");
    const timer = window.setTimeout(() => {
      const renderer = rendererRef.current;
      const scene = threeSceneRef.current;
      const camera = cameraRef.current;
      const canvas = renderer?.domElement;
      if (
        !renderer ||
        !scene ||
        !camera ||
        !canvas ||
        canvas.width < 64 ||
        canvas.height < 64
      ) {
        setSnapshotState("error");
        return;
      }
      const dataUrl = captureDirectorFrame({ renderer, scene, camera });
      void uploadDirectorVisualSnapshot(sceneId, dataUrl)
        .then(() => {
          setSnapshotState("saved");
        })
        .catch(() => setSnapshotState("error"));
    }, 320);
    snapshotTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (snapshotTimerRef.current === timer) snapshotTimerRef.current = null;
    };
  }, [
    bodyType,
    backgroundImage,
    backgroundMode,
    cameraRef,
    hydrated,
    horizontalRotation,
    models,
    playheadSec,
    playing,
    pose,
    position,
    props,
    rendererRef,
    sceneId,
    scenePosition,
    sceneRotation,
    sceneScale,
    setSnapshotState,
    showRoleLabels,
    sky,
    snapshotTimerRef,
    sphereRadius,
    threeSceneRef,
    tracks,
  ]);

  const exportFrame = () => {
    const renderer = rendererRef.current;
    const scene = threeSceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;
    const data = captureDirectorFrame({ renderer, scene, camera });
    const anchor = document.createElement("a");
    anchor.href = data;
    anchor.download = "echo-director-stage.png";
    anchor.click();
  };

  const stepHistory = (action: "undo" | "redo") => {
    setSaveState("loading");
    setPlaying(false);
    void stepDirectorStageHistory(sceneId, action)
      .then(() => {
        setRefreshToken((value) => value + 1);
      })
      .catch(() => setSaveState("error"));
  };

  const addCameraPath = () => {
    const points = [
      [0, 1.6, 5],
      [3.5, 2.1, 2.8],
      [0, 1.6, -5],
    ];
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSaveState("saving");
    void postAddCameraPath(sceneId, { sky, pose, bodyType, position, points })
      .then((payload) => {
        const trackId = payload.results?.find((item) => item.trackId)?.trackId;
        setTracks((current) => [
          ...current,
          {
            id: trackId ?? `track-camera-${Date.now()}`,
            type: "camera_path",
            entityId: "camera-1",
            name: "环绕运镜",
            startSec: 0,
            durationSec: 5,
            points,
            lookAt: [0, 0.9, 0],
          },
        ]);
        setDurationSec((current) => Math.max(current, 5));
        setHasPath(true);
        setSaveState("saved");
      })
      .catch(() => setSaveState("error"));
  };

  const addCharacterAnimation = () => {
    setSaveState("saving");
    void postAddCharacterAnimation(sceneId)
      .then((payload) => {
        const trackId = payload.results?.find((item) => item.trackId)?.trackId;
        setTracks((current) => [
          ...current,
          {
            id: trackId ?? `track-animation-${Date.now()}`,
            type: "character_animation",
            entityId: "character-1",
            motionId: "walk",
            name: "行走循环",
            startSec: 0,
            durationSec: 3,
            enabled: true,
          },
        ]);
        setDurationSec((current) => Math.max(current, 3));
        setHasPath(true);
        setSaveState("saved");
      })
      .catch(() => setSaveState("error"));
  };

  return {
    exportFrame,
    stepHistory,
    addCameraPath,
    addCharacterAnimation,
  };
}
