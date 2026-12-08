import {
  BoxIcon,
  CameraIcon,
  ChevronLeftIcon,
  DownloadIcon,
  FootprintsIcon,
  Globe2Icon,
  KeyboardIcon,
  Move3DIcon,
  PanelRightCloseIcon,
  RectangleHorizontalIcon,
  Redo2Icon,
  SmartphoneIcon,
  Undo2Icon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  POSES,
  type BodyType,
  type DirectorSelection,
  type ModelEntity,
  type Pose,
  type PropEntity,
  type TimelineTrack,
  type Vector3State,
} from "./director-stage-types";

export function DirectorSceneSidebar({
  selected,
  onSelectCharacter,
  props,
  selectedPropId,
  onSelectProp,
  models,
  selectedModelId,
  onSelectModel,
}: {
  selected: DirectorSelection;
  onSelectCharacter: () => void;
  props: PropEntity[];
  selectedPropId: string | null;
  onSelectProp: (propId: string) => void;
  models: ModelEntity[];
  selectedModelId: string | null;
  onSelectModel: (modelId: string) => void;
}) {
  return (
    <aside className="w-[220px] shrink-0 border-r border-border-subtle bg-background p-3">
      <div className="flex items-center">
        <span className="text-xs font-semibold">场景</span>
        <span className="flex-1" />
        <ChevronLeftIcon className="size-3.5 text-muted-foreground" />
      </div>
      <Input className="mt-3 h-8 text-xs" placeholder="搜索场景内容" />
      <div className="mt-4 text-micro text-muted-foreground">相机　1</div>
      <button className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-muted">
        <CameraIcon className="size-3.5" />
        机位1
      </button>
      <div className="mt-3 text-micro text-muted-foreground">角色　1</div>
      <button
        onClick={onSelectCharacter}
        className={cn(
          "mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs",
          selected === "character" ? "bg-muted" : "hover:bg-muted",
        )}
      >
        <UserRoundIcon className="size-3.5 text-muted-foreground" />
        角色A
      </button>
      {props.length ? (
        <>
          <div className="mt-3 text-micro text-muted-foreground">
            场景道具　{props.length}
          </div>
          {props.map((prop) => (
            <button
              key={prop.id}
              onClick={() => onSelectProp(prop.id)}
              className={cn(
                "mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs",
                selected === "prop" && selectedPropId === prop.id
                  ? "bg-muted"
                  : "hover:bg-muted",
              )}
            >
              <BoxIcon className="size-3.5 text-muted-foreground" />
              <span className="truncate">{prop.name}</span>
              <span className="ml-auto text-micro text-muted-foreground">
                {prop.assetId}
              </span>
            </button>
          ))}
        </>
      ) : null}
      {models.length ? (
        <>
          <div className="mt-3 text-micro text-muted-foreground">
            程序化模型　{models.length}
          </div>
          {models.map((model) => (
            <button
              key={model.id}
              onClick={() => onSelectModel(model.id)}
              className={cn(
                "mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs",
                selected === "model" && selectedModelId === model.id
                  ? "bg-muted"
                  : "hover:bg-muted",
              )}
            >
              <BoxIcon className="size-3.5 text-muted-foreground" />
              <span className="truncate">{model.name}</span>
              <span className="ml-auto text-micro text-muted-foreground">
                {model.parts.length}
              </span>
            </button>
          ))}
        </>
      ) : null}
    </aside>
  );
}

export function DirectorViewportToolbar() {
  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-[12px] border bg-background/95 p-1 shadow-lg backdrop-blur-sm">
      <Button variant="ghost" size="icon" className="size-8">
        <Move3DIcon className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8">
        <BoxIcon className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8">
        <Globe2Icon className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8">
        <CameraIcon className="size-4" />
      </Button>
      <Button size="icon" className="size-8">
        <FootprintsIcon className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8">
        <RectangleHorizontalIcon className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" className="size-8">
        <PanelRightCloseIcon className="size-4" />
      </Button>
    </div>
  );
}

export function DirectorTimelineTracks({
  hasPath,
  timelineZoom,
  tracks,
  durationSec,
  playheadSec,
}: {
  hasPath: boolean;
  timelineZoom: number;
  tracks: TimelineTrack[];
  durationSec: number;
  playheadSec: number;
}) {
  if (!hasPath) {
    return (
      <div className="grid h-[189px] place-items-center text-xs text-muted-foreground">
        <div className="text-center">
          <FootprintsIcon className="mx-auto size-5 opacity-50" />
          <p className="mt-2">点击“添加路径”创建运镜片段</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[189px] overflow-auto px-4 py-3 text-xs">
      <div
        style={{ width: `${Math.max(100, timelineZoom)}%` }}
        className="min-w-full"
      >
        {tracks.map((track) => {
          const left =
            (Math.max(0, Number(track.startSec ?? 0)) /
              Math.max(0.01, durationSec)) *
            100;
          const width =
            (Math.max(0.05, Number(track.durationSec ?? 0)) /
              Math.max(0.01, durationSec)) *
            100;
          return (
            <div key={track.id} className="mb-2 flex items-center gap-3">
              <span className="w-20 truncate text-muted-foreground">
                {track.type === "camera_path"
                  ? "机位"
                  : track.type === "character_animation"
                    ? "角色动作"
                    : "对象路径"}
              </span>
              <div className="relative h-8 flex-1 rounded-md bg-muted/70">
                <div
                  className="absolute inset-y-1 overflow-hidden rounded bg-card px-2 py-1 text-foreground shadow-sm ring-1 ring-border"
                  style={{
                    left: `${Math.min(100, left)}%`,
                    width: `${Math.max(0, Math.min(100 - left, width))}%`,
                  }}
                >
                  <span className="block truncate">
                    {track.name || track.motionId || "未命名片段"} ·{" "}
                    {Number(track.durationSec ?? 0).toFixed(1)}s
                  </span>
                </div>
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-foreground/70"
                  style={{
                    left: `${Math.min(
                      100,
                      (playheadSec / Math.max(0.01, durationSec)) * 100,
                    )}%`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Vector3Fields({
  label,
  value,
  step,
  onChange,
  labelClassName = "mt-4 block text-xs text-muted-foreground",
  gridClassName = "mt-2 grid grid-cols-3 gap-2",
  itemClassName = "flex items-center rounded-lg border px-2",
  axisClassName = "mr-1 text-micro text-muted-foreground",
}: {
  label: string;
  value: Vector3State;
  step: string;
  onChange: (updater: (current: Vector3State) => Vector3State) => void;
  labelClassName?: string;
  gridClassName?: string;
  itemClassName?: string;
  axisClassName?: string;
}) {
  return (
    <>
      <label className={labelClassName}>{label}</label>
      <div className={gridClassName}>
        {(["x", "y", "z"] as const).map((axis) => (
          <label key={axis} className={itemClassName}>
            <span className={axisClassName}>{axis}</span>
            <input
              type="number"
              step={step}
              value={value[axis]}
              onChange={(event) =>
                onChange((current) => ({
                  ...current,
                  [axis]: Number(event.target.value),
                }))
              }
              className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none"
            />
          </label>
        ))}
      </div>
    </>
  );
}

export function RangeSliderField({
  label,
  min,
  max,
  value,
  suffix = "",
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  return (
    <>
      <label className="mt-4 block text-xs text-muted-foreground">
        {label}
      </label>
      <div className="mt-2 flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="min-w-0 flex-1 accent-foreground"
        />
        <span className="w-12 rounded-lg border px-2 py-1 text-right text-[10px]">
          {value}
          {suffix}
        </span>
      </div>
    </>
  );
}

export function BackgroundImagePicker({
  label,
  backgroundImage,
  backgroundImageName,
  onClear,
  onSelect,
}: {
  label: string;
  backgroundImage: string | null;
  backgroundImageName: string;
  onClear: () => void;
  onSelect: (dataUrl: string, fileName: string) => void;
}) {
  return (
    <>
      <label className="mt-5 block text-xs text-muted-foreground">
        {label}
      </label>
      <div className="mt-2 flex items-center gap-2 rounded-lg border px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-xs">
          {backgroundImageName || "无"}
        </span>
        {backgroundImage ? (
          <button
            type="button"
            className="text-micro text-muted-foreground hover:text-foreground"
            onClick={onClear}
          >
            清除
          </button>
        ) : null}
        <label className="cursor-pointer text-micro font-medium">
          选择
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > 2_800_000) {
                toast.error("背景图片需小于 2.8 MB");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result !== "string") return;
                onSelect(reader.result, file.name);
              };
              reader.readAsDataURL(file);
            }}
          />
        </label>
      </div>
    </>
  );
}

export function DirectorCharacterInspector({
  bodyType,
  onChangeBodyType,
  pose,
  onChangePose,
  position,
  onChangePosition,
}: {
  bodyType: BodyType;
  onChangeBodyType: (next: BodyType) => void;
  pose: Pose;
  onChangePose: (next: Pose) => void;
  position: Vector3State;
  onChangePosition: (updater: (current: Vector3State) => Vector3State) => void;
}) {
  return (
    <>
      <h3 className="text-sm font-semibold">角色A</h3>
      <label className="mt-5 block text-xs text-muted-foreground">
        角色素体
      </label>
      <div className="mt-2 grid grid-cols-3 gap-1">
        {(
          [
            { id: "mannequin", label: "标准男" },
            { id: "female", label: "标准女" },
            { id: "child", label: "儿童" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => onChangeBodyType(item.id)}
            className={cn(
              "rounded-lg border px-1 py-2 text-micro",
              bodyType === item.id
                ? "border-foreground bg-foreground text-background"
                : "border-border-default",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <label className="mt-5 block text-xs text-muted-foreground">
        姿态 · {POSES.length}
      </label>
      <div className="mt-2 grid grid-cols-3 gap-1">
        {POSES.map((item) => (
          <button
            key={item.id}
            onClick={() => onChangePose(item.id)}
            className={cn(
              "rounded-lg border px-1 py-2 text-micro",
              pose === item.id
                ? "border-foreground bg-foreground text-background"
                : "border-border-default",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <Vector3Fields
        label="位置"
        value={position}
        step="0.1"
        onChange={onChangePosition}
        labelClassName="mt-5 block text-xs text-muted-foreground"
        gridClassName="mt-2 grid grid-cols-3 gap-1"
        itemClassName="flex items-center gap-1 rounded-lg border px-2"
        axisClassName="text-micro text-muted-foreground"
      />
    </>
  );
}

export function DirectorPropInspector({
  prop,
}: {
  prop: PropEntity | undefined;
}) {
  if (!prop) {
    return <p className="text-xs text-muted-foreground">道具已从场景移除</p>;
  }
  return (
    <>
      <h3 className="text-sm font-semibold">{prop.name}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        场景道具 · {prop.assetId}
      </p>
      <div className="mt-5 space-y-2 text-xs">
        <div className="flex items-center rounded-lg border px-3 py-2.5">
          <span className="text-muted-foreground">形状</span>
          <span className="ml-auto">{prop.shape}</span>
        </div>
        <div className="flex items-center rounded-lg border px-3 py-2.5">
          <span className="text-muted-foreground">尺寸</span>
          <span className="ml-auto">
            {prop.size.map((value) => value.toFixed(2)).join(" × ")} m
          </span>
        </div>
        <div className="flex items-center rounded-lg border px-3 py-2.5">
          <span className="text-muted-foreground">材质色</span>
          <span
            className="ml-auto size-4 rounded border"
            style={{ backgroundColor: prop.color }}
          />
        </div>
      </div>
      <p className="mt-4 rounded-lg bg-muted p-3 text-micro leading-4 text-muted-foreground">
        智能体可用 set_transform、rename、add_move_path 和 remove
        继续编排该道具。
      </p>
    </>
  );
}

export function DirectorModelInspector({
  model,
}: {
  model: ModelEntity | undefined;
}) {
  if (!model) {
    return <p className="text-xs text-muted-foreground">模型已从场景移除</p>;
  }
  return (
    <>
      <h3 className="text-sm font-semibold">{model.name}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        智能体生成的安全声明式模型 · {model.parts.length} 个部件
      </p>
      <div className="mt-4 space-y-1.5">
        {model.parts.map((part) => (
          <div
            key={part.id}
            className="flex items-center gap-2 rounded-lg border border-border-subtle px-2.5 py-2"
          >
            <span
              className="size-3 rounded-sm border"
              style={{ backgroundColor: part.color }}
            />
            <span className="min-w-0 flex-1 truncate text-xs">{part.name}</span>
            <span className="text-micro text-muted-foreground">
              {part.shape}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-4 rounded-lg bg-muted p-3 text-micro leading-4 text-muted-foreground">
        使用 model.capture 导出多视角图片；结构数据本身不作为视觉验收。
      </p>
    </>
  );
}

export function DirectorTopToolbar({
  sceneOpen,
  onToggleScene,
  saveState,
  snapshotState,
  onStepHistory,
  onExportFrame,
  exportLabel,
  onClose,
}: {
  sceneOpen: boolean;
  onToggleScene: () => void;
  saveState: "loading" | "saved" | "saving" | "error";
  snapshotState: "idle" | "syncing" | "saved" | "error";
  onStepHistory: (action: "undo" | "redo") => void;
  onExportFrame: () => void;
  exportLabel: string;
  onClose: () => void;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center border-b border-border-subtle px-2">
      <Button
        variant="ghost"
        size="sm"
        className={cn(
          "h-8 gap-1.5 text-xs",
          sceneOpen &&
            "bg-foreground text-background hover:bg-foreground hover:text-background",
        )}
        onClick={onToggleScene}
      >
        <BoxIcon className="size-3.5" />
        场景
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 bg-foreground text-xs text-background hover:bg-foreground hover:text-background"
      >
        导演视角
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 text-xs text-muted-foreground"
      >
        机位视角
      </Button>
      <span className="mx-2 h-5 w-px bg-border-subtle" />
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        title="虚拟摄像机（手机扫码运镜）"
      >
        <SmartphoneIcon className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        title="快捷键一览"
      >
        <KeyboardIcon className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={() => onStepHistory("undo")}
        disabled={saveState === "loading" || saveState === "saving"}
      >
        <Undo2Icon className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        onClick={() => onStepHistory("redo")}
        disabled={saveState === "loading" || saveState === "saving"}
      >
        <Redo2Icon className="size-3.5" />
      </Button>
      <span className="flex-1" />
      <span className="sr-only" aria-live="polite">
        {snapshotState === "syncing"
          ? "同步画面中"
          : snapshotState === "saved"
            ? "画面已同步"
            : snapshotState === "error"
              ? "画面同步失败"
              : null}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 gap-1.5 text-xs"
        onClick={onExportFrame}
      >
        <DownloadIcon className="size-3.5" />
        {exportLabel}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 text-xs text-muted-foreground"
        disabled
      >
        导出运镜视频
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 gap-1.5 text-xs"
        onClick={onClose}
      >
        <XIcon className="size-3.5" />
        退出编辑
      </Button>
    </div>
  );
}

export function DirectorSceneInspector({
  sceneScale,
  onChangeSceneScale,
  scenePosition,
  onChangeScenePosition,
  sceneRotation,
  onChangeSceneRotation,
  sky,
  onChangeSky,
  backgroundImage,
  backgroundImageName,
  onClearBackgroundImage,
  onSelectBackgroundImage,
  backgroundMode,
  onChangeBackgroundMode,
  horizontalRotation,
  onChangeHorizontalRotation,
  sphereRadius,
  onChangeSphereRadius,
  showRoleLabels,
  onToggleRoleLabels,
  translationLabel,
  rotationLabel,
  backgroundLabel,
  horizontalRotationLabel,
  sphereRadiusLabel,
  roleLabelText,
}: {
  sceneScale: number;
  onChangeSceneScale: (next: number) => void;
  scenePosition: Vector3State;
  onChangeScenePosition: (updater: (current: Vector3State) => Vector3State) => void;
  sceneRotation: Vector3State;
  onChangeSceneRotation: (updater: (current: Vector3State) => Vector3State) => void;
  sky: string;
  onChangeSky: (next: string) => void;
  backgroundImage: string | null;
  backgroundImageName: string;
  onClearBackgroundImage: () => void;
  onSelectBackgroundImage: (dataUrl: string, fileName: string) => void;
  backgroundMode: "panorama" | "flat";
  onChangeBackgroundMode: (next: "panorama" | "flat") => void;
  horizontalRotation: number;
  onChangeHorizontalRotation: (next: number) => void;
  sphereRadius: number;
  onChangeSphereRadius: (next: number) => void;
  showRoleLabels: boolean;
  onToggleRoleLabels: () => void;
  translationLabel: string;
  rotationLabel: string;
  backgroundLabel: string;
  horizontalRotationLabel: string;
  sphereRadiusLabel: string;
  roleLabelText: string;
}) {
  return (
    <>
      <h3 className="text-sm font-semibold">3D场景</h3>
      <label className="mt-5 block text-xs text-muted-foreground">
        场景缩放
      </label>
      <input
        type="range"
        min="50"
        max="160"
        value={sceneScale}
        onChange={(event) => onChangeSceneScale(Number(event.target.value))}
        className="mt-2 w-full accent-foreground"
      />
      <div className="mt-1 text-right text-[10px]">{sceneScale}%</div>
      <Vector3Fields
        label={translationLabel}
        value={scenePosition}
        step="0.1"
        onChange={onChangeScenePosition}
      />
      <Vector3Fields
        label={rotationLabel}
        value={sceneRotation}
        step="1"
        onChange={onChangeSceneRotation}
      />
      <label className="mt-5 block text-xs text-muted-foreground">
        天空颜色
      </label>
      <div className="mt-2 flex items-center gap-2 rounded-lg border p-2">
        <input
          type="color"
          value={sky}
          onChange={(event) => onChangeSky(event.target.value)}
          className="size-6 border-0 bg-transparent"
        />
        <span className="text-[11px]">{sky.toUpperCase()}</span>
      </div>
      <BackgroundImagePicker
        label={backgroundLabel}
        backgroundImage={backgroundImage}
        backgroundImageName={backgroundImageName}
        onClear={onClearBackgroundImage}
        onSelect={onSelectBackgroundImage}
      />
      <label className="mt-5 block text-xs text-muted-foreground">
        背景模式
      </label>
      <div className="mt-2 flex rounded-lg bg-muted p-1 text-xs">
        <button
          onClick={() => onChangeBackgroundMode("panorama")}
          className={cn(
            "flex-1 rounded-md py-1.5",
            backgroundMode === "panorama"
              ? "bg-foreground text-background"
              : "text-muted-foreground",
          )}
        >
          全景
        </button>
        <button
          onClick={() => onChangeBackgroundMode("flat")}
          className={cn(
            "flex-1 rounded-md py-1.5",
            backgroundMode === "flat"
              ? "bg-foreground text-background"
              : "text-muted-foreground",
          )}
        >
          平面
        </button>
      </div>
      {backgroundMode === "panorama" ? (
        <>
          <RangeSliderField
            label={horizontalRotationLabel}
            min={-180}
            max={180}
            value={horizontalRotation}
            suffix="°"
            onChange={onChangeHorizontalRotation}
          />
          <RangeSliderField
            label={sphereRadiusLabel}
            min={30}
            max={180}
            value={sphereRadius}
            onChange={onChangeSphereRadius}
          />
        </>
      ) : null}
      <div className="mt-5 flex items-center border-t border-border-subtle pt-4">
        <span className="text-xs text-muted-foreground">{roleLabelText}</span>
        <button
          type="button"
          role="switch"
          aria-checked={showRoleLabels}
          onClick={onToggleRoleLabels}
          className={cn(
            "ml-auto h-5 w-9 rounded-full p-0.5 transition",
            showRoleLabels ? "bg-foreground" : "bg-muted-foreground/30",
          )}
        >
          <span
            className={cn(
              "block size-4 rounded-full bg-background transition-transform",
              showRoleLabels && "translate-x-4",
            )}
          />
        </button>
      </div>
    </>
  );
}
