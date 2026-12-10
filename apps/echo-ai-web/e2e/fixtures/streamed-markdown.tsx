import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales";
import { MarkdownContent } from "@/components/workspace/messages/markdown-content";
import { LocalizedStreamdown } from "@/components/ai-elements/streamdown-host";
import "@/styles/globals.css";

const root = createRoot(document.getElementById("root")!);
const client = new QueryClient();
Object.assign(window, {
  renderMarkdown(content: string, isLoading: boolean, nativeControls = false) {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
            {nativeControls ? (
              <LocalizedStreamdown>{content}</LocalizedStreamdown>
            ) : (
              <MarkdownContent content={content} isLoading={isLoading} />
            )}
          </I18nProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  },
});
