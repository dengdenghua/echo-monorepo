export function listSeparatorForLocale(locale: string): string {
  return locale === "zh-CN" || locale === "ja-JP" ? "，" : ", ";
}
