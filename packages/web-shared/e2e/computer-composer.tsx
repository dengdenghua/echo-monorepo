// Standalone entry for the isolated composer test. No connection to a user session.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

import {
  ChatInputBox,
  type ChatInputBoxProps,
} from "@/components/workspace/chat-input-box";
import { I18nProvider } from "@/core/i18n/context";
import { setLocaleInCookie } from "@/core/i18n/cookies";
import { zhCN } from "@/core/i18n/locales";
import "@/styles/globals.css";

const receipts: Parameters<NonNullable<ChatInputBoxProps["onSubmit"]>>[0][] =
  [];
Object.assign(window, { receipts });
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
setLocaleInCookie("zh-CN");
createRoot(document.getElementById("mount")!).render(
  <QueryClientProvider client={client}>
    <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
      <MemoryRouter
        initialEntries={["/workspace/realtime/manual-review-draft"]}
      >
        <ChatInputBox
          allowAgentModes
          mode="react"
          executionEngine="echo"
          projectAgentMode="develop"
          threadId="manual-review-draft"
          onSubmit={(message) => {
            receipts.push(message);
          }}
        />
      </MemoryRouter>
    </I18nProvider>
  </QueryClientProvider>,
);
