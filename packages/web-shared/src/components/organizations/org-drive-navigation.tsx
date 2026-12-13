import { useState, type FormEvent } from "react";
import {
  CheckCircle2Icon,
  HardDriveIcon,
  HashIcon,
  Loader2Icon,
  NetworkIcon,
  PlusIcon,
  Trash2Icon,
  UsersIcon,
  WifiOffIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createOrgDriveMount,
  deleteOrgDriveMount,
  testOrgDriveMount,
  type OrgChannel,
  type OrgDepartment,
  type OrgDriveMount,
  type OrgDriveMountType,
  type OrgDriveSpace,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { cn } from "@/lib/utils";
import type { OrgAction } from "./use-org-action";

interface OrgDriveNavigationProps {
  orgId: string;
  departments: OrgDepartment[];
  channels: OrgChannel[];
  manage: boolean;
  copy: OrgCopy;
  action: OrgAction;
  viewMode: "files" | "trash";
  driveId: string;
  space: OrgDriveSpace;
  effectiveScopeId: string;
  mounts: OrgDriveMount[];
  refreshMounts: () => Promise<unknown>;
  selectBuiltinSpace: (space: OrgDriveSpace, scopeId?: string) => void;
  selectExternalMount: (mount: OrgDriveMount) => void;
  openTrash: () => void;
}

export function OrgDriveNavigation({
  orgId,
  departments,
  channels,
  manage,
  copy,
  action,
  viewMode,
  driveId,
  space,
  effectiveScopeId,
  mounts,
  refreshMounts,
  selectBuiltinSpace,
  selectExternalMount,
  openTrash,
}: OrgDriveNavigationProps) {
  const [mountFormOpen, setMountFormOpen] = useState(false);
  const [mountName, setMountName] = useState("");
  const [mountType, setMountType] = useState<OrgDriveMountType>("s3");
  const [mountTarget, setMountTarget] = useState("");
  const [mountUser, setMountUser] = useState("");
  const [mountSecret, setMountSecret] = useState("");
  const [mountBucketOrPath, setMountBucketOrPath] = useState("");
  const [testingMountId, setTestingMountId] = useState<string | null>(null);

  const activeMount =
    viewMode === "files" && driveId !== "builtin"
      ? mounts.find((mount) => mount.id === driveId)
      : undefined;

  const handleCreateMount = async (e: FormEvent) => {
    e.preventDefault();
    if (!mountName.trim() || !mountTarget.trim()) return;
    const options: Record<string, unknown> = {};
    if (mountType === "sftp" || mountType === "webdav" || mountType === "smb") {
      if (mountUser.trim()) options.username = mountUser.trim();
      if (mountSecret.trim()) options.password = mountSecret.trim();
    } else if (mountType === "s3") {
      if (mountUser.trim()) options.access_key = mountUser.trim();
      if (mountSecret.trim()) options.secret_key = mountSecret.trim();
      if (mountBucketOrPath.trim()) options.endpoint_url = mountBucketOrPath.trim();
    } else if (mountType === "nfs" && mountBucketOrPath.trim()) {
      options.mount_point = mountBucketOrPath.trim();
    }

    await action.run(async () => {
      const res = await createOrgDriveMount(orgId, {
        name: mountName.trim(),
        mount_type: mountType,
        mount_target: mountTarget.trim(),
        mount_options: options,
        scope: "shared",
      });
      setMountName("");
      setMountTarget("");
      setMountUser("");
      setMountSecret("");
      setMountBucketOrPath("");
      setMountFormOpen(false);
      await refreshMounts();
      selectExternalMount(res.mount);
    });
  };

  const handleTestMount = async (mount: OrgDriveMount) => {
    setTestingMountId(mount.id);
    try {
      const res = await testOrgDriveMount(orgId, mount.id);
      await refreshMounts();
      if (res.ok) {
        toast.success(`${mount.name} · ${copy.sshStatusOk}`);
      } else {
        toast.warning(`${mount.name} · ${res.detail || copy.sshStatusError}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setTestingMountId(null);
    }
  };

  const handleDeleteMount = async (mount: OrgDriveMount) => {
    await action.run(async () => {
      await deleteOrgDriveMount(orgId, mount.id);
      if (driveId === mount.id) {
        selectBuiltinSpace("shared");
      }
      await refreshMounts();
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <HardDriveIcon className="size-4 text-primary" />
            {copy.orgDrive}
          </h2>
          <p className="text-xs text-muted-foreground">{copy.driveHint}</p>
        </div>
        {manage ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setMountFormOpen((v) => !v)}
          >
            <PlusIcon className="mr-1 size-3.5" />
            {copy.driveMountAdd}
          </Button>
        ) : null}
      </div>

      {/* Space switcher: Shared / Department / Channel / External Mounts / Trash */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card p-2">
        <button
          type="button"
          onClick={() => selectBuiltinSpace("shared")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            viewMode === "files" && driveId === "builtin" && space === "shared"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <UsersIcon className="size-3.5" />
          {copy.driveSharedSpace}
        </button>

        <button
          type="button"
          onClick={() =>
            selectBuiltinSpace("department", departments[0]?.id ?? "")
          }
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            viewMode === "files" &&
              driveId === "builtin" &&
              space === "department"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <NetworkIcon className="size-3.5" />
          {copy.driveDeptSpace}
        </button>

        <button
          type="button"
          onClick={() => selectBuiltinSpace("channel", channels[0]?.id ?? "")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            viewMode === "files" && driveId === "builtin" && space === "channel"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <HashIcon className="size-3.5" />
          {copy.driveChannelSpace}
        </button>

        {mounts.map((mount) => (
          <button
            key={mount.id}
            type="button"
            onClick={() => selectExternalMount(mount)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
              viewMode === "files" && driveId === mount.id
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <HardDriveIcon className="size-3.5" />
            <span>{mount.name}</span>
            <Badge variant="secondary" className="px-1 py-0 text-xs uppercase">
              {mount.mount_type}
            </Badge>
          </button>
        ))}

        <button
          type="button"
          onClick={openTrash}
          className={cn(
            "ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            viewMode === "trash"
              ? "bg-destructive/15 text-destructive"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Trash2Icon className="size-3.5" />
          {copy.driveTrash}
        </button>
      </div>

      {/* Sub-scope selector for Department / Channel */}
      {viewMode === "files" && driveId === "builtin" && space === "department" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {departments.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {copy.drive.unconfiguredDept}
            </p>
          ) : (
            departments.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => selectBuiltinSpace("department", d.id)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs transition-colors",
                  effectiveScopeId === d.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                )}
              >
                {d.name}
              </button>
            ))
          )}
        </div>
      ) : null}

      {viewMode === "files" && driveId === "builtin" && space === "channel" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {channels.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {copy.drive.unconfiguredChannel}
            </p>
          ) : (
            channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => selectBuiltinSpace("channel", ch.id)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs transition-colors",
                  effectiveScopeId === ch.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                )}
              >
                # {ch.name}
              </button>
            ))
          )}
        </div>
      ) : null}

      {/* Add external cloud / NAS mount form */}
      {manage && mountFormOpen ? (
        <form
          onSubmit={handleCreateMount}
          className="space-y-3 rounded-xl border border-border bg-card p-4"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{copy.driveMountAdd}</span>
            <button
              type="button"
              onClick={() => setMountFormOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {copy.cancel}
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{copy.drive.mountName}</span>
              <Input
                value={mountName}
                onChange={(e) => setMountName(e.target.value)}
                placeholder={copy.drive.mountNameHint}
                required
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">{copy.drive.protocol}</span>
              <select
                value={mountType}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  if (value === "s3" || value === "webdav" || value === "sftp" ||
                      value === "smb" || value === "nfs" || value === "local") {
                    setMountType(value);
                  }
                }}
                className="flex h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-xs"
              >
                <option value="s3">{copy.drive.s3}</option>
                <option value="webdav">{copy.drive.webdav}</option>
                <option value="sftp">{copy.drive.sftp}</option>
                <option value="smb">{copy.drive.smb}</option>
                <option value="nfs">{copy.drive.nfs}</option>
                <option value="local">{copy.drive.local}</option>
              </select>
            </label>
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-muted-foreground">{copy.drive.target}</span>
              <Input
                value={mountTarget}
                onChange={(e) => setMountTarget(e.target.value)}
                placeholder={
                  mountType === "s3"
                    ? "s3://my-bucket/org-docs"
                    : mountType === "webdav"
                      ? "https://pan.example.com/dav/"
                      : mountType === "sftp"
                        ? "sftp://10.0.1.24:22/srv/shared"
                        : mountType === "smb"
                          ? "smb://nas.internal/company-share"
                          : "/mnt/org-shared"
                }
                required
              />
            </label>
            {mountType !== "local" && mountType !== "nfs" ? (
              <>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {mountType === "s3" ? copy.drive.accessKey : copy.drive.username}
                  </span>
                  <Input
                    value={mountUser}
                    onChange={(e) => setMountUser(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {mountType === "s3" ? copy.drive.secret : copy.drive.password}
                  </span>
                  <Input
                    type="password"
                    value={mountSecret}
                    onChange={(e) => setMountSecret(e.target.value)}
                  />
                </label>
              </>
            ) : null}
            {mountType === "s3" || mountType === "nfs" ? (
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-muted-foreground">
                  {mountType === "s3"
                    ? copy.drive.endpoint
                    : copy.drive.mountPoint}
                </span>
                <Input
                  value={mountBucketOrPath}
                  onChange={(e) => setMountBucketOrPath(e.target.value)}
                  placeholder={
                    mountType === "s3"
                      ? "https://oss-cn-hangzhou.aliyuncs.com"
                      : "/mnt/nas"
                  }
                />
              </label>
            ) : null}
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={action.busy}>
              {copy.drive.mount}
            </Button>
          </div>
        </form>
      ) : null}

      {/* Selected external mount status bar */}
      {activeMount ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-all font-mono text-muted-foreground">
              {activeMount.mount_target}
            </span>
            {activeMount.last_status === "ok" ? (
              <Badge
                variant="outline"
                className="gap-1 border-emerald-500/40 px-1.5 py-0 text-xs text-emerald-600 dark:text-emerald-400"
              >
                <CheckCircle2Icon className="size-2.5" />
                {copy.sshStatusOk}
              </Badge>
            ) : activeMount.last_status === "error" ? (
              <Badge variant="destructive" className="gap-1 px-1.5 py-0 text-xs">
                <WifiOffIcon className="size-2.5" />
                {copy.sshStatusError}
              </Badge>
            ) : null}
            {activeMount.last_detail ? (
              <span className="text-xs text-muted-foreground">
                {activeMount.last_detail}
              </span>
            ) : null}
          </div>
          {manage ? (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={testingMountId === activeMount.id}
                onClick={() => void handleTestMount(activeMount)}
                className="h-7 px-2 text-xs"
              >
                {testingMountId === activeMount.id ? (
                  <Loader2Icon className="mr-1 size-3 animate-spin" />
                ) : null}
                {copy.sshTest}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void handleDeleteMount(activeMount)}
                className="h-7 px-2 text-xs text-destructive"
              >
                {copy.drive.unmount}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
