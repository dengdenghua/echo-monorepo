export interface DatetimeWeatherCopy {
  datetime: {
    dateFormat: string;
    justNow: string;
    minutesAgo: (m: number) => string;
    hoursAgo: (h: number) => string;
    now: string;
    numberLocale: string;
  };
  weather: {
    nightClear: string;
    nightPartlyClear: string;
    clear: string;
    mostlyClear: string;
    partlyCloudy: string;
    overcast: string;
    fog: string;
    drizzle: string;
    rain: string;
    snow: string;
    showers: string;
    snowShowers: string;
    thunderstorm: string;
    unknown: string;
  };
  browserAssistantEmptyHint: string;
}

const zhCN: DatetimeWeatherCopy = {
  datetime: {
    dateFormat: "yyyy年MM月dd日",
    justNow: "刚刚",
    minutesAgo: (m) => `${m} 分钟前`,
    hoursAgo: (h) => `${h} 小时前`,
    now: "刚刚",
    numberLocale: "zh-CN",
  },
  weather: {
    nightClear: "晴",
    nightPartlyClear: "少云",
    clear: "晴",
    mostlyClear: "少云",
    partlyCloudy: "多云",
    overcast: "阴",
    fog: "雾",
    drizzle: "毛毛雨",
    rain: "雨",
    snow: "雪",
    showers: "阵雨",
    snowShowers: "阵雪",
    thunderstorm: "雷雨",
    unknown: "未知",
  },
  browserAssistantEmptyHint: "直接问吧：我可以帮你搜索、打开网页并替你操作。",
};

const enUS: DatetimeWeatherCopy = {
  datetime: {
    dateFormat: "MMM d, yyyy",
    justNow: "just now",
    minutesAgo: (m) => `${m}m ago`,
    hoursAgo: (h) => `${h}h ago`,
    now: "now",
    numberLocale: "en-US",
  },
  weather: {
    nightClear: "Clear",
    nightPartlyClear: "Clear",
    clear: "Clear",
    mostlyClear: "Mostly clear",
    partlyCloudy: "Partly cloudy",
    overcast: "Overcast",
    fog: "Fog",
    drizzle: "Drizzle",
    rain: "Rain",
    snow: "Snow",
    showers: "Showers",
    snowShowers: "Snow showers",
    thunderstorm: "Thunderstorm",
    unknown: "Unknown",
  },
  browserAssistantEmptyHint:
    "Ask anything: I can search, open pages and act on them for you.",
};

const jaJP: DatetimeWeatherCopy = {
  datetime: {
    dateFormat: "yyyy年MM月dd日",
    justNow: "たった今",
    minutesAgo: (m) => `${m} 分前`,
    hoursAgo: (h) => `${h} 時間前`,
    now: "今",
    numberLocale: "ja-JP",
  },
  weather: {
    nightClear: "快晴",
    nightPartlyClear: "晴れ",
    clear: "快晴",
    mostlyClear: "晴れ",
    partlyCloudy: "薄曇り",
    overcast: "曇り",
    fog: "霧",
    drizzle: "霧雨",
    rain: "雨",
    snow: "雪",
    showers: "にわか雨",
    snowShowers: "にわか雪",
    thunderstorm: "雷雨",
    unknown: "不明",
  },
  browserAssistantEmptyHint:
    "そのまま質問してください。検索やページ閲覧・操作をお手伝いします。",
};

const koKR: DatetimeWeatherCopy = {
  datetime: {
    dateFormat: "yyyy년 M월 d일",
    justNow: "방금",
    minutesAgo: (m) => `${m}분 전`,
    hoursAgo: (h) => `${h}시간 전`,
    now: "지금",
    numberLocale: "ko-KR",
  },
  weather: {
    nightClear: "맑음",
    nightPartlyClear: "구름 조금",
    clear: "맑음",
    mostlyClear: "대체로 맑음",
    partlyCloudy: "구름 많음",
    overcast: "흐림",
    fog: "안개",
    drizzle: "이슬비",
    rain: "비",
    snow: "눈",
    showers: "소나기",
    snowShowers: "진눈깨비",
    thunderstorm: "뇌우",
    unknown: "알 수 없음",
  },
  browserAssistantEmptyHint:
    "무엇이든 물어보세요. 검색, 페이지 열기 및 웹 작업을 도와드릴 수 있습니다.",
};

export function datetimeWeatherCopy(locale: string): DatetimeWeatherCopy {
  if (locale.startsWith("zh")) return zhCN;
  if (locale.startsWith("ja")) return jaJP;
  if (locale.startsWith("ko")) return koKR;
  return enUS;
}

export function weatherLabelFor(
  code: number,
  isDay: boolean,
  localeOrZh: string | boolean = true,
): string {
  const locale =
    typeof localeOrZh === "string"
      ? localeOrZh
      : localeOrZh
        ? "zh-CN"
        : "en-US";
  const w = datetimeWeatherCopy(locale).weather;
  if (!isDay && (code === 0 || code === 1)) {
    return code === 0 ? w.nightClear : w.nightPartlyClear;
  }
  const byCode: [number[], string][] = [
    [[0], w.clear],
    [[1], w.mostlyClear],
    [[2], w.partlyCloudy],
    [[3], w.overcast],
    [[45, 48], w.fog],
    [[51, 53, 55, 56, 57], w.drizzle],
    [[61, 63, 65, 66, 67], w.rain],
    [[71, 73, 75, 77], w.snow],
    [[80, 81, 82], w.showers],
    [[85, 86], w.snowShowers],
    [[95, 96, 99], w.thunderstorm],
  ];
  return byCode.find(([codes]) => codes.includes(code))?.[1] ?? w.unknown;
}
