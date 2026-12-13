import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, test } from "vitest";

import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales/zh-CN";

import { RouteTitle } from "./route-title";

function renderTitle(path: string) {
  return render(
    <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
      <MemoryRouter initialEntries={[path]}>
        <RouteTitle />
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("RouteTitle", () => {
  test("sets document title for knowledge workspace", () => {
    renderTitle("/workspace/knowledge");
    expect(document.title).toBe("知识库 - ECHO AI");
  });

  test("sets document title for observability workspace", () => {
    renderTitle("/workspace/observability");
    expect(document.title).toBe("运行监控 - ECHO AI");
  });
});
