"use client";

import { useEffect, useRef, useState } from "react";
import {
  CirclePlayIcon,
  PauseIcon,
  PlusIcon,
  VideoIcon,
} from "lucide-react";
import * as THREE from "three";

import {
  bindRenderActivity,
  createDemandRenderLoop,
  type DemandRenderLoop,
} from "@/core/rendering/demand-render-loop";
import {
  disposeDirectorStageRenderer,
  renderDirectorFrame,
} from "@/core/rendering/director-stage-renderer";
import { Button } from "@/components/ui/button";

import {
  extractModelEntities,
  extractPropEntities,
  fetchDirectorScene,
} from "./director-stage-api";
import {
  DirectorCharacterInspector,
  DirectorModelInspector,
  DirectorPropInspector,
  DirectorSceneInspector,
  DirectorSceneSidebar,
  DirectorTimelineTracks,
  DirectorTopToolbar,
  DirectorViewportToolbar,
} from "./director-stage-panels";
import { useDirectorStagePersistence } from "./director-stage-sync";
import {
  applyPose,
  makeDeclarativeModel,
  makeMannequin,
  makeProp,
} from "./director-stage-three";
import {
  POSES,
  type BodyType,
  type DirectorSelection,
  type ModelEntity,
  type Pose,
  type PropEntity,
  type SceneMotion,
  type TimelineTrack,
} from "./director-stage-types";

// Referenced via director-stage-sync while keeping direct symbol presence here.
void makeDeclarativeModel;
void makeProp;

function samplePath(points: number[][], progress: number): THREE.Vector3 {
  if (!points.length) return new THREE.Vector3();
  if (points.length === 1) return new THREE.Vector3().fromArray(points[0]!);
  const scaled = Math.max(0, Math.min(1, progress)) * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(scaled));
  const local = scaled - index;
  return new THREE.Vector3()
    .fromArray(points[index]!)
    .lerp(new THREE.Vector3().fromArray(points[index + 1]!), local);
}

function motionPoseAt(
  motionId: string,
  motion: SceneMotion | undefined,
  elapsedSec: number,
): Pose {
  const builtin = POSES.find((item) => motionId.startsWith(item.id));
  if (builtin) return builtin.id;
  const source = motion?.source ?? "";
  const cycleMs = Math.max(1, motion?.cycleMs ?? 1000);
  const atMs = motion?.loop ? (elapsedSec * 1000) % cycleMs : elapsedSec * 1000;
  let result: Pose = "stand";
  for (const line of source.split(/\r?\n/)) {
    const match = line
      .trim()
      .match(/^(\d+)ms\s+(pose|step|lean|torso)\s+([\w.-]+)/i);
    if (!match || Number(match[1]) > atMs) continue;
    const command = match[2]!.toLowerCase();
    const value = match[3]!.toLowerCase();
    if (command === "pose" && POSES.some((item) => item.id === value)) {
      result = value as Pose;
    } else if (command === "step") {
      result = "walk";
    } else if (command === "lean") {
      result = "run";
    } else if (command === "torso") {
      result = "bow";
    }
  }
  return result;
}

export function DirectorStage({
  onClose,
  sceneId,
}: {
  onClose: () => void;
  sceneId: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const renderLoopRef = useRef<DemandRenderLoop | null>(null);
  const threeSceneRef = useRef<THREE.Scene | null>(null);
  const sceneRootRef = useRef<THREE.Group | null>(null);
  const backgroundMeshRef = useRef<THREE.Mesh | null>(null);
  const roleLabelRef = useRef<HTMLDivElement | null>(null);
  const characterRef = useRef<THREE.Group | null>(null);
  const modelLayerRef = useRef<THREE.Group | null>(null);
  const propLayerRef = useRef<THREE.Group | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const snapshotTimerRef = useRef<number | null>(null);
  const skipSaveRef = useRef(true);
  const orbitRef = useRef({ theta: 0.55, phi: 1.05, radius: 5.2 });
  const tracksRef = useRef<TimelineTrack[]>([]);
  const motionsRef = useRef<SceneMotion[]>([]);
  const playheadRef = useRef(0);
  const playingRef = useRef(false);
  const durationRef = useRef(0);
  const poseRef = useRef<Pose>("stand");
  const showRoleLabelsRef = useRef(true);
  const [sceneOpen, setSceneOpen] = useState(false);
  const [pose, setPose] = useState<Pose>("stand");
  const [bodyType, setBodyType] = useState<BodyType>("mannequin");
  const [selected, setSelected] = useState<DirectorSelection>("scene");
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [models, setModels] = useState<ModelEntity[]>([]);
  const [props, setProps] = useState<PropEntity[]>([]);
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);
  const [sky, setSky] = useState("#fafafa");
  const [sceneScale, setSceneScale] = useState(100);
  const [timelineZoom, setTimelineZoom] = useState(100);
  const [scenePosition, setScenePosition] = useState({ x: 0, y: 0, z: 0 });
  const [sceneRotation, setSceneRotation] = useState({ x: 0, y: 0, z: 0 });
  const [backgroundMode, setBackgroundMode] = useState<"panorama" | "flat">(
    "panorama",
  );
  const [backgroundImage, setBackgroundImage] = useState<string | null>(null);
  const [backgroundImageName, setBackgroundImageName] = useState("");
  const [horizontalRotation, setHorizontalRotation] = useState(0);
  const [sphereRadius, setSphereRadius] = useState(90);
  const [showRoleLabels, setShowRoleLabels] = useState(true);
  const [position, setPosition] = useState({ x: 0, y: 0, z: 0 });
  const [hasPath, setHasPath] = useState(false);
  const [tracks, setTracks] = useState<TimelineTrack[]>([]);
  const [motions, setMotions] = useState<SceneMotion[]>([]);
  const [durationSec, setDurationSec] = useState(0);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [saveState, setSaveState] = useState<
    "loading" | "saved" | "saving" | "error"
  >("loading");
  const [snapshotState, setSnapshotState] = useState<
    "idle" | "syncing" | "saved" | "error"
  >("idle");
  const hasCameraPath = tracks.some((track) => track.type === "camera_path");

  useEffect(() => {
    const controller = new AbortController();
    skipSaveRef.current = true;
    setHydrated(false);
    setSaveState("loading");
    void fetchDirectorScene(sceneId, controller.signal)
      .then((payload) => {
        const character = payload.entities?.find(
          (entity) => entity.type === "character",
        );
        if (payload.scene?.skyColor) setSky(payload.scene.skyColor);
        if (payload.scene?.scale?.length === 3)
          setSceneScale(Math.round(Number(payload.scene.scale[0]) * 100));
        if (payload.scene?.position?.length === 3)
          setScenePosition({
            x: Number(payload.scene.position[0]),
            y: Number(payload.scene.position[1]),
            z: Number(payload.scene.position[2]),
          });
        if (payload.scene?.rotation?.length === 3)
          setSceneRotation({
            x: Number(payload.scene.rotation[0]),
            y: Number(payload.scene.rotation[1]),
            z: Number(payload.scene.rotation[2]),
          });
        if (payload.scene?.backgroundMode)
          setBackgroundMode(payload.scene.backgroundMode);
        setBackgroundImage(payload.scene?.backgroundImage ?? null);
        setBackgroundImageName(payload.scene?.backgroundImageName ?? "");
        setHorizontalRotation(Number(payload.scene?.horizontalRotation ?? 0));
        setSphereRadius(Number(payload.scene?.sphereRadius ?? 90));
        setShowRoleLabels(payload.scene?.showRoleLabels !== false);
        if (character?.pose && POSES.some((item) => item.id === character.pose))
          setPose(character.pose);
        if (character?.bodyType) setBodyType(character.bodyType);
        if (character?.position?.length === 3) {
          setPosition({
            x: Number(character.position[0]),
            y: Number(character.position[1]),
            z: Number(character.position[2]),
          });
        }
        setModels(extractModelEntities(payload.entities));
        setProps(extractPropEntities(payload.entities));
        const loadedTracks = payload.timeline?.tracks ?? [];
        const loadedMotions = payload.motions ?? [];
        const loadedDuration = Number(payload.timeline?.durationSec ?? 0);
        setTracks(loadedTracks);
        setMotions(loadedMotions);
        setDurationSec(loadedDuration);
        setHasPath(Boolean(loadedTracks.length));
        setPlayheadSec(0);
        setHydrated(true);
        setSaveState("saved");
      })
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError") {
          setSaveState("error");
        }
      });
    return () => controller.abort();
  }, [refreshToken, sceneId]);

  useEffect(() => {
    tracksRef.current = tracks;
    motionsRef.current = motions;
    durationRef.current = durationSec;
  }, [durationSec, motions, tracks]);

  useEffect(() => {
    playheadRef.current = playheadSec;
  }, [playheadSec]);

  useEffect(() => {
    playingRef.current = playing;
    renderLoopRef.current?.setPlaying(playing);
  }, [playing]);

  useEffect(() => {
    poseRef.current = pose;
  }, [pose]);

  useEffect(() => {
    showRoleLabelsRef.current = showRoleLabels;
  }, [showRoleLabels]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = new THREE.Scene();
    threeSceneRef.current = scene;
    const sceneRoot = new THREE.Group();
    sceneRoot.name = "场景根节点";
    sceneRootRef.current = sceneRoot;
    scene.add(sceneRoot);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    cameraRef.current = camera;
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: false,
    });
    renderer.setClearColor(new THREE.Color("#fafafa"), 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    rendererRef.current = renderer;
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 6, 4);
    key.castShadow = true;
    scene.add(key);
    const grid = new THREE.GridHelper(16, 32, 0xb7c4d6, 0xdfe6ef);
    sceneRoot.add(grid);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.ShadowMaterial({ color: 0x111827, opacity: 0.08 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    sceneRoot.add(floor);
    const character = makeMannequin();
    character.userData.entityId = "character-1";
    character.userData.basePosition = [0, 0, 0];
    character.userData.baseRotationY = 0;
    characterRef.current = character;
    sceneRoot.add(character);
    const modelLayer = new THREE.Group();
    modelLayer.name = "程序化模型";
    modelLayerRef.current = modelLayer;
    sceneRoot.add(modelLayer);
    const propLayer = new THREE.Group();
    propLayer.name = "场景道具";
    propLayerRef.current = propLayer;
    sceneRoot.add(propLayer);

    const updateCamera = () => {
      const { theta, phi, radius } = orbitRef.current;
      camera.position.set(
        radius * Math.sin(phi) * Math.sin(theta),
        radius * Math.cos(phi) + 1,
        radius * Math.sin(phi) * Math.cos(theta),
      );
      camera.lookAt(0, 0.9, 0);
    };
    updateCamera();
    let drag: { x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      drag = { x: event.clientX, y: event.clientY };
    };
    const move = (event: PointerEvent) => {
      if (!drag) return;
      orbitRef.current.theta -= (event.clientX - drag.x) * 0.008;
      orbitRef.current.phi = Math.max(
        0.35,
        Math.min(1.48, orbitRef.current.phi + (event.clientY - drag.y) * 0.006),
      );
      drag = { x: event.clientX, y: event.clientY };
      updateCamera();
      renderLoopRef.current?.invalidate();
    };
    const up = () => {
      drag = null;
    };
    renderer.domElement.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);

    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      camera.aspect = Math.max(1, width) / Math.max(1, height);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
      renderLoopRef.current?.invalidate();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    const findEntityObject = (entityId: string): THREE.Group | null => {
      if (character.userData.entityId === entityId) return character;
      const candidates = [
        ...modelLayer.children,
        ...propLayer.children,
      ] as THREE.Group[];
      return (
        candidates.find((item) => item.userData.entityId === entityId) ?? null
      );
    };
    const evaluateTimeline = (atSec: number): boolean => {
      const allTracks = tracksRef.current;
      const animatedIds = new Set(
        allTracks
          .filter((track) => track.type === "object_path" && track.entityId)
          .map((track) => track.entityId as string),
      );
      for (const entityId of animatedIds) {
        const object = findEntityObject(entityId);
        if (!object) continue;
        object.position.fromArray(object.userData.basePosition ?? [0, 0, 0]);
        object.rotation.y = Number(object.userData.baseRotationY ?? 0);
      }
      applyPose(character, poseRef.current);
      let cameraDriven = false;
      for (const track of allTracks) {
        if (track.enabled === false) continue;
        const start = Number(track.startSec ?? 0);
        const duration = Math.max(0.001, Number(track.durationSec ?? 0));
        if (atSec < start || atSec > start + duration) continue;
        const progress = (atSec - start) / duration;
        if (track.type === "camera_path" && (track.points?.length ?? 0) >= 2) {
          camera.position.copy(samplePath(track.points ?? [], progress));
          camera.lookAt(
            new THREE.Vector3().fromArray(track.lookAt ?? [0, 0.9, 0]),
          );
          cameraDriven = true;
        } else if (
          track.type === "object_path" &&
          track.entityId &&
          (track.points?.length ?? 0) >= 2
        ) {
          const object = findEntityObject(track.entityId);
          if (!object) continue;
          object.position.copy(samplePath(track.points ?? [], progress));
          if (track.orient !== "keep") {
            const ahead = samplePath(
              track.points ?? [],
              Math.min(1, progress + 0.01),
            );
            const delta = ahead.sub(object.position);
            if (delta.lengthSq() > 0.000001)
              object.rotation.y = Math.atan2(delta.x, delta.z);
          }
        } else if (
          track.type === "character_animation" &&
          track.motionId &&
          (!track.entityId || track.entityId === "character-1")
        ) {
          const motion = motionsRef.current.find(
            (item) => item.id === track.motionId,
          );
          applyPose(
            character,
            motionPoseAt(track.motionId, motion, atSec - start),
          );
          if (
            track.motionId.startsWith("walk") ||
            track.motionId.startsWith("run")
          ) {
            const amount = track.motionId.startsWith("run") ? 0.92 : 0.55;
            const swing = Math.sin(progress * Math.PI * 8) * amount;
            const leftArm = character.getObjectByName("leftArm");
            const rightArm = character.getObjectByName("rightArm");
            const leftLeg = character.getObjectByName("leftLeg");
            const rightLeg = character.getObjectByName("rightLeg");
            if (leftArm) leftArm.rotation.x = swing;
            if (rightArm) rightArm.rotation.x = -swing;
            if (leftLeg) leftLeg.rotation.x = -swing * 0.78;
            if (rightLeg) rightLeg.rotation.x = swing * 0.78;
          }
        }
      }
      return cameraDriven;
    };
    let previous = performance.now();
    let lastUiSync = previous;
    const render = (now: number) => {
      const elapsed = Math.min(0.1, Math.max(0, (now - previous) / 1000));
      previous = now;
      if (playingRef.current && durationRef.current > 0) {
        playheadRef.current += elapsed;
        if (playheadRef.current >= durationRef.current)
          playheadRef.current %= durationRef.current;
        if (now - lastUiSync > 80) {
          lastUiSync = now;
          setPlayheadSec(playheadRef.current);
        }
      }
      const cameraDriven = evaluateTimeline(playheadRef.current);
      if (!cameraDriven) updateCamera();
      renderDirectorFrame({
        renderer,
        scene,
        camera,
        host,
        character,
        label: roleLabelRef.current,
        showLabel: showRoleLabelsRef.current,
      });
    };
    const loop = createDemandRenderLoop(render);
    renderLoopRef.current = loop;
    loop.setPlaying(playingRef.current);
    const stopActivity = bindRenderActivity(host, (active) => {
      previous = performance.now();
      loop.setActive(active);
    });
    return () => {
      loop.dispose();
      renderLoopRef.current = null;
      stopActivity();
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      disposeDirectorStageRenderer(scene, renderer);
      threeSceneRef.current = null;
      cameraRef.current = null;
      sceneRootRef.current = null;
      characterRef.current = null;
      backgroundMeshRef.current = null;
      modelLayerRef.current = null;
      propLayerRef.current = null;
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    renderLoopRef.current?.invalidate();
  }, [
    backgroundImage,
    backgroundMode,
    bodyType,
    durationSec,
    horizontalRotation,
    hydrated,
    models,
    motions,
    playheadSec,
    pose,
    position,
    props,
    scenePosition,
    sceneRotation,
    sceneScale,
    showRoleLabels,
    sky,
    sphereRadius,
    tracks,
  ]);

  useEffect(() => {
    const scene = threeSceneRef.current;
    if (!scene) return;
    const removeBackgroundMesh = () => {
      const mesh = backgroundMeshRef.current;
      if (!mesh) return;
      scene.remove(mesh);
      mesh.geometry.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
      backgroundMeshRef.current = null;
    };
    removeBackgroundMesh();
    scene.background = new THREE.Color(sky);
    if (!backgroundImage) return;
    let cancelled = false;
    const texture = new THREE.TextureLoader().load(backgroundImage, () => {
      if (cancelled) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      if (backgroundMode === "flat") {
        scene.background = texture;
        renderLoopRef.current?.invalidate();
        return;
      }
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(sphereRadius, 48, 24),
        new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide }),
      );
      mesh.rotation.y = THREE.MathUtils.degToRad(horizontalRotation);
      mesh.name = "全景背景";
      backgroundMeshRef.current = mesh;
      scene.add(mesh);
      renderLoopRef.current?.invalidate();
    });
    return () => {
      cancelled = true;
      if (scene.background === texture) scene.background = new THREE.Color(sky);
      removeBackgroundMesh();
    };
  }, [backgroundImage, backgroundMode, horizontalRotation, sky, sphereRadius]);

  const { exportFrame, stepHistory, addCameraPath, addCharacterAnimation } =
    useDirectorStagePersistence({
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
    });

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <DirectorTopToolbar
        sceneOpen={sceneOpen}
        onToggleScene={() => setSceneOpen((value) => !value)}
        saveState={saveState}
        snapshotState={snapshotState}
        onStepHistory={stepHistory}
        onExportFrame={exportFrame}
        exportLabel="导出图片"
        onClose={onClose}
      />
      <div className="flex min-h-0 flex-1">
        {sceneOpen ? (
          <DirectorSceneSidebar
            selected={selected}
            onSelectCharacter={() => setSelected("character")}
            props={props}
            selectedPropId={selectedPropId}
            onSelectProp={(propId) => {
              setSelected("prop");
              setSelectedPropId(propId);
            }}
            models={models}
            selectedModelId={selectedModelId}
            onSelectModel={(modelId) => {
              setSelected("model");
              setSelectedModelId(modelId);
            }}
          />
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1 bg-[#fafafa]" ref={hostRef}>
            <div
              ref={roleLabelRef}
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-border bg-background/95 px-2 py-1 text-micro font-medium text-foreground shadow-sm backdrop-blur-sm"
            >
              角色A
            </div>
            <DirectorViewportToolbar />
          </div>
          <div className="h-[230px] shrink-0 border-t border-border-subtle bg-background">
            <div className="flex h-10 items-center gap-1 border-b border-border-subtle px-3">
              <Button
                variant="outline"
                size="icon"
                className="size-7"
                onClick={() =>
                  setTimelineZoom((value) => Math.max(50, value - 25))
                }
              >
                −
              </Button>
              <span className="w-11 text-center text-[10px]">
                {timelineZoom}%
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-7"
                onClick={() =>
                  setTimelineZoom((value) => Math.min(300, value + 25))
                }
              >
                ＋
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="ml-2 size-7"
                disabled={!hasPath}
                onClick={() => setPlaying((value) => !value)}
              >
                {playing ? (
                  <PauseIcon className="size-3.5" />
                ) : (
                  <CirclePlayIcon className="size-3.5" />
                )}
              </Button>
              <span className="text-xs text-muted-foreground">
                {playheadSec.toFixed(1)}s / {durationSec.toFixed(1)}s
              </span>
              <input
                aria-label="时间线播放位置"
                type="range"
                min="0"
                max={Math.max(0.01, durationSec)}
                step="0.01"
                value={Math.min(playheadSec, Math.max(0.01, durationSec))}
                disabled={!hasPath}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setPlaying(false);
                  playheadRef.current = value;
                  setPlayheadSec(value);
                }}
                className="ml-2 w-36 accent-core"
              />
              <span className="flex-1" />
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={addCameraPath}
                disabled={saveState === "loading" || hasCameraPath}
              >
                <PlusIcon className="size-3" />
                添加路径
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={addCharacterAnimation}
              >
                <PlusIcon className="size-3" />
                角色动画
              </Button>
              <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs">
                <VideoIcon className="size-3" />
                手机运镜
              </Button>
            </div>
            <DirectorTimelineTracks
              hasPath={hasPath}
              timelineZoom={timelineZoom}
              tracks={tracks}
              durationSec={durationSec}
              playheadSec={playheadSec}
            />
          </div>
        </div>
        <aside className="w-[286px] shrink-0 overflow-y-auto border-l border-border-subtle bg-background p-4">
          {selected === "scene" ? (
            <DirectorSceneInspector
              sceneScale={sceneScale}
              onChangeSceneScale={setSceneScale}
              scenePosition={scenePosition}
              onChangeScenePosition={setScenePosition}
              sceneRotation={sceneRotation}
              onChangeSceneRotation={setSceneRotation}
              sky={sky}
              onChangeSky={setSky}
              backgroundImage={backgroundImage}
              backgroundImageName={backgroundImageName}
              onClearBackgroundImage={() => {
                setBackgroundImage(null);
                setBackgroundImageName("");
              }}
              onSelectBackgroundImage={(dataUrl, fileName) => {
                setBackgroundImage(dataUrl);
                setBackgroundImageName(fileName);
              }}
              backgroundMode={backgroundMode}
              onChangeBackgroundMode={setBackgroundMode}
              horizontalRotation={horizontalRotation}
              onChangeHorizontalRotation={setHorizontalRotation}
              sphereRadius={sphereRadius}
              onChangeSphereRadius={setSphereRadius}
              showRoleLabels={showRoleLabels}
              onToggleRoleLabels={() => setShowRoleLabels((value) => !value)}
              translationLabel="场景平移"
              rotationLabel="场景旋转"
              backgroundLabel="背景图片"
              horizontalRotationLabel="水平旋转"
              sphereRadiusLabel="球形半径"
              roleLabelText="角色标签"
            />
          ) : selected === "character" ? (
            <DirectorCharacterInspector
              bodyType={bodyType}
              onChangeBodyType={setBodyType}
              pose={pose}
              onChangePose={setPose}
              position={position}
              onChangePosition={setPosition}
            />
          ) : selected === "prop" ? (
            <DirectorPropInspector
              prop={props.find((item) => item.id === selectedPropId)}
            />
          ) : (
            <DirectorModelInspector
              model={models.find((item) => item.id === selectedModelId)}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
