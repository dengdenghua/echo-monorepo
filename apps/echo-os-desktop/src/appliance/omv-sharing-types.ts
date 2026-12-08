export type OmvSharedFolder = {
  uuid: string;
  name: string;
  comment: string;
  relativePath: string;
  device: string;
  status: string;
  inUse: boolean;
  supportsAcl: boolean;
};

export type OmvSharedFolderTarget = {
  mountPointRef: string;
  filesystemUuid: string | null;
  label: string;
  type: string;
  sizeBytes: number;
  availableBytes: number;
  readOnly: false;
};

export type OmvNasUser = {
  name: string;
  uid: number;
  gid: number;
  comment: string;
  groups: string[];
};

export type OmvNasGroup = {
  name: string;
  gid: number;
  members: string[];
};

export type OmvSmbShare = {
  uuid: string;
  sharedFolderRef: string;
  sharedFolderName: string;
  enabled: boolean;
  readOnly: boolean;
  guest: string;
  browseable: boolean;
  recycleBin: boolean;
  comment: string;
};

export type OmvNfsShare = {
  uuid: string;
  sharedFolderRef: string;
  sharedFolderName: string;
  client: string;
  options: string;
  comment: string;
};

export type OmvTimeMachineShare = {
  sharedFolderRef: string;
  name: string;
  owner: string;
  maximumBytes: number;
  status: string;
};

export type OmvTimeMachineStatus = {
  schema: "echo.storage.time-machine-status.v1";
  enabled: boolean;
  available: boolean;
  shares: OmvTimeMachineShare[];
  source: "native";
  readOnly: true;
};

export type OmvDlnaMediaType = "all" | "audio" | "video" | "pictures";

export type OmvDlnaShare = {
  sharedFolderRef: string;
  name: string;
  mediaType: OmvDlnaMediaType;
  status: string;
};

export type OmvDlnaStatus = {
  schema: "echo.storage.dlna-status.v1";
  enabled: boolean;
  active: boolean;
  available: boolean;
  port: 8200;
  shares: OmvDlnaShare[];
  source: "native";
  readOnly: true;
};

export type OmvWebDavShare = {
  sharedFolderRef: string;
  name: string;
  status: string;
};

export type OmvWebDavStatus = {
  schema: "echo.storage.webdav-status.v1";
  enabled: boolean;
  active: boolean;
  available: boolean;
  endpoint: "/webdav/";
  certificateEndpoint: "/api/appliance/tls/certificate";
  publishedShares: OmvWebDavShare[];
  registeredShareCount: number;
  source: "native";
  tlsRequired: true;
};

export type OmvSharingOverview = {
  sharedFolders: OmvSharedFolder[];
  sharedFolderTargets: OmvSharedFolderTarget[];
  users: OmvNasUser[];
  groups: OmvNasGroup[];
  smb: { enabled: boolean; shares: OmvSmbShare[] };
  nfs: { enabled: boolean; shares: OmvNfsShare[] };
};

export type OmvGroupDesiredState = {
  schema: "echo.omv.group-desired.v1";
  name: string;
  comment: string;
};

export type OmvGroupPlan = {
  schema: "echo.omv.group-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "none";
  requiresApproval: boolean;
  desired: OmvGroupDesiredState;
  changes: Array<{
    field: "name" | "comment";
    before: null;
    after: string;
  }>;
  safety: {
    scope: "newNormalOmvGroup";
    initialMembers: "empty";
    systemGroups: "never";
    update: "notManaged";
    delete: "rollbackOnlyBeforeUse";
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvUserDesiredState = {
  schema: "echo.omv.user-desired.v1";
  name: string;
  displayName: string;
  password: string;
  groups: string[];
};

export type OmvUserPlan = {
  schema: "echo.omv.user-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "none";
  requiresApproval: boolean;
  desired: {
    schema: "echo.omv.user-desired.v1";
    name: string;
    displayName: string;
    groups: string[];
    passwordBound: true;
  };
  changes: Array<{
    field: "name" | "displayName" | "groups";
    before: null | [];
    after: string | string[];
  }>;
  safety: {
    scope: "newNormalOmvUser";
    password: "hmacBoundNeverReturnedOrAudited";
    loginShell: "nologin";
    sshKeys: "none";
    homeDirectory: "automaticHomesMustBeDisabled";
    systemGroups: "notEnumeratedNotSelectable";
    update: "notManaged";
    delete: "rollbackOnlyBeforeUse";
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvUserPasswordDesiredState = {
  schema: "echo.omv.user-password-desired.v1";
  name: string;
  password: string;
};

export type OmvUserPasswordPlan = {
  schema: "echo.omv.user-password-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "resetPassword";
  requiresApproval: true;
  desired: {
    schema: "echo.omv.user-password-desired.v1";
    name: string;
    passwordBound: true;
  };
  changes: Array<{
    field: "password";
    before: "currentCredential";
    after: "replacementCredential";
  }>;
  safety: {
    scope: "existingConstrainedNormalOmvUser";
    password: "hmacBoundNeverReturnedOrAudited";
    accountFields: "preservedAndVerified";
    loginShell: "nologin";
    sshKeys: "none";
    rollback: "notAvailableAfterAcceptedSecretRpc";
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvSharedFolderDesiredState = {
  schema: "echo.omv.shared-folder-desired.v1";
  mountPointRef: string;
  name: string;
  comment: string;
};

export type OmvSharedFolderPlan = {
  schema: "echo.omv.shared-folder-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "update" | "none";
  requiresApproval: boolean;
  shareUuid: string;
  target: OmvSharedFolderTarget;
  desired: OmvSharedFolderDesiredState;
  changes: Array<{
    field: "name" | "comment";
    before: string | null;
    after: string;
  }>;
  safety: {
    filesystem: "existingMountedWritableOnly";
    relativePath: "derivedFromPortableName";
    directoryMode: "2770UsersGroup";
    acl: "notManaged";
    update: "notManaged" | "commentOnly";
    delete: "notManaged";
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvSharedFolderRenameDesiredState = {
  schema: "echo.omv.shared-folder-rename-desired.v1";
  sharedFolderRef: string;
  name: string;
};

export type OmvSharedFolderRenamePlan = {
  schema: "echo.omv.shared-folder-rename-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "rename" | "none";
  requiresApproval: boolean;
  shareUuid: string;
  sharedFolder: OmvSharedFolder;
  desired: OmvSharedFolderRenameDesiredState;
  changes: Array<{
    field: "name";
    before: string;
    after: string;
  }>;
  safety: {
    filesystem: "sameMountedWritableVolume";
    data: "preserved";
    identity: "uuidPreserved";
    acl: "preservedWithDirectory";
    dependentShares: "mustBeAbsent";
    rollback: "directoryAndRegistry";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
};

export type OmvSharedFolderDetachDesiredState = {
  schema: "echo.omv.shared-folder-detach-desired.v1";
  sharedFolderRef: string;
  preserveData: true;
};

export type OmvSharedFolderDetachPlan = {
  schema: "echo.omv.shared-folder-detach-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "remove" | "none";
  requiresApproval: boolean;
  shareUuid: string;
  sharedFolder: OmvSharedFolder;
  desired: OmvSharedFolderDetachDesiredState;
  changes: Array<{
    field: "registration";
    before: "managed";
    after: "detached";
  }>;
  safety: {
    data: "preserved";
    directory: "neverDeleted";
    dependentShares: "mustBeAbsent";
    acl: "untouched";
    rollback: "registryOnly";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
};

export type OmvSharedFolderDeleteDesiredState = {
  schema: "echo.omv.shared-folder-delete-desired.v1";
  sharedFolderRef: string;
  emptyOnly: true;
};

export type OmvSharedFolderDeletePlan = {
  schema: "echo.omv.shared-folder-delete-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "remove";
  requiresApproval: true;
  shareUuid: string;
  sharedFolder: OmvSharedFolder;
  desired: OmvSharedFolderDeleteDesiredState;
  changes: Array<{
    field: "directory" | "registration";
    before: "empty" | "managed";
    after: "deleted" | "removed";
  }>;
  safety: {
    data: "emptyDirectoryOnly";
    directory: "deleted";
    dependentShares: "mustBeAbsent";
    recursive: "never";
    mount: "mountedWritableOnly";
    rollback: "registryAndEmptyDirectory";
  };
  applied?: boolean;
  verified?: boolean;
  directoryDeleted?: boolean;
  dataDeleted?: boolean;
};

export type OmvSharePrivilege = {
  type: "user" | "group";
  id: number;
  name: string;
  permission: OmvSharePermission;
};

export type OmvSharePermission = "inherit" | "none" | "read" | "readWrite";

export type OmvSharePrivilegeDesiredState = {
  schema: "echo.omv.share-privilege-desired.v1";
  sharedFolderRef: string;
  principalType: "user" | "group";
  principalName: string;
  permission: OmvSharePermission;
};

export type OmvSharePrivilegePlan = {
  schema: "echo.omv.share-privilege-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "update" | "none";
  requiresApproval: boolean;
  sharedFolder: { uuid: string; name: string; status: string };
  principal: {
    type: "user" | "group";
    id: number;
    name: string;
    before: OmvSharePermission;
    after: OmvSharePermission;
  };
  desired: OmvSharePrivilegeDesiredState;
  changes: Array<{
    field: "permission";
    before: OmvSharePermission;
    after: OmvSharePermission;
  }>;
  safety:
    | {
        scope: "sharedFolderConfigPrivilege";
        principal: "existingOmvUserOrGroup";
        filesystemAcl: "notModified";
        recursive: "never";
        serviceDeploy: "sambaAndRsyncdWhenDirty";
        delete: "notManaged";
      }
    | {
        scope: "registeredSharedFolderRootAcl";
        principal: "existingPosixUserOrGroup";
        filesystemAcl: "accessAndDefaultOnly";
        recursive: "never";
        rollback: "fullAclSnapshot";
        delete: "notManaged";
      };
  applied?: boolean;
  verified?: boolean;
  deployedServices?: Array<"samba" | "rsyncd">;
};

export type OmvSmbDesiredState = {
  schema: "echo.omv.smb-share-desired.v1";
  sharedFolderRef: string;
  enabled: boolean;
  readOnly: boolean;
  browseable: boolean;
  recycleBin: boolean;
  comment: string;
};

export type OmvSmbPlanChange = {
  field: "enabled" | "readOnly" | "browseable" | "recycleBin" | "comment";
  before: boolean | string | null;
  after: boolean | string;
};

export type OmvSmbPlan = {
  schema: "echo.omv.smb-share-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "update" | "remove" | "none";
  requiresApproval: boolean;
  shareUuid: string;
  sharedFolder: { uuid: string; name: string; status: string };
  desired: OmvSmbDesiredState;
  changes: OmvSmbPlanChange[];
  safety: Record<string, string>;
  applied?: boolean;
  verified?: boolean;
};

export type OmvTimeMachineDesiredState = {
  schema: "echo.storage.time-machine-desired.v1";
  sharedFolderRef: string;
  enabled: boolean;
  owner: string;
  maximumBytes: number;
};

export type OmvTimeMachinePlan = {
  schema: "echo.storage.time-machine-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "update" | "remove" | "none";
  requiresApproval: boolean;
  sharedFolder: { uuid: string; name: string; status: string };
  desired: OmvTimeMachineDesiredState;
  changes: Array<{
    field: "enabled" | "owner" | "maximumBytes";
    before: boolean | string | number | null;
    after: boolean | string | number | null;
  }>;
  safety: Record<string, string>;
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: boolean;
};

export type OmvDlnaDesiredState = {
  schema: "echo.storage.dlna-desired.v1";
  sharedFolderRef: string;
  enabled: boolean;
  mediaType: OmvDlnaMediaType;
};

export type OmvDlnaPlan = {
  schema: "echo.storage.dlna-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "update" | "remove" | "none";
  requiresApproval: boolean;
  sharedFolder: { uuid: string; name: string; status: string };
  desired: OmvDlnaDesiredState;
  changes: Array<{
    field: "enabled" | "mediaType";
    before: boolean | OmvDlnaMediaType | null;
    after: boolean | OmvDlnaMediaType | null;
  }>;
  safety: Record<string, string>;
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: boolean;
};

export type OmvWebDavDesiredState = {
  schema: "echo.storage.webdav-desired.v1";
  enabled: boolean;
};

export type OmvWebDavPlan = {
  schema: "echo.storage.webdav-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "enable" | "disable" | "none";
  requiresApproval: boolean;
  desired: OmvWebDavDesiredState;
  changes: Array<{
    field: "enabled";
    before: boolean;
    after: boolean;
  }>;
  publishedShareCount: number;
  applied?: boolean;
  status?: OmvWebDavStatus;
};

export type OmvNfsDesiredState = {
  schema: "echo.omv.nfs-share-desired.v1";
  sharedFolderRef: string;
  clientCidr: string;
  readOnly: boolean;
  comment: string;
};

export type OmvNfsPlan = {
  schema: "echo.omv.nfs-share-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create" | "update" | "none";
  requiresApproval: boolean;
  shareUuid: string;
  sharedFolder: { uuid: string; name: string; status: string };
  desired: OmvNfsDesiredState;
  changes: Array<{
    field: "readOnly" | "comment";
    before: boolean | string | null;
    after: boolean | string;
  }>;
  safety: {
    clientScope: "privateCidrOnly";
    rootSquash: "required";
    syncWrites: "required";
    advancedOptions: "notManaged";
    delete: "notManaged";
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvNfsRemoveDesiredState = {
  schema: "echo.omv.nfs-share-remove-desired.v1";
  sharedFolderRef: string;
  clientCidr: string;
};

export type OmvNfsRemovePlan = {
  schema: "echo.omv.nfs-share-remove-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "remove";
  requiresApproval: true;
  shareUuid: string;
  sharedFolder: { uuid: string; name: string; status: string };
  desired: OmvNfsRemoveDesiredState;
  changes: Array<{
    field: "registration";
    before: "managed";
    after: "removed";
  }>;
  safety: {
    export: "managedRuleOnly";
    data: "preserved";
    directory: "neverModified";
    clientScope: "privateCidrOnly";
    rollback: "exportsAndLiveTable";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
};

export type OmvQuotaDesiredState = {
  schema: "echo.omv.filesystem-quota-desired.v1";
  filesystemUuid: string;
  subjectType: "user" | "group";
  subjectName: string;
  hardLimitBytes: number;
};

export type OmvQuotaPlan = {
  schema: "echo.omv.filesystem-quota-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "update" | "none";
  requiresApproval: boolean;
  filesystem: {
    uuid: string;
    label: string;
    type: string;
    readOnly: false;
    supportsQuota: true;
  };
  subject: {
    type: "user" | "group";
    name: string;
    hardLimitBytes: number;
    used: string;
  };
  desired: OmvQuotaDesiredState;
  changes: Array<{
    field: "hardLimitBytes";
    before: number;
    after: number;
  }>;
  safety: {
    scope: "filesystemUserOrGroup";
    protocolCoverage: ["local", "SMB", "NFS"];
    sharedFolderQuota: "notSupportedByOmvQuotaRpc";
    minimumUnitBytes: 1024;
  };
  applied?: boolean;
  verified?: boolean;
};
