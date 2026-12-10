import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvDlna,
  applyOmvNfsShare,
  applyOmvNfsShareRemove,
  applyOmvSharePrivilege,
  applyOmvSmbShare,
  applyOmvTimeMachine,
  applyOmvWebDav,
  fetchOmvDlnaStatus,
  fetchOmvTimeMachineStatus,
  fetchOmvWebDavStatus,
  planOmvDlna,
  planOmvNfsShare,
  planOmvNfsShareRemove,
  planOmvSharePrivilege,
  planOmvSmbShare,
  planOmvTimeMachine,
  planOmvWebDav,
} from "./omv";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("OMV sharing API client", () => {
  it("keeps share privilege preview and approved apply as separate requests", async () => {
    const desired = {
      schema: "echo.omv.share-privilege-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      principalType: "user" as const,
      principalName: "alice",
      permission: "readWrite" as const,
    };
    const plan = {
      schema: "echo.omv.share-privilege-plan.v1" as const,
      planId: "7".repeat(64),
      baseRevision: "6".repeat(64),
      operation: "update" as const,
      requiresApproval: true,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family",
        status: "OK",
      },
      principal: {
        type: desired.principalType,
        id: 1000,
        name: desired.principalName,
        before: "inherit" as const,
        after: desired.permission,
      },
      desired,
      changes: [
        {
          field: "permission" as const,
          before: "inherit" as const,
          after: desired.permission,
        },
      ],
      safety: {
        scope: "sharedFolderConfigPrivilege" as const,
        principal: "existingOmvUserOrGroup" as const,
        filesystemAcl: "notModified" as const,
        recursive: "never" as const,
        serviceDeploy: "sambaAndRsyncdWhenDirty" as const,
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
          JSON.stringify({
            ...plan,
            applied: true,
            verified: true,
            deployedServices: ["samba"],
          }),
          { status: 200 },
        ),
      );

    expect((await planOmvSharePrivilege(desired)).principal.before).toBe(
      "inherit",
    );
    expect(
      (
        await applyOmvSharePrivilege(
          desired,
          plan.planId,
          "one-shot-privilege-token",
        )
      ).verified,
    ).toBe(true);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/privileges/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/privileges/apply",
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
    ).toBe("one-shot-privilege-token");
  });

  it("keeps SMB preview and approved apply as separate requests", async () => {
    const desired = {
      schema: "echo.omv.smb-share-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      enabled: true,
      readOnly: true,
      browseable: true,
      recycleBin: true,
      comment: "Family share",
    };
    const plan = {
      schema: "echo.omv.smb-share-plan.v1",
      planId: "a".repeat(64),
      baseRevision: "b".repeat(64),
      operation: "create",
      requiresApproval: true,
      shareUuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family",
        status: "OK",
      },
      desired,
      changes: [],
      safety: { guestAccess: "disabled" },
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

    expect((await planOmvSmbShare(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvSmbShare(desired, plan.planId, "one-shot-token")).verified,
    ).toBe(true);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/smb/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/smb/apply",
    );
    const preview = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const apply = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(preview.method).toBe("POST");
    expect(JSON.parse(String(preview.body))).toEqual(desired);
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "one-shot-token",
    );
  });

  it("keeps Time Machine status, preview, and approved apply on bounded routes", async () => {
    const desired = {
      schema: "echo.storage.time-machine-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      enabled: true,
      owner: "alice",
      maximumBytes: 256 * 1024 ** 3,
    };
    const status = {
      schema: "echo.storage.time-machine-status.v1" as const,
      enabled: false,
      available: true,
      shares: [],
      source: "native" as const,
      readOnly: true as const,
    };
    const plan = {
      schema: "echo.storage.time-machine-plan.v1" as const,
      planId: "c".repeat(64),
      baseRevision: "d".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "TimeMachine",
        status: "MOUNTED",
      },
      desired,
      changes: [],
      safety: { protocol: "smb3-vfs-fruit" },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(status), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...plan, applied: true, verified: true }),
          { status: 200 },
        ),
      );

    expect((await fetchOmvTimeMachineStatus()).available).toBe(true);
    expect((await planOmvTimeMachine(desired)).planId).toBe(plan.planId);
    expect(
      (
        await applyOmvTimeMachine(
          desired,
          plan.planId,
          "one-shot-time-machine-token",
        )
      ).verified,
    ).toBe(true);

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/sharing/time-machine",
      "/api/appliance/omv/sharing/time-machine/plan",
      "/api/appliance/omv/sharing/time-machine/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "one-shot-time-machine-token",
    );
  });

  it("keeps DLNA status, preview, and approved apply on bounded routes", async () => {
    const desired = {
      schema: "echo.storage.dlna-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      enabled: true,
      mediaType: "pictures" as const,
    };
    const status = {
      schema: "echo.storage.dlna-status.v1" as const,
      enabled: false,
      active: false,
      available: true,
      port: 8200 as const,
      shares: [],
      source: "native" as const,
      readOnly: true as const,
    };
    const plan = {
      schema: "echo.storage.dlna-plan.v1" as const,
      planId: "e".repeat(64),
      baseRevision: "f".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Photos",
        status: "MOUNTED",
      },
      desired,
      changes: [{ field: "enabled" as const, before: false, after: true }],
      safety: { contentAccess: "selectedShareReadOnlyBind" },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(status), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...plan, applied: true, verified: true }),
          { status: 200 },
        ),
      );

    expect((await fetchOmvDlnaStatus()).available).toBe(true);
    expect((await planOmvDlna(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvDlna(desired, plan.planId, "one-shot-dlna-token"))
        .verified,
    ).toBe(true);

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/sharing/dlna",
      "/api/appliance/omv/sharing/dlna/plan",
      "/api/appliance/omv/sharing/dlna/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "one-shot-dlna-token",
    );
  });

  it("keeps WebDAV disabled-state reads and approved transitions on bounded routes", async () => {
    const desired = {
      schema: "echo.storage.webdav-desired.v1" as const,
      enabled: true,
    };
    const status = {
      schema: "echo.storage.webdav-status.v1" as const,
      enabled: false,
      active: false,
      available: true,
      endpoint: "/webdav/" as const,
      certificateEndpoint: "/api/appliance/tls/certificate" as const,
      publishedShares: [],
      registeredShareCount: 1,
      source: "native" as const,
      tlsRequired: true as const,
    };
    const plan = {
      schema: "echo.storage.webdav-plan.v1" as const,
      planId: "c".repeat(64),
      baseRevision: "d".repeat(64),
      operation: "enable" as const,
      requiresApproval: true,
      desired,
      changes: [{ field: "enabled" as const, before: false, after: true }],
      publishedShareCount: 1,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(status), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...plan, applied: true }), {
          status: 200,
        }),
      );

    expect((await fetchOmvWebDavStatus()).enabled).toBe(false);
    expect((await planOmvWebDav(desired)).operation).toBe("enable");
    expect(
      (await applyOmvWebDav(desired, plan.planId, "one-shot-webdav-token"))
        .applied,
    ).toBe(true);

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/sharing/webdav",
      "/api/appliance/omv/sharing/webdav/plan",
      "/api/appliance/omv/sharing/webdav/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "one-shot-webdav-token",
    );
  });

  it("keeps private NFS preview and approved apply as separate requests", async () => {
    const desired = {
      schema: "echo.omv.nfs-share-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      clientCidr: "192.168.1.0/24",
      readOnly: true,
      comment: "Family NFS",
    };
    const plan = {
      schema: "echo.omv.nfs-share-plan.v1" as const,
      planId: "e".repeat(64),
      baseRevision: "f".repeat(64),
      operation: "create" as const,
      requiresApproval: true,
      shareUuid: "99999999-8888-4777-8666-555555555555",
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family",
        status: "OK",
      },
      desired,
      changes: [],
      safety: {
        clientScope: "privateCidrOnly" as const,
        rootSquash: "required" as const,
        syncWrites: "required" as const,
        advancedOptions: "notManaged" as const,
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
          {
            status: 200,
          },
        ),
      );

    expect((await planOmvNfsShare(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvNfsShare(desired, plan.planId, "nfs-approval-token"))
        .verified,
    ).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/nfs/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/nfs/apply",
    );
    const apply = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "nfs-approval-token",
    );
  });

  it("keeps NFS rule removal data-preserving and approval-bound", async () => {
    const desired = {
      schema: "echo.omv.nfs-share-remove-desired.v1" as const,
      sharedFolderRef: "11111111-2222-4333-8444-555555555555",
      clientCidr: "192.168.1.0/24",
    };
    const plan = {
      schema: "echo.omv.nfs-share-remove-plan.v1" as const,
      planId: "a".repeat(64),
      baseRevision: "b".repeat(64),
      operation: "remove" as const,
      requiresApproval: true as const,
      shareUuid: "99999999-8888-4777-8666-555555555555",
      sharedFolder: {
        uuid: desired.sharedFolderRef,
        name: "Family",
        status: "MOUNTED",
      },
      desired,
      changes: [
        {
          field: "registration" as const,
          before: "managed" as const,
          after: "removed" as const,
        },
      ],
      safety: {
        export: "managedRuleOnly" as const,
        data: "preserved" as const,
        directory: "neverModified" as const,
        clientScope: "privateCidrOnly" as const,
        rollback: "exportsAndLiveTable" as const,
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

    expect((await planOmvNfsShareRemove(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvNfsShareRemove(desired, plan.planId, "nfs-remove-token"))
        .dataPreserved,
    ).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "/api/appliance/omv/sharing/nfs/remove/plan",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/api/appliance/omv/sharing/nfs/remove/apply",
    );
    const apply = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "nfs-remove-token",
    );
  });

});
