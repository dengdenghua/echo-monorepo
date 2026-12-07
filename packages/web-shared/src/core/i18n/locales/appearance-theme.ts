import type {
  WallpaperId,
  WallpaperUploadErrorCode,
} from "@/core/appearance/wallpapers";
import type { Locale } from "@/core/i18n/locale";
import type {
  BackdropSoftness,
  Palette,
  SurfaceBackground,
} from "@/hooks/use-appearance";

export interface AppearanceThemeCopy {
  quickTriggerLabel: string;
  quickDialogTitle: string;
  quickDialogDesc: string;
  colorSchemeLabel: string;
  systemMode: string;
  lightMode: string;
  darkMode: string;
  paletteSectionTitle: string;
  paletteSectionDesc: string;
  surfaceSectionTitle: string;
  surfaceSectionDesc: string;
  wallpaperSectionTitle: string;
  softnessTitle: string;
  openFullSettings: string;
  palettes: Record<Palette, { name: string; desc: string }>;
  surfaces: Record<SurfaceBackground, { name: string; desc: string }>;
  softness: Record<BackdropSoftness, string>;
  wallpapers: Record<WallpaperId, string>;
  uploadWallpaperLabel: string;
  replaceWallpaperLabel: string;
  clearCustomWallpaperLabel: string;
  savingWallpaper: string;
  uploadHint: string;
  uploadErrors: Record<WallpaperUploadErrorCode, string>;
}

const ZH_CN: AppearanceThemeCopy = {
  quickTriggerLabel: "主题与背景",
  quickDialogTitle: "主题与背景",
  quickDialogDesc: "配色、背景材质与壁纸将在工作台和 AI 浏览器间同步生效。",
  colorSchemeLabel: "明暗模式",
  systemMode: "跟随系统",
  lightMode: "浅色",
  darkMode: "深色",
  paletteSectionTitle: "主题配色",
  paletteSectionDesc: "选择全站交互主色、选中态与窗口底色氛围。",
  surfaceSectionTitle: "全局背景材质",
  surfaceSectionDesc: "控制工作台与浏览器外壳的边框、顶栏与卡片透光质感。",
  wallpaperSectionTitle: "精选壁纸与主页背景",
  softnessTitle: "背景柔化强度",
  openFullSettings: "更多外观设置（圆角、密度与语言）",
  palettes: {
    echo: { name: "ECHO 石墨", desc: "雪白与石墨，一点冷青" },
    ocean: { name: "雾海蓝", desc: "清朗深蓝与通透冷灰" },
    forest: { name: "青松森绿", desc: "柔和苔绿与林间纸感" },
    amber: { name: "暖沙琥珀", desc: "温润米纸与金棕点缀" },
    violet: { name: "暮光霞紫", desc: "靛紫微光与低饱和夜幕" },
    rose: { name: "绯樱玫瑰", desc: "暖釉玫红与柔粉底色" },
  },
  surfaces: {
    clean: { name: "纯净", desc: "经典纯色窗口，专注零干扰" },
    aurora: { name: "氛围光晕", desc: "随主题色呈现细腻微光层次" },
    wallpaper: { name: "壁纸毛玻璃", desc: "壁纸透过边框与顶栏温和透出" },
  },
  softness: {
    crisp: "通透",
    balanced: "平衡",
    soft: "柔和",
  },
  wallpapers: {
    "echo-cosmos": "回响星域 (官方)",
    "theme-minimal": "跟随主题",
    ocean: "星海",
    forest: "森林",
    sky: "晴空",
    aurora: "极光实验室",
    nocturne: "夜曲专注",
    ember: "琥珀暮色",
    mist: "雾境流光",
    clear: "清透效率",
    custom: "自定义",
  },
  uploadWallpaperLabel: "上传自定义壁纸",
  replaceWallpaperLabel: "更换自定义壁纸",
  clearCustomWallpaperLabel: "清除自定义壁纸",
  savingWallpaper: "正在保存…",
  uploadHint: "支持 JPG、PNG、WebP，最大 2 MB，仅保存在当前浏览器。",
  uploadErrors: {
    invalid_type: "请选择 JPG、PNG 或 WebP 图片。",
    too_large: "图片不能超过 2 MB，请压缩后重试。",
    read_failed: "图片读取失败，请重试。",
    decode_failed: "无法打开这张图片，请换一张。",
    quota_exceeded: "本地存储空间不足，请选择更小的图片。",
  },
};

const EN_US: AppearanceThemeCopy = {
  quickTriggerLabel: "Theme & Background",
  quickDialogTitle: "Theme & Background",
  quickDialogDesc:
    "Palettes, surface materials, and wallpapers stay in sync across Workspace and Browser.",
  colorSchemeLabel: "Color mode",
  systemMode: "System",
  lightMode: "Light",
  darkMode: "Dark",
  paletteSectionTitle: "Color palette",
  paletteSectionDesc:
    "Set the global accent, active indicators, and window chrome tint.",
  surfaceSectionTitle: "Surface background",
  surfaceSectionDesc:
    "Control chrome translucency behind the workspace and browser shell.",
  wallpaperSectionTitle: "Wallpapers & start backdrop",
  softnessTitle: "Backdrop softness",
  openFullSettings: "More appearance settings (radius, density & language)",
  palettes: {
    echo: { name: "ECHO Graphite", desc: "Snow & graphite with cyan focus" },
    ocean: { name: "Misty Ocean", desc: "Crisp deep blue with cool slate" },
    forest: { name: "Pine Forest", desc: "Soft moss accents & quiet paper" },
    amber: { name: "Warm Amber", desc: "Warm sand tones with bronze accent" },
    violet: { name: "Twilight Violet", desc: "Subtle indigo & calm dusk" },
    rose: { name: "Blossom Rose", desc: "Refined crimson & soft petal base" },
  },
  surfaces: {
    clean: { name: "Clean", desc: "Classic solid frame with zero distraction" },
    aurora: { name: "Aurora", desc: "Soft ambient glow from the palette" },
    wallpaper: {
      name: "Frosted",
      desc: "Blurred wallpaper subtly glows through chrome",
    },
  },
  softness: {
    crisp: "Crisp",
    balanced: "Balanced",
    soft: "Soft",
  },
  wallpapers: {
    "echo-cosmos": "ECHO Cosmos (Official)",
    "theme-minimal": "Follow Theme",
    ocean: "Milky Way Ocean",
    forest: "Forest Calm",
    sky: "Sky Studio",
    aurora: "Aurora Lab",
    nocturne: "Focus Nocturne",
    ember: "Ember Dusk",
    mist: "Mist Glass",
    clear: "Clear Productivity",
    custom: "Custom",
  },
  uploadWallpaperLabel: "Upload custom wallpaper",
  replaceWallpaperLabel: "Replace custom wallpaper",
  clearCustomWallpaperLabel: "Remove custom wallpaper",
  savingWallpaper: "Saving…",
  uploadHint: "Supports JPG, PNG, WebP up to 2 MB, saved locally.",
  uploadErrors: {
    invalid_type: "Please choose a JPG, PNG, or WebP image.",
    too_large: "Image must be 2 MB or smaller.",
    read_failed: "Failed to read the image. Please try again.",
    decode_failed: "Could not open this image. Try another file.",
    quota_exceeded: "Browser storage is full. Choose a smaller image.",
  },
};

const JA_JP: AppearanceThemeCopy = {
  quickTriggerLabel: "テーマと背景",
  quickDialogTitle: "テーマと背景",
  quickDialogDesc: "配色・背景の質感・壁紙はワークスペースとブラウザで同期されます。",
  colorSchemeLabel: "カラーモード",
  systemMode: "システム",
  lightMode: "ライト",
  darkMode: "ダーク",
  paletteSectionTitle: "テーマ配色",
  paletteSectionDesc: "全体のアクセントカラーとウィンドウの雰囲気を切り替えます。",
  surfaceSectionTitle: "背景の質感",
  surfaceSectionDesc: "サイドバーやトップバーの透過・すりガラス感を調整します。",
  wallpaperSectionTitle: "壁紙とスタート背景",
  softnessTitle: "背景のぼかし強さ",
  openFullSettings: "詳細設定へ（角丸・密度・言語）",
  palettes: {
    echo: { name: "ECHO グラファイト", desc: "白銀とグラファイトにシアン" },
    ocean: { name: "ミストブルー", desc: "澄んだ深海ブルーと寒色グレー" },
    forest: { name: "フォレストグリーン", desc: "穏やかな深緑と静かな紙面" },
    amber: { name: "ウォームアンバー", desc: "温かな砂色とブロンズ" },
    violet: { name: "トワイライト", desc: "落ち着いたインディゴと薄暮" },
    rose: { name: "ローズ", desc: "上品なローズと柔らかい下地" },
  },
  surfaces: {
    clean: { name: "クリア", desc: "集中しやすい標準ソリッド表示" },
    aurora: { name: "オーロラ", desc: "テーマカラーがほのかに滲む光彩" },
    wallpaper: { name: "すりガラス壁紙", desc: "選択した壁紙を枠越しに透過" },
  },
  softness: {
    crisp: "クリア",
    balanced: "バランス",
    soft: "ソフト",
  },
  wallpapers: {
    "echo-cosmos": "ECHO コスモス (公式)",
    "theme-minimal": "テーマ連動",
    ocean: "星海",
    forest: "森林",
    sky: "晴空",
    aurora: "オーロララボ",
    nocturne: "ノクターン",
    ember: "アンバーダスク",
    mist: "ミストグラス",
    clear: "クリアワーク",
    custom: "カスタム",
  },
  uploadWallpaperLabel: "カスタム壁紙をアップロード",
  replaceWallpaperLabel: "カスタム壁紙を変更",
  clearCustomWallpaperLabel: "カスタム壁紙を削除",
  savingWallpaper: "保存中…",
  uploadHint: "JPG・PNG・WebP 対応（最大 2 MB、ブラウザ内に保存）。",
  uploadErrors: {
    invalid_type: "JPG、PNG、または WebP 画像を選択してください。",
    too_large: "2 MB 以下の画像を選択してください。",
    read_failed: "画像の読み込みに失敗しました。再試行してください。",
    decode_failed: "この画像を開けません。別のファイルをお試しください。",
    quota_exceeded: "ストレージ容量が不足しています。小さい画像をお選びください。",
  },
};

const KO_KR: AppearanceThemeCopy = {
  quickTriggerLabel: "테마 및 배경",
  quickDialogTitle: "테마 및 배경",
  quickDialogDesc: "색상, 배경 재질, 배경화면이 워크스페이스와 브라우저에 함께 적용됩니다.",
  colorSchemeLabel: "밝기 모드",
  systemMode: "시스템",
  lightMode: "라이트",
  darkMode: "다크",
  paletteSectionTitle: "테마 색상",
  paletteSectionDesc: "전역 강조 색상과 창 프레임 분위기를 선택합니다.",
  surfaceSectionTitle: "전역 배경 재질",
  surfaceSectionDesc: "워크스페이스와 브라우저 셸의 투과 질감을 설정합니다.",
  wallpaperSectionTitle: "배경화면 및 시작 배경",
  softnessTitle: "배경 블러 강도",
  openFullSettings: "더 많은 모양 설정 (모서리, 밀도, 언어)",
  palettes: {
    echo: { name: "ECHO 그라파이트", desc: "스노우와 그라파이트, 시안 포인트" },
    ocean: { name: "미스트 블루", desc: "선명한 딥 블루와 차분한 슬레이트" },
    forest: { name: "포레스트 그린", desc: "부드러운 이끼빛과 차분한 종이 질감" },
    amber: { name: "웜 앰버", desc: "따뜻한 샌드 톤과 브론즈 포인트" },
    violet: { name: "트와일라잇", desc: "은은한 인디고와 저채도 황혼" },
    rose: { name: "로즈", desc: "세련된 로즈와 부드러운 배경" },
  },
  surfaces: {
    clean: { name: "깔끔함", desc: "집중을 위한 기본 단색 창" },
    aurora: { name: "오로라 글로우", desc: "테마 색상의 은은한 빛 번짐" },
    wallpaper: { name: "프로스티드 배경", desc: "상단 바와 사이드 프레임에 배경 투과" },
  },
  softness: {
    crisp: "선명하게",
    balanced: "균형",
    soft: "부드럽게",
  },
  wallpapers: {
    "echo-cosmos": "ECHO 코스모스 (공식)",
    "theme-minimal": "테마 맞춤",
    ocean: "별바다",
    forest: "숲",
    sky: "맑은 하늘",
    aurora: "오로라 랩",
    nocturne: "녹턴 포커스",
    ember: "앰버 더스크",
    mist: "미스트 글래스",
    clear: "클리어 워크",
    custom: "사용자 지정",
  },
  uploadWallpaperLabel: "사용자 지정 배경 업로드",
  replaceWallpaperLabel: "사용자 지정 배경 변경",
  clearCustomWallpaperLabel: "사용자 지정 배경 삭제",
  savingWallpaper: "저장 중…",
  uploadHint: "JPG, PNG, WebP 지원 (최대 2 MB, 현재 브라우저에 저장).",
  uploadErrors: {
    invalid_type: "JPG, PNG 또는 WebP 이미지를 선택해 주세요.",
    too_large: "이미지 크기는 2 MB 이하여야 합니다.",
    read_failed: "이미지를 읽지 못했습니다. 다시 시도해 주세요.",
    decode_failed: "이미지를 열 수 없습니다. 다른 파일을 선택해 주세요.",
    quota_exceeded: "브라우저 저장 공간이 부족합니다. 더 작은 이미지를 선택하세요.",
  },
};

const COPY_BY_LOCALE: Record<Locale, AppearanceThemeCopy> = {
  "zh-CN": ZH_CN,
  "en-US": EN_US,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
};

export function getAppearanceThemeCopy(locale: Locale): AppearanceThemeCopy {
  return COPY_BY_LOCALE[locale];
}
