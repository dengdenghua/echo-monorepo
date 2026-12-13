import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Locale } from "@/core/i18n/locale";
import { ORG_COPY } from "@/core/organizations/copy";
import { renderWithProviders } from "@/test/harness";
import { OrgDriveNavigation } from "./org-drive-navigation";
import { useOrgAction } from "./use-org-action";

function Navigation({ locale }: { locale: Locale }) {
  const copy = ORG_COPY[locale];
  const action = useOrgAction(copy, vi.fn());
  return (
    <OrgDriveNavigation
      orgId="org-1"
      departments={[]}
      channels={[]}
      manage
      copy={copy}
      action={action}
      viewMode="files"
      driveId="builtin"
      space="shared"
      effectiveScopeId=""
      mounts={[]}
      refreshMounts={vi.fn()}
      selectBuiltinSpace={vi.fn()}
      selectExternalMount={vi.fn()}
      openTrash={vi.fn()}
    />
  );
}

describe("Drive navigation", () => {
  it.each([
    ["en-US", "Drive name", "Save and mount"],
    ["zh-CN", "挂载盘名称", "保存并挂载"],
    ["ja-JP", "ドライブ名", "保存してマウント"],
    ["ko-KR", "드라이브 이름", "저장 후 마운트"],
  ] as const)("localizes drive setup in %s", (locale, name, save) => {
    renderWithProviders(<Navigation locale={locale} />, { locale });
    fireEvent.click(screen.getByRole("button", { name: ORG_COPY[locale].driveMountAdd }));
    expect(screen.getByLabelText(name)).toBeVisible();
    expect(screen.getByRole("button", { name: save })).toBeVisible();
  });
});
