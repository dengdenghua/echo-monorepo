/**
 * Test-only and type-reexport barrel for full translation bundles.
 * Production modules must load locales lazily via `@/core/i18n/translations`
 * so all four language dictionaries stay code-split.
 */
export { enUS } from "./en-US";
export { zhCN } from "./zh-CN";
export { jaJP } from "./ja-JP";
export { koKR } from "./ko-KR";
export type { Translations } from "./types";
