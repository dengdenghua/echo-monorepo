import { vi } from "vitest";
import { fetchEchoAccounts } from "./accounts";
import { requestHighRiskApproval } from "./approval";
import {
  fetchOmvDlnaStatus,
  fetchOmvFilesystems,
  fetchOmvSharePrivileges,
  fetchOmvSharingOverview,
  fetchOmvStatus,
  fetchOmvTimeMachineStatus,
  fetchOmvWebDavStatus,
} from "./omv";

export const shareUuid = "11111111-2222-4333-8444-555555555555";
export const filesystemUuid = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";

export function resetOmvSharingMocks() {
  vi.resetAllMocks();
  vi.mocked(fetchOmvStatus).mockResolvedValue({
    configured: true,
    available: true,
    readOnly: true,
    adminUrl: "https://nas.example.test",
    capabilities: [],
  });
  vi.mocked(fetchOmvSharingOverview).mockResolvedValue({
    sharedFolders: [
      {
        uuid: shareUuid,
        name: "Family",
        comment: "Family files",
        relativePath: "Family/",
        device: "/dev/md0",
        status: "OK",
        inUse: true,
        supportsAcl: true,
      },
    ],
    sharedFolderTargets: [
      {
        mountPointRef: "99999999-8888-4777-8666-555555555555",
        filesystemUuid,
        label: "Family volume",
        type: "ext4",
        sizeBytes: 2 * 1024 ** 4,
        availableBytes: 1024 ** 4,
        readOnly: false,
      },
    ],
    users: [
      {
        name: "alice",
        uid: 1000,
        gid: 100,
        comment: "Alice",
        groups: ["users"],
      },
    ],
    groups: [{ name: "users", gid: 100, members: ["alice"] }],
    smb: {
      enabled: true,
      shares: [
        {
          uuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          sharedFolderRef: shareUuid,
          sharedFolderName: "Family",
          enabled: true,
          readOnly: false,
          guest: "no",
          browseable: true,
          recycleBin: false,
          comment: "Home share",
        },
      ],
    },
    nfs: { enabled: false, shares: [] },
  });
  vi.mocked(fetchOmvFilesystems).mockResolvedValue([
    {
      devicefile: "/dev/md0",
      parentdevicefile: null,
      uuid: filesystemUuid,
      label: "Family",
      type: "ext4",
      mountpoint: "Family",
      sizeBytes: 2 * 1024 ** 4,
      availableBytes: 1024 ** 4,
      usedPercent: 50,
      readOnly: false,
      supportsAcl: true,
      supportsQuota: true,
    },
  ]);
  vi.mocked(fetchOmvSharePrivileges).mockResolvedValue([
    {
      type: "user",
      id: 1000,
      name: "alice",
      permission: "readWrite",
    },
  ]);
  vi.mocked(fetchOmvTimeMachineStatus).mockResolvedValue({
    schema: "echo.storage.time-machine-status.v1",
    enabled: false,
    available: true,
    shares: [],
    source: "native",
    readOnly: true,
  });
  vi.mocked(fetchOmvDlnaStatus).mockResolvedValue({
    schema: "echo.storage.dlna-status.v1",
    enabled: false,
    active: false,
    available: true,
    port: 8200,
    shares: [],
    source: "native",
    readOnly: true,
  });
  vi.mocked(fetchOmvWebDavStatus).mockResolvedValue({
    schema: "echo.storage.webdav-status.v1",
    enabled: false,
    active: false,
    available: true,
    endpoint: "/webdav/",
    certificateEndpoint: "/api/appliance/tls/certificate",
    publishedShares: [],
    registeredShareCount: 1,
    source: "native",
    tlsRequired: true,
  });
  vi.mocked(fetchEchoAccounts).mockResolvedValue({
    schema: "echo.account-directory.v1",
    accounts: [
      {
        username: "admin",
        displayName: "管理员",
        role: "admin",
        omvUsername: null,
        active: true,
      },
    ],
    canManage: true,
  });
  vi.mocked(requestHighRiskApproval).mockResolvedValue({
    approvalToken: "approval-token",
    expiresIn: 90,
    action: "omv.smb.apply",
    target: "a".repeat(64),
  });
}