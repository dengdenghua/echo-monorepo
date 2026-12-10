import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, type Mock } from "vitest";

export async function chooseManagementAction(name: string) {
  await userEvent.click(await screen.findByRole("button", { name: /^管理 / }));
  await userEvent.click(
    await screen.findByRole("menuitem", { name, exact: true }),
  );
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

export interface CapabilityMarketMocks {
  getCapabilityStatus: Mock;
  getCapabilityDeviceFlow: Mock;
  cancelCapabilityDeviceFlow: Mock;
  uninstallCapability: Mock;
  setCapabilityEnabled: Mock;
  getCapabilityInstallPlan: Mock;
  loadCapabilityIcon: Mock;
  oauthStatus: Mock;
}

export function resetCapabilityMarketMocks(mocks: CapabilityMarketMocks) {
  vi.clearAllMocks();
  window.localStorage.removeItem("echoai.plugin-category-collapse.v1");
  mocks.getCapabilityStatus.mockResolvedValue({
    connected: false,
    auth_mode: "token",
  });
  mocks.getCapabilityDeviceFlow.mockResolvedValue({
    connector_id: "cli-one",
    active: false,
    device_flow: null,
  });
  mocks.cancelCapabilityDeviceFlow.mockResolvedValue({
    cancelled: true,
    connector_id: "cli-one",
  });
  mocks.uninstallCapability.mockResolvedValue(undefined);
  mocks.setCapabilityEnabled.mockResolvedValue(undefined);
  mocks.getCapabilityInstallPlan.mockImplementation(
    async (capabilityId: string) => ({
      schema: "echo.capability_install_plan.v1",
      capability_id: capabilityId,
      kind: "codex",
      version: "1.0.0",
      host_api: ">=0",
      permissions: ["content.read"],
      auth_modes: [],
      dependencies: [],
      runtime_dependencies: [],
      changes: ["verify_publisher_signature"],
      permission_review_required: true,
      can_install: true,
      blockers: [],
      plan_id: `plan:${capabilityId}`,
    }),
  );
  mocks.loadCapabilityIcon.mockResolvedValue(
    "data:image/png;base64,b3JpZ2luYWwtaWNvbg==",
  );
  mocks.oauthStatus.mockResolvedValue({
    server: "tdx-finance",
    authorized: false,
  });
}
