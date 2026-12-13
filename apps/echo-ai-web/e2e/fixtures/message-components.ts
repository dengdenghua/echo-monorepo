// Load through Vite so browser fixtures use the app's aliases and React instance.
export { default as React } from "react";
export { createRoot } from "react-dom/client";
export { I18nProvider } from "@/core/i18n/context";
export { loadTranslations } from "@/core/i18n/translations";
export { InlineVisual } from "@/components/workspace/messages/inline-visual";
export { MermaidBlock } from "@/components/workspace/messages/mermaid-block";
export { NativeUIMessages } from "@/components/workspace/messages/native-ui";
export {
  ThreadMetaContext,
  ThreadMessagesContext,
  ThreadValuesContext,
} from "@/components/workspace/messages/context";
import "@/styles/globals.css";
