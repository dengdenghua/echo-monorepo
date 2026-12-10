import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOmvBtrfsRaid1,
  applyOmvBtrfsReplace,
  applyOmvBtrfsScrub,
  applyOmvBtrfsScrubSchedule,
  applyOmvExt4Volume,
  applyOmvMdRaid1,
  applyOmvZfsMirror,
  applyOmvZfsMirrorReplace,
  applyOmvZfsPoolExport,
  applyOmvZfsPoolImport,
  applyOmvZfsScrub,
  fetchOmvBtrfsMaintenance,
  fetchOmvBtrfsRaid1Candidates,
  fetchOmvBtrfsReplacementCandidates,
  fetchOmvBtrfsScrubSchedule,
  fetchOmvExt4VolumeCandidates,
  fetchOmvMdRaid1Candidates,
  fetchOmvZfsImportCandidates,
  fetchOmvZfsMaintenance,
  fetchOmvZfsMirrorCandidates,
  fetchOmvZfsMirrorReplacementCandidates,
  fetchOmvZfsPools,
  planOmvBtrfsRaid1,
  planOmvBtrfsReplace,
  planOmvBtrfsScrub,
  planOmvBtrfsScrubSchedule,
  planOmvExt4Volume,
  planOmvMdRaid1,
  planOmvZfsMirror,
  planOmvZfsMirrorReplace,
  planOmvZfsPoolExport,
  planOmvZfsPoolImport,
  planOmvZfsScrub,
} from "./omv";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("OMV volume & RAID API client", () => {
  it("keeps ZFS candidate read, destructive preview and approved apply separate", async () => {
    const desired = {
      schema: "echo.omv.zfs-mirror-desired.v1" as const,
      name: "family",
      devices: ["/dev/sdb", "/dev/sdc"] as [string, string],
      dataLossConfirmed: true as const,
    };
    const plan = {
      schema: "echo.omv.zfs-mirror-plan.v1" as const,
      planId: "f".repeat(64),
      baseRevision: "e".repeat(64),
      operation: "create" as const,
      requiresApproval: true as const,
      desired,
      devices: [
        {
          devicefile: "/dev/sdb",
          sizeBytes: 8 * 1024 ** 3,
          serial: "disk-b",
          wwn: null,
          model: "QEMU HARDDISK",
        },
        {
          devicefile: "/dev/sdc",
          sizeBytes: 8 * 1024 ** 3,
          serial: "disk-c",
          wwn: null,
          model: "QEMU HARDDISK",
        },
      ] as const,
      mountpoint: "/data/family",
      safety: {
        destructive: true as const,
        dataLossConfirmed: true as const,
        layout: "twoDiskMirrorOnly" as const,
        devices: "wholeBlankNonRemovableWithPersistentIdentity" as const,
        force: false as const,
        rollback: "bestEffortPoolDestroyBeforeHandoff" as const,
        unsupported: ["expand"],
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ devices: plan.devices }), {
          status: 200,
        }),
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

    expect(await fetchOmvZfsMirrorCandidates()).toHaveLength(2);
    expect((await planOmvZfsMirror(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvZfsMirror(desired, plan.planId, "zfs-approval-token"))
        .verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/pools/zfs-mirror/candidates",
      "/api/appliance/omv/pools/zfs-mirror/plan",
      "/api/appliance/omv/pools/zfs-mirror/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "zfs-approval-token",
    );
  });

  it("keeps md RAID1 candidate read, destructive preview and approved apply separate", async () => {
    const desired = {
      schema: "echo.omv.mdraid1-desired.v1" as const,
      name: "family",
      devices: ["/dev/sdb", "/dev/sdc"] as [string, string],
      dataLossConfirmed: true as const,
    };
    const devices = [
      {
        devicefile: "/dev/sdb",
        sizeBytes: 8 * 1024 ** 3,
        serial: "disk-b",
        wwn: null,
        model: "QEMU HARDDISK",
      },
      {
        devicefile: "/dev/sdc",
        sizeBytes: 8 * 1024 ** 3,
        serial: "disk-c",
        wwn: null,
        model: "QEMU HARDDISK",
      },
    ] as const;
    const plan = {
      schema: "echo.omv.mdraid1-plan.v1" as const,
      planId: "d".repeat(64),
      baseRevision: "c".repeat(64),
      operation: "create" as const,
      target: "/dev/md/echo-family",
      requiresApproval: true as const,
      desired,
      devices,
      usableBytes: 8 * 1024 ** 3,
      filesystemCreated: false as const,
      safety: {
        destructive: true as const,
        dataLossConfirmed: true as const,
        layout: "twoDiskRaid1Only" as const,
        devices: "wholeBlankNonRemovableWithPersistentIdentity" as const,
        force: false as const,
        degradedStart: false as const,
        filesystemCreated: false as const,
        unsupported: ["filesystemCreate", "mount"],
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ devices }), { status: 200 }),
      )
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

    expect(await fetchOmvMdRaid1Candidates()).toHaveLength(2);
    expect((await planOmvMdRaid1(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvMdRaid1(desired, plan.planId, "mdraid-approval-token"))
        .verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/arrays/mdraid1/candidates",
      "/api/appliance/omv/arrays/mdraid1/plan",
      "/api/appliance/omv/arrays/mdraid1/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "mdraid-approval-token",
    );
  });

  it("binds Btrfs creation, scrub and replacement to distinct endpoints", async () => {
    const createDesired = {
      schema: "echo.omv.btrfs-raid1-desired.v1" as const,
      name: "family",
      devices: ["/dev/sdb", "/dev/sdc"] as [string, string],
      dataLossConfirmed: true as const,
    };
    const createPlan = {
      schema: "echo.omv.btrfs-raid1-plan.v1",
      planId: "b".repeat(64),
      desired: createDesired,
    };
    const scrubDesired = {
      schema: "echo.omv.btrfs-scrub-desired.v1" as const,
      filesystemUuid: "11111111-2222-3333-4444-555555555555",
      operation: "start" as const,
    };
    const scrubPlan = {
      schema: "echo.omv.btrfs-scrub-plan.v1",
      planId: "c".repeat(64),
      desired: scrubDesired,
    };
    const replaceDesired = {
      schema: "echo.omv.btrfs-replace-desired.v1" as const,
      filesystemUuid: scrubDesired.filesystemUuid,
      missingDevid: 2,
      replacementDevice: "/dev/sdd",
      dataPreserved: true as const,
    };
    const replacePlan = {
      schema: "echo.omv.btrfs-replace-plan.v1",
      planId: "d".repeat(64),
      desired: replaceDesired,
    };
    const devices = [{ devicefile: "/dev/sdb" }, { devicefile: "/dev/sdc" }];
    const filesystems = [{ filesystem: { uuid: scrubDesired.filesystemUuid } }];
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ devices }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(createPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ...createPlan, applied: true, verified: true }),
          {
            status: 200,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ filesystems }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(scrubPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...scrubPlan,
            applied: true,
            verified: true,
            maintenanceState: "scrubbing",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ replacements: [{ filesystem: {} }] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(replacePlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...replacePlan,
            applied: true,
            verified: true,
            maintenanceState: "replacing",
          }),
          { status: 200 },
        ),
      );

    expect(await fetchOmvBtrfsRaid1Candidates()).toHaveLength(2);
    expect((await planOmvBtrfsRaid1(createDesired)).planId).toBe(
      createPlan.planId,
    );
    expect(
      (
        await applyOmvBtrfsRaid1(
          createDesired,
          createPlan.planId,
          "create-token",
        )
      ).verified,
    ).toBe(true);
    expect(await fetchOmvBtrfsMaintenance()).toEqual(filesystems);
    expect((await planOmvBtrfsScrub(scrubDesired)).planId).toBe(
      scrubPlan.planId,
    );
    expect(
      (await applyOmvBtrfsScrub(scrubDesired, scrubPlan.planId, "scrub-token"))
        .maintenanceState,
    ).toBe("scrubbing");
    expect(await fetchOmvBtrfsReplacementCandidates()).toHaveLength(1);
    expect((await planOmvBtrfsReplace(replaceDesired)).planId).toBe(
      replacePlan.planId,
    );
    expect(
      (
        await applyOmvBtrfsReplace(
          replaceDesired,
          replacePlan.planId,
          "replace-token",
        )
      ).maintenanceState,
    ).toBe("replacing");
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/volumes/btrfs-raid1/candidates",
      "/api/appliance/omv/volumes/btrfs-raid1/plan",
      "/api/appliance/omv/volumes/btrfs-raid1/apply",
      "/api/appliance/omv/volumes/btrfs-raid1/maintenance",
      "/api/appliance/omv/volumes/btrfs-raid1/scrub/plan",
      "/api/appliance/omv/volumes/btrfs-raid1/scrub/apply",
      "/api/appliance/omv/volumes/btrfs-raid1/replacement-candidates",
      "/api/appliance/omv/volumes/btrfs-raid1/replace/plan",
      "/api/appliance/omv/volumes/btrfs-raid1/replace/apply",
    ]);
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).headers).toMatchObject(
      {
        "X-Echo-Approval": "create-token",
      },
    );
    expect((fetchMock.mock.calls[5]?.[1] as RequestInit).headers).toMatchObject(
      {
        "X-Echo-Approval": "scrub-token",
      },
    );
    expect((fetchMock.mock.calls[8]?.[1] as RequestInit).headers).toMatchObject(
      {
        "X-Echo-Approval": "replace-token",
      },
    );
  });

  it("keeps Btrfs scrub schedule read, preview, and approved apply separate", async () => {
    const desired = {
      schema: "echo.btrfs-scrub-schedule-desired.v1" as const,
      enabled: true,
    };
    const status = {
      schemaVersion: 1 as const,
      enabled: false,
      configured: false,
      schedulerInstalled: true,
      source: "localPolicy" as const,
      operation: "scrub" as const,
      scope: "echoManagedHealthyBtrfsRaid1Only" as const,
      schedule: "monthly",
    };
    const plan = {
      schema: desired.schema,
      planId: "8".repeat(64),
      operation: "enable" as const,
      requiresApproval: true,
      current: { schemaVersion: 1 as const, enabled: false },
      desired: { schemaVersion: 1 as const, enabled: true },
      configured: false,
      schedulerInstalled: true,
      scrubAction: "scrub" as const,
      scope: status.scope,
      schedule: status.schedule,
      safety: {
        replicaRepair: true as const,
        ioLoad: "high" as const,
        degradedFilesystems: "skipped" as const,
        readOnlyFilesystems: "skipped" as const,
        knownDeviceErrors: "skipped" as const,
        activeMaintenance: "skipped" as const,
        force: false as const,
        cancel: false as const,
      },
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
          {
            status: 200,
          },
        ),
      );

    expect((await fetchOmvBtrfsScrubSchedule()).enabled).toBe(false);
    expect((await planOmvBtrfsScrubSchedule(desired)).operation).toBe("enable");
    expect(
      (await applyOmvBtrfsScrubSchedule(desired, plan.planId, "schedule-token"))
        .verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule",
      "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule/plan",
      "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule/apply",
    ]);
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).headers).toMatchObject(
      {
        "X-Echo-Approval": "schedule-token",
      },
    );
  });

  it("keeps EXT4 candidate read, destructive preview and approved apply separate", async () => {
    const array = {
      name: "array1",
      devicefile: "/dev/md/echo-array1",
      uuid: "11111111:22222222:33333333:44444444",
      level: "raid1" as const,
      devices: ["/dev/sdb", "/dev/sdc"],
      filesystem: null,
    };
    const desired = {
      schema: "echo.omv.ext4-volume-desired.v1" as const,
      arrayUuid: array.uuid,
      name: "family",
      dataLossConfirmed: true as const,
    };
    const plan = {
      schema: "echo.omv.ext4-volume-plan.v1" as const,
      planId: "a".repeat(64),
      baseRevision: "b".repeat(64),
      operation: "createAndMount" as const,
      requiresApproval: true as const,
      desired,
      array,
      mountpoint: "/data/family",
      safety: {
        destructive: true as const,
        dataLossConfirmed: true as const,
        source: "healthyBlankEchoManagedMdRaid1Only" as const,
        filesystem: "ext4Only" as const,
        mountRoot: "/data",
        persistentIdentity: "filesystemUuid" as const,
        force: false as const,
      },
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ arrays: [array] }), { status: 200 }),
      )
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

    expect(await fetchOmvExt4VolumeCandidates()).toEqual([array]);
    expect((await planOmvExt4Volume(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvExt4Volume(desired, plan.planId, "ext4-token")).verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/volumes/ext4/candidates",
      "/api/appliance/omv/volumes/ext4/plan",
      "/api/appliance/omv/volumes/ext4/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "ext4-token",
    );
  });

  it("keeps ZFS export/import discovery, preview and approvals separate", async () => {
    const pool = {
      name: "family",
      poolGuid: "15451357997522795478",
      health: "ONLINE",
      sizeBytes: 16 * 1024 ** 3,
      rootMountpoint: "/data/family",
      datasetCount: 1,
      mountedCount: 1,
      safeToExport: true as const,
    };
    const candidate = {
      name: "archive",
      poolGuid: "9876543210123456789",
      state: "ONLINE",
      layout: "mirror" as const,
      configHash: "c".repeat(64),
      safeToImport: true as const,
    };
    const exportDesired = {
      schema: "echo.omv.zfs-pool-export-desired.v1" as const,
      name: pool.name,
      poolGuid: pool.poolGuid,
      dataPreserved: true as const,
    };
    const importDesired = {
      schema: "echo.omv.zfs-pool-import-desired.v1" as const,
      name: candidate.name,
      poolGuid: candidate.poolGuid,
      mountPolicy: "echoDataRootOnly" as const,
    };
    const exportPlan = {
      schema: "echo.omv.zfs-pool-export-plan.v1",
      planId: "1".repeat(64),
      operation: "export",
      desired: exportDesired,
    };
    const importPlan = {
      schema: "echo.omv.zfs-pool-import-plan.v1",
      planId: "2".repeat(64),
      operation: "import",
      desired: importDesired,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ pools: [pool] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ pools: [candidate] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(exportPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...exportPlan, verified: true }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(importPlan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...importPlan, verified: true }), {
          status: 200,
        }),
      );

    expect(await fetchOmvZfsPools()).toEqual([pool]);
    expect(await fetchOmvZfsImportCandidates()).toEqual([candidate]);
    expect((await planOmvZfsPoolExport(exportDesired)).planId).toBe(
      exportPlan.planId,
    );
    expect(
      (
        await applyOmvZfsPoolExport(
          exportDesired,
          exportPlan.planId,
          "export-token",
        )
      ).verified,
    ).toBe(true);
    expect((await planOmvZfsPoolImport(importDesired)).planId).toBe(
      importPlan.planId,
    );
    expect(
      (
        await applyOmvZfsPoolImport(
          importDesired,
          importPlan.planId,
          "import-token",
        )
      ).verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/pools/zfs",
      "/api/appliance/omv/pools/zfs/import-candidates",
      "/api/appliance/omv/pools/zfs/export/plan",
      "/api/appliance/omv/pools/zfs/export/apply",
      "/api/appliance/omv/pools/zfs/import/plan",
      "/api/appliance/omv/pools/zfs/import/apply",
    ]);
    expect((fetchMock.mock.calls[3]?.[1] as RequestInit).headers).toMatchObject(
      { "X-Echo-Approval": "export-token" },
    );
    expect((fetchMock.mock.calls[5]?.[1] as RequestInit).headers).toMatchObject(
      { "X-Echo-Approval": "import-token" },
    );
  });

  it("reads ZFS maintenance and keeps scrub preview separate from approved start", async () => {
    const desired = {
      schema: "echo.omv.zfs-scrub-desired.v1" as const,
      name: "family",
      poolGuid: "15451357997522795478",
      operation: "start" as const,
    };
    const scan = {
      kind: "none" as const,
      state: "idle" as const,
      progressPercent: null,
      errors: null,
      summaryHash: "a".repeat(64),
    };
    const maintenance = {
      pool: {
        name: "family",
        poolGuid: desired.poolGuid,
        health: "ONLINE",
        sizeBytes: 16 * 1024 ** 3,
      },
      rootMountpoint: "/data/family",
      scan,
      canStartScrub: true,
    };
    const plan = {
      schema: "echo.omv.zfs-scrub-plan.v1",
      planId: "8".repeat(64),
      operation: "start",
      desired,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ pools: [maintenance] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(plan), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...plan,
            applied: true,
            verified: true,
            maintenanceState: "scrubbing",
          }),
          { status: 200 },
        ),
      );

    expect(await fetchOmvZfsMaintenance()).toEqual([maintenance]);
    expect((await planOmvZfsScrub(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvZfsScrub(desired, plan.planId, "scrub-token"))
        .maintenanceState,
    ).toBe("scrubbing");
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/pools/zfs/maintenance",
      "/api/appliance/omv/pools/zfs/scrub/plan",
      "/api/appliance/omv/pools/zfs/scrub/apply",
    ]);
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).headers).toMatchObject(
      { "X-Echo-Approval": "scrub-token" },
    );
  });

  it("binds ZFS mirror replacement discovery and apply to the failed vdev GUID", async () => {
    const replacement = {
      pool: {
        name: "family",
        poolGuid: "15451357997522795478",
        health: "DEGRADED",
        sizeBytes: 16 * 1024 ** 3,
      },
      layout: "twoDiskMirror" as const,
      replaceableMember: {
        slot: 2,
        vdevGuid: "2222222222222222222",
        state: "UNAVAIL" as const,
      },
      minimumReplacementBytes: 16 * 1024 ** 3,
      replacementDevices: [
        {
          devicefile: "/dev/sdd",
          sizeBytes: 20 * 1024 ** 3,
          serial: "disk-d",
          wwn: null,
          model: "QEMU HARDDISK",
        },
      ],
    };
    const desired = {
      schema: "echo.omv.zfs-mirror-replace-desired.v1" as const,
      name: "family",
      poolGuid: "15451357997522795478",
      oldVdevGuid: "2222222222222222222",
      replacementDevice: "/dev/sdd",
      dataPreserved: true as const,
    };
    const plan = {
      schema: "echo.omv.zfs-mirror-replace-plan.v1",
      planId: "7".repeat(64),
      operation: "replace",
      desired,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ replacements: [replacement] }), {
          status: 200,
        }),
      )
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

    expect(await fetchOmvZfsMirrorReplacementCandidates()).toEqual([
      replacement,
    ]);
    expect((await planOmvZfsMirrorReplace(desired)).planId).toBe(plan.planId);
    expect(
      (await applyOmvZfsMirrorReplace(desired, plan.planId, "replace-token"))
        .verified,
    ).toBe(true);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/appliance/omv/pools/zfs-mirror/replacement-candidates",
      "/api/appliance/omv/pools/zfs-mirror/replace/plan",
      "/api/appliance/omv/pools/zfs-mirror/replace/apply",
    ]);
    const apply = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(JSON.parse(String(apply.body))).toEqual({
      desired,
      planId: plan.planId,
    });
    expect((apply.headers as Record<string, string>)["X-Echo-Approval"]).toBe(
      "replace-token",
    );
  });
});
