import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvGroup,
  applyOmvSharedFolder,
  applyOmvSharedFolderDelete,
  applyOmvSharedFolderDetach,
  applyOmvSharedFolderRename,
  applyOmvUser,
  applyOmvUserPassword,
  fetchOmvFilesystems,
  fetchOmvHealth,
  fetchOmvSharePrivileges,
  fetchOmvSharingOverview,
  fetchOmvSmart,
  fetchOmvSmartDevices,
  fetchOmvStatus,
  fetchOmvStorageTopology,
  fetchOmvUpsStatus,
  planOmvGroup,
  planOmvSharedFolder,
  planOmvSharedFolderDelete,
  planOmvSharedFolderDetach,
  planOmvSharedFolderRename,
  planOmvUser,
  planOmvUserPassword,
} from "./omv";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("OMV read-only API client", () => {
  it("does not expose a raw route error when OMV integration is absent", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 }),
    );

    await expect(fetchOmvStatus()).rejects.toThrow("无法读取 OMV 接入状态");
  });

  it("reads status, filesystems and an encoded SMART device path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ configured: true, available: true, readOnly: true }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            state: "healthy",
            activeAlerts: [],
            readOnly: true,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ filesystems: [{ devicefile: "/dev/sda1" }] }),
          {
            status: 200,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            devices: [{ devicefile: "/dev/sda", health: "GOOD" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            devices: [{ devicefile: "/dev/md0", type: "raid1" }],
            arrays: [{ devicefile: "/dev/md0", status: "healthy" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sharedFolders: [{ uuid: "share-1", name: "Family" }],
            sharedFolderTargets: [],
            users: [{ name: "alice" }],
            groups: [],
            smb: { enabled: true, shares: [] },
            nfs: { enabled: false, shares: [] },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            privileges: [{ name: "alice", permission: "readWrite" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ smart: { devicefile: "/dev/disk/by-id/a" } }),
          {
            status: 200,
          },
        ),
      );

    expect(await fetchOmvStatus()).toMatchObject({ available: true });
    expect(await fetchOmvHealth()).toMatchObject({ state: "healthy" });
    expect(await fetchOmvFilesystems()).toHaveLength(1);
    expect(await fetchOmvSmartDevices()).toHaveLength(1);
    expect((await fetchOmvStorageTopology()).arrays).toHaveLength(1);
    expect((await fetchOmvSharingOverview()).users).toHaveLength(1);
    expect(
      (await fetchOmvSharePrivileges("11111111-2222-4333-8444-555555555555"))[0]
        ?.permission,
    ).toBe("readWrite");
    expect((await fetchOmvSmart("/dev/disk/by-id/a")).devicefile).toBe(
      "/dev/disk/by-id/a",
    );
    expect(fetchMock.mock.calls[7]?.[0]).toBe(
      "/api/appliance/omv/smart?devicefile=%2Fdev%2Fdisk%2Fby-id%2Fa",
    );
    expect(
      fetchMock.mock.calls.every(
        (call) => (call[1] as RequestInit).method == null,
      ),
    ).toBe(true);
  });

  it("reads the bounded local NUT UPS snapshot", async () => {
    const snapshot = {
      schemaVersion: 1,
      source: "nut",
      readOnly: true,
      configured: true,
      available: true,
      state: "ready",
      code: null,
      devices: [
        {
          name: "family-ups",
          available: true,
          state: "online",
          statusFlags: ["OL"],
          chargePercent: 100,
          runtimeSeconds: 3600,
          loadPercent: 25,
          inputVoltage: 230,
          outputVoltage: 230,
          batteryVoltage: 24,
          temperatureC: 30,
          manufacturer: "APC",
          model: "Back-UPS",
        },
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(snapshot), { status: 200 }),
      );

    expect(await fetchOmvUpsStatus()).toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/appliance/omv/power/ups",
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

  it("keeps group and family-user preview separate from approved apply", async () => {
    const groupDesired = {
      schema: "echo.omv.group-desired.v1" as const,
      name: "family",
      comment: "Family members",
    };
    const groupPlan = {
      schema: "echo.omv.group-plan.v1",
      planId: "5".repeat(64),
      baseRevision: "3".repeat(64),
      operation: "create",
      requiresApproval: true,
      desired: groupDesired,
      changes: [],
      safety: {},
    };
    const userDesired = {
      schema: "echo.omv.user-desired.v1" as const,
      name: "mother",
      displayName: "Mother",
      password: "Echo-Family-2026!",
      groups: ["family"],
    };
    const userPlan = {
      schema: "echo.omv.user-plan.v1",
      planId: "4".repeat(64),
      baseRevision: "2".repeat(64),
      operation: "create",
      requiresApproval: true,
      desired: {
        schema: userDesired.schema,
        name: userDesired.name,
        displayName: userDesired.displayName,
        groups: userDesired.groups,
        passwordBound: true,
      },
      changes: [],
      safety: {},
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(groupPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...groupPlan, applied: true, verified: true }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(userPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...userPlan, applied: true, verified: true }),
          { status: 200 },
        ),
      );

    expect((await planOmvGroup(groupDesired)).planId).toBe(groupPlan.planId);
    await applyOmvGroup(groupDesired, groupPlan.planId, "group-token");
    const safePlan = await planOmvUser(userDesired);
    await applyOmvUser(userDesired, userPlan.planId, "user-token");

    expect(JSON.stringify(safePlan)).not.toContain(userDesired.password);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/accounts/groups/plan",
      "/api/appliance/omv/accounts/groups/apply",
      "/api/appliance/omv/accounts/users/plan",
      "/api/appliance/omv/accounts/users/apply",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual(
      userDesired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({
      desired: userDesired,
      planId: userPlan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("group-token");
    expect(
      (fetchMock.mock.calls[3]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("user-token");
  });

  it("keeps a replacement member password inside preview and approved apply requests", async () => {
    const desired = {
      schema: "echo.omv.user-password-desired.v1" as const,
      name: "mother",
      password: "Replacement-Family-2026!",
    };
    const plan = {
      schema: "echo.omv.user-password-plan.v1" as const,
      planId: "6".repeat(64),
      baseRevision: "7".repeat(64),
      operation: "resetPassword" as const,
      requiresApproval: true as const,
      desired: {
        schema: desired.schema,
        name: desired.name,
        passwordBound: true as const,
      },
      changes: [
        {
          field: "password" as const,
          before: "currentCredential" as const,
          after: "replacementCredential" as const,
        },
      ],
      safety: {
        scope: "existingConstrainedNormalOmvUser" as const,
        password: "hmacBoundNeverReturnedOrAudited" as const,
        accountFields: "preservedAndVerified" as const,
        loginShell: "nologin" as const,
        sshKeys: "none" as const,
        rollback: "notAvailableAfterAcceptedSecretRpc" as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...plan, applied: true, verified: true }),
          { status: 200 },
        ),
      );

    const preview = await planOmvUserPassword(desired);
    await applyOmvUserPassword(desired, plan.planId, "password-reset-token");

    expect(JSON.stringify(preview)).not.toContain(desired.password);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/accounts/users/password/plan",
      "/api/appliance/omv/accounts/users/password/apply",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(
      desired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("password-reset-token");
  });

  it("keeps shared-folder preview and approved create as separate requests", async () => {
    const desired = {
      schema: "echo.omv.shared-folder-desired.v1" as const,
      mountPointRef: "11111111-2222-4333-8444-555555555555",
      name: "Family_Photos",
      comment: "Family photos",
    };
    const plan = {
      schema: "echo.omv.shared-folder-plan.v1" as const,
      planId: "1".repeat(64),
      baseRevision: "2".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      shareUuid: "22222222-3333-4444-8555-666666666666",
      target: {
        mountPointRef: desired.mountPointRef,
        filesystemUuid: "33333333-4444-4555-8666-777777777777",
        label: "Data",
        type: "ext4",
        sizeBytes: 2 * 1024 ** 4,
        availableBytes: 1024 ** 4,
        readOnly: false as const,
      },
      desired,
      changes: [
        { field: "name" as const, before: null, after: desired.name },
        { field: "comment" as const, before: null, after: desired.comment },
      ],
      safety: {
        filesystem: "existingMountedWritableOnly" as const,
        relativePath: "derivedFromPortableName" as const,
        directoryMode: "2770UsersGroup" as const,
        acl: "notManaged" as const,
        update: "notManaged" as const,
        delete: "notManaged" as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...plan, applied: true, verified: true }),
          { status: 200 },
        ),
      );

    expect((await planOmvSharedFolder(desired)).planId).toBe(plan.planId);
    expect(
      (
        await applyOmvSharedFolder(
          desired,
          plan.planId,
          "one-shot-folder-token",
        )
      ).verified,
    ).toBe(true);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/apply",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(
      desired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("one-shot-folder-token");
  });

  it("keeps shared-folder rename data-preserving and approval-bound", async () => {
    const desired = {
      schema: "echo.omv.shared-folder-rename-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      name: "Family_Archive",
    };
    const plan = {
      schema: "echo.omv.shared-folder-rename-plan.v1" as const,
      planId: "8".repeat(64),
      baseRevision: "9".repeat(64),
      operation: "rename" as const,
      requiresApproval: true,
      shareUuid: desired.sharedFolderRef,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family_Photos",
        comment: "Family photos",
        relativePath: "Family_Photos",
        device: "/dev/sdb1",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "name" as const,
          before: "Family_Photos",
          after: desired.name,
        },
      ],
      safety: {
        filesystem: "sameMountedWritableVolume" as const,
        data: "preserved" as const,
        identity: "uuidPreserved" as const,
        acl: "preservedWithDirectory" as const,
        dependentShares: "mustBeAbsent" as const,
        rollback: "directoryAndRegistry" as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...plan,
            applied: true,
            verified: true,
            dataPreserved: true,
          }),
          { status: 200 },
        ),
      );

    expect((await planOmvSharedFolderRename(desired)).planId).toBe(plan.planId);
    expect(
      (
        await applyOmvSharedFolderRename(
          desired,
          plan.planId,
          "one-shot-rename-token",
        )
      ).dataPreserved,
    ).toBe(true);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/rename/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/rename/apply",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(
      desired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("one-shot-rename-token");
  });

  it("keeps data-preserving shared-folder detach preview and apply separate", async () => {
    const desired = {
      schema: "echo.omv.shared-folder-detach-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      preserveData: true as const,
    };
    const plan = {
      schema: "echo.omv.shared-folder-detach-plan.v1" as const,
      planId: "4".repeat(64),
      baseRevision: "5".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid: desired.sharedFolderRef,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family_Photos",
        comment: "Family photos",
        relativePath: "Family_Photos",
        device: "/dev/sdb1",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "detached" as const,
        },
      ],
      safety: {
        data: "preserved" as const,
        directory: "neverDeleted" as const,
        dependentShares: "mustBeAbsent" as const,
        acl: "untouched" as const,
        rollback: "registryOnly" as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...plan,
            applied: true,
            verified: true,
            dataPreserved: true,
          }),
          { status: 200 },
        ),
      );

    expect((await planOmvSharedFolderDetach(desired)).planId).toBe(plan.planId);
    expect(
      (
        await applyOmvSharedFolderDetach(
          desired,
          plan.planId,
          "one-shot-detach-token",
        )
      ).dataPreserved,
    ).toBe(true);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/detach/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/folders/detach/apply",
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(
      desired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("one-shot-detach-token");
  });

  it("keeps empty-folder deletion behind preview and one-shot approval", async () => {
    const desired = {
      schema: "echo.omv.shared-folder-delete-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      emptyOnly: true as const,
    };
    const plan = {
      schema: "echo.omv.shared-folder-delete-plan.v1" as const,
      planId: "6".repeat(64),
      baseRevision: "7".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid: desired.sharedFolderRef,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Empty_Drop",
        comment: "Temporary share",
        relativePath: "Empty_Drop",
        device: "/dev/sdb1",
        status: "MOUNTED",
        inUse: true,
        supportsAcl: true,
      },
      desired,
      changes: [
        {
          field: "directory" as const,
          before: "empty" as const,
          after: "deleted" as const,
        },
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "removed" as const,
        },
      ],
      safety: {
        data: "emptyDirectoryOnly" as const,
        directory: "deleted" as const,
        dependentShares: "mustBeAbsent" as const,
        recursive: "never" as const,
        mount: "mountedWritableOnly" as const,
        rollback: "registryAndEmptyDirectory" as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...plan,
            applied: true,
            verified: true,
            directoryDeleted: true,
            dataDeleted: false,
          }),
          { status: 200 },
        ),
      );

    expect((await planOmvSharedFolderDelete(desired)).planId).toBe(plan.planId);
    expect(
      (
        await applyOmvSharedFolderDelete(
          desired,
          plan.planId,
          "one-shot-delete-token",
        )
      ).directoryDeleted,
    ).toBe(true);

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/sharing/folders/delete/plan",
      "/api/appliance/omv/sharing/folders/delete/apply",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual(
      desired,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect(
      (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)[
        "X-Echo-Approval"
      ],
    ).toBe("one-shot-delete-token");
  });

});
