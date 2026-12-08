import type {
  PhotoIndexJob,
  PhotoIndexPlan,
  PhotoModelError,
} from "@/appliance/photos";

export function countLabel(value: number) {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export function indexJobActive(state?: PhotoIndexJob["state"]) {
  return (
    state === "running" ||
    state === "pausing" ||
    state === "paused" ||
    state === "cancelling"
  );
}

export function cleanupImpact(plan: PhotoIndexPlan | null) {
  if (
    !plan?.cleanupOnly ||
    plan.imageCount !== 0 ||
    plan.scanTruncated ||
    (plan.scanErrors ?? 0) > 0 ||
    plan.includeFaces
  )
    return null;
  const count = (field: string) => {
    const change = plan.changes.find((item) => item.field === field);
    return change &&
      Number.isInteger(change.before) &&
      (change.before as number) >= 0 &&
      change.after === 0
      ? (change.before as number)
      : null;
  };
  const indexed = count("indexedPhotos");
  const faces = count("faceRecords");
  const derived = count("derivedRecords");
  return indexed === null || faces === null || derived === null
    ? null
    : { indexed, faces, derived };
}

export function indexResultSummary(result: PhotoIndexJob["result"]) {
  const counts: Array<[number | undefined, string, string]> = [
    [result?.reused, "复用", "张"],
    [result?.embedded, "更新", "张"],
    [result?.removed, "移除", "条旧索引"],
  ];
  return counts
    .filter(([count]) => Number.isInteger(count) && (count ?? -1) >= 0)
    .map(([count, label, unit]) => `${label} ${countLabel(count!)} ${unit}`)
    .join(" · ");
}

export function indexFailureMessage(
  error: string | null,
  partial = false,
  cleanupOnly = false,
) {
  if (cleanupOnly) {
    return error === "service_restart_interrupted"
      ? "上次索引清理因服务重启而中断，请重新预览清理计划后重试。原图不会被删除。"
      : "上次索引清理未完成，请刷新状态并重新预览清理计划后重试。原图不会被删除。";
  }
  switch (error) {
    case "service_restart_interrupted":
      return "上次索引因服务重启而中断，请重新建立。原照片保留在媒体库中。";
    case "job_state_unreadable":
    case "job_state_unavailable":
      return "索引任务记录无法读取或保存，请检查设备存储空间与写入权限后重试。";
    case "face_model_unavailable":
      return partial
        ? "语义索引已写入，人物分组未完成。请检查设备网络与人脸模型配置后重试。"
        : "人脸模型未能加载。可关闭人物聚类后重新建立，或检查设备网络与模型配置。";
    case "image_inference_busy":
      return "当前设备正在处理其他图片或视频推理，旧索引已保留。稍后重新预览并建立索引即可。";
    default:
      return "上次索引未完成，请检查设备状态后重新建立。原照片保留在媒体库中。";
  }
}

export function modelFailureHint(code?: PhotoModelError["code"]) {
  switch (code) {
    case "runtime_import_failed":
      return "推理运行库无法加载，请设备管理员检查智能索引组件及系统运行库是否完整、兼容后重试。";
    case "unsupported_quantization":
      return "当前模型不支持所选量化设置，请设备管理员关闭量化或调整模型配置后重试。";
    case "invalid_model_configuration":
      return "模型配置无效，请设备管理员检查模型名称、运行设备与参数设置后重试。";
    default:
      return "请设备管理员检查设备网络、模型缓存及其读取权限后重试。";
  }
}

export function modelLabel(model: PhotoModelError["model"]) {
  switch (model) {
    case "text":
      return "文字检索模型";
    case "vision":
      return "图片模型";
    case "faces":
      return "人物模型";
    default:
      return "本地模型";
  }
}
