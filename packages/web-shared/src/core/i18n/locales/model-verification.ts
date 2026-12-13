import { normalizeLocale, type Locale } from "../locale";

const zh = {
  noVram: "未检测到独立显存",
  unknownVram: "显存未读取",
  toolsFailed: "工具未通过",
  toolsPassed: "工具通过",
  visionFailed: "视觉未通过",
  visionPassed: "视觉通过",
  verifying: "验证中…",
  activated: "已设为默认",
  activate: "设为默认",
  verify: "本机验证",
  download: "下载并验证",
  context: "估算上下文",
};

const translations = {
  "zh-CN": zh,
  "en-US": {
    noVram: "No dedicated VRAM",
    unknownVram: "VRAM unknown",
    toolsFailed: "Tools failed",
    toolsPassed: "Tools passed",
    visionFailed: "Vision failed",
    visionPassed: "Vision passed",
    verifying: "Verifying…",
    activated: "Default",
    activate: "Set as default",
    verify: "Verify locally",
    download: "Download & verify",
    context: "Estimated context",
  },
  "ja-JP": {
    noVram: "専用 VRAM は検出されませんでした",
    unknownVram: "VRAM 容量は不明です",
    toolsFailed: "ツール検証に失敗",
    toolsPassed: "ツール検証に合格",
    visionFailed: "画像認識の検証に失敗",
    visionPassed: "画像認識の検証に合格",
    verifying: "検証中…",
    activated: "既定のモデル",
    activate: "既定に設定",
    verify: "この端末で検証",
    download: "ダウンロードして検証",
    context: "推定コンテキスト長",
  },
  "ko-KR": {
    noVram: "전용 VRAM을 찾을 수 없습니다",
    unknownVram: "VRAM 용량을 알 수 없습니다",
    toolsFailed: "도구 검증 실패",
    toolsPassed: "도구 검증 통과",
    visionFailed: "이미지 인식 검증 실패",
    visionPassed: "이미지 인식 검증 통과",
    verifying: "검증 중…",
    activated: "기본 모델",
    activate: "기본으로 설정",
    verify: "이 기기에서 검증",
    download: "다운로드 후 검증",
    context: "예상 컨텍스트 길이",
  },
} satisfies Record<Locale, typeof zh>;

export function modelVerificationCopy(locale: string) {
  return translations[normalizeLocale(locale)];
}
