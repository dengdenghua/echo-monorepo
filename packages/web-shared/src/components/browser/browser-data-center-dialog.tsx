import { useCallback, useEffect, useState } from "react";
import {
  ClockIcon,
  CookieIcon,
  DownloadIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  BROWSER_AGENT_POLICY_EVENT,
  clearBrowserAgentAudit,
  listBrowserAgentAudit,
  listBrowserAgentPermissions,
  setBrowserAgentPermission,
  type BrowserAgentAuditEntry,
  type BrowserAgentSitePermission,
} from "@/core/browser/agent-permissions";
import { cn } from "@/lib/utils";

export type BrowserDownloadState =
  | "progressing"
  | "completed"
  | "cancelled"
  | "interrupted";

export interface BrowserDownload {
  id: string;
  filename: string;
  url: string;
  state: BrowserDownloadState;
  receivedBytes: number;
  totalBytes: number;
  createdAt: number;
  paused?: boolean;
  canResume?: boolean;
  risk?: "low" | "medium" | "high";
  sourceOrigin?: string;
}

interface StoredBrowserPassword {
  id: string;
  origin: string;
  username: string;
  updatedAt: number;
}

interface StoredSitePermission {
  origin: string;
  permission:
    | "camera"
    | "microphone"
    | "camera-microphone"
    | "location"
    | "notifications"
    | "clipboard";
  decision: "allow" | "block";
  updatedAt: number;
}

const SITE_PERMISSION_LABELS: Record<
  StoredSitePermission["permission"],
  string
> = {
  camera: "摄像头",
  microphone: "麦克风",
  "camera-microphone": "摄像头和麦克风",
  location: "位置信息",
  notifications: "通知",
  clipboard: "剪贴板读取",
};

/** Displays domains the user opted out of password prompts for. */
function PasswordNeverSitesInline({
  PasswordNeverSitesComponent,
}: {
  PasswordNeverSitesComponent: () => React.JSX.Element | null;
}) {
  return <PasswordNeverSitesComponent />;
}

export function BrowserDataCenterDialog({
  open,
  onOpenChange,
  historyCount,
  downloadCount,
  currentOrigin,
  webContentsId,
  canClearCurrentSite,
  clearing,
  onClearCurrentSite,
  onClearHistory,
  onClearDownloads,
  onClearAll,
  PasswordNeverSitesComponent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  historyCount: number;
  downloadCount: number;
  currentOrigin: string | null;
  webContentsId: number | null;
  canClearCurrentSite: boolean;
  clearing: boolean;
  onClearCurrentSite: () => void;
  onClearHistory: () => void;
  onClearDownloads: () => void;
  onClearAll: () => void;
  PasswordNeverSitesComponent: () => React.JSX.Element | null;
}) {
  const rowClass =
    "flex items-center gap-3 rounded-xl border border-border-subtle bg-muted/20 p-3";
  const [passwordAvailable, setPasswordAvailable] = useState(false);
  const [passwordEntries, setPasswordEntries] = useState<
    StoredBrowserPassword[]
  >([]);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [sitePermissions, setSitePermissions] = useState<
    BrowserAgentSitePermission[]
  >([]);
  const [agentAudit, setAgentAudit] = useState<BrowserAgentAuditEntry[]>([]);
  const [siteDevicePermissions, setSiteDevicePermissions] = useState<
    StoredSitePermission[]
  >([]);
  const [sitePermissionsAvailable, setSitePermissionsAvailable] =
    useState(false);

  const refreshAgentPolicy = useCallback(() => {
    setSitePermissions(listBrowserAgentPermissions());
    setAgentAudit(listBrowserAgentAudit());
  }, []);

  const refreshPasswords = useCallback(async () => {
    if (!window.echo?.browser?.listPasswords) {
      setPasswordAvailable(false);
      setPasswordEntries([]);
      return;
    }
    const result = await window.echo.browser.listPasswords(
      currentOrigin ?? undefined,
    );
    setPasswordAvailable(result.ok && result.available);
    setPasswordEntries(result.ok ? result.entries : []);
  }, [currentOrigin]);

  const refreshSiteDevicePermissions = useCallback(async () => {
    if (!window.echo?.browser?.listSitePermissions) {
      setSitePermissionsAvailable(false);
      setSiteDevicePermissions([]);
      return;
    }
    const result = await window.echo.browser.listSitePermissions();
    setSitePermissionsAvailable(result.ok);
    setSiteDevicePermissions(result.ok ? result.entries : []);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshPasswords();
    void refreshSiteDevicePermissions();
    refreshAgentPolicy();
  }, [
    open,
    refreshAgentPolicy,
    refreshPasswords,
    refreshSiteDevicePermissions,
  ]);

  useEffect(() => {
    window.addEventListener(BROWSER_AGENT_POLICY_EVENT, refreshAgentPolicy);
    return () =>
      window.removeEventListener(
        BROWSER_AGENT_POLICY_EVENT,
        refreshAgentPolicy,
      );
  }, [refreshAgentPolicy]);

  const savePassword = async () => {
    if (!currentOrigin || !username.trim() || !password) return;
    setPasswordBusy(true);
    try {
      const result = await window.echo?.browser.savePassword({
        origin: currentOrigin,
        username: username.trim(),
        password,
      });
      if (!result?.ok) throw new Error(result?.error || "保存失败");
      setPassword("");
      await refreshPasswords();
      toast.success("密码已安全保存");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存密码失败");
    } finally {
      setPasswordBusy(false);
    }
  };

  const fillPassword = async (id: string) => {
    if (webContentsId == null) return;
    const result = await window.echo?.browser.fillPassword(webContentsId, id);
    if (result?.ok) toast.success("已填充当前登录页面");
    else toast.error(result?.error || "当前页面没有可填充的登录表单");
  };

  const deletePassword = async (id: string) => {
    const result = await window.echo?.browser.deletePassword(id);
    if (!result?.ok) {
      toast.error(result?.error || "删除失败");
      return;
    }
    await refreshPasswords();
    toast.success("已删除保存的密码");
  };

  const updateSiteDevicePermission = async (
    entry: StoredSitePermission,
    decision: "ask" | "allow" | "block",
  ) => {
    const result = await window.echo?.browser.setSitePermission(
      entry.origin,
      entry.permission,
      decision,
    );
    if (!result?.ok) {
      toast.error(result?.error || "权限更新失败");
      return;
    }
    await refreshSiteDevicePermissions();
    toast.success(decision === "ask" ? "已恢复为每次询问" : "网站权限已更新");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[82vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>浏览器数据与隐私</DialogTitle>
          <DialogDescription className="sr-only">
            管理 Cookie、浏览历史、下载记录、智能体网站权限与安全密码。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <section className={rowClass}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <CookieIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Cookie 与站点数据</div>
              <div className="mt-0.5 text-xs leading-5 text-muted-foreground">
                登录状态保存在独立的 AI 浏览器配置中，不与系统浏览器混用。
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!canClearCurrentSite || clearing}
              onClick={onClearCurrentSite}
            >
              清除当前网站
            </Button>
          </section>

          <section className={rowClass}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <ClockIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">浏览历史</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                当前保存 {historyCount} 条访问记录
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={historyCount === 0 || clearing}
              onClick={onClearHistory}
            >
              清空记录
            </Button>
          </section>

          <section className={rowClass}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <DownloadIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">下载记录</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                当前保存 {downloadCount} 条记录；清空记录不会删除文件
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={downloadCount === 0 || clearing}
              onClick={onClearDownloads}
            >
              清空记录
            </Button>
          </section>

          <section className={cn(rowClass, "items-start")}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheckIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                网页设备权限
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-micro font-medium",
                    sitePermissionsAvailable
                      ? "bg-success/12 text-success"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {sitePermissionsAvailable ? "桌面防护已开启" : "仅桌面应用"}
                </span>
              </div>
              <div className="mt-0.5 text-xs leading-5 text-muted-foreground">
                摄像头、麦克风、位置、通知和剪贴板默认询问；未支持的网页权限默认拒绝。
              </div>
              {sitePermissionsAvailable &&
              siteDevicePermissions.length === 0 ? (
                <div className="mt-2 rounded-lg bg-background/60 px-2.5 py-2 text-xs text-muted-foreground">
                  尚未记住任何设备权限
                </div>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {siteDevicePermissions.map((entry) => (
                    <div
                      key={`${entry.origin}:${entry.permission}`}
                      className="flex items-center gap-2 rounded-lg bg-background/70 px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs">{entry.origin}</div>
                        <div className="text-micro text-muted-foreground">
                          {SITE_PERMISSION_LABELS[entry.permission]}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void updateSiteDevicePermission(
                            entry,
                            entry.decision === "allow" ? "block" : "allow",
                          )
                        }
                        className={cn(
                          "rounded-full px-2 py-0.5 text-micro font-medium",
                          entry.decision === "allow"
                            ? "bg-success/12 text-success"
                            : "bg-destructive/10 text-destructive",
                        )}
                      >
                        {entry.decision === "allow" ? "允许" : "阻止"}
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void updateSiteDevicePermission(entry, "ask")
                        }
                      >
                        每次询问
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className={cn(rowClass, "items-start")}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <ShieldCheckIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">智能体网站权限</div>
              <div className="mt-0.5 text-xs leading-5 text-muted-foreground">
                默认首次询问。网站权限只允许页面操作，提交、支付和删除等敏感动作仍会再次确认。
              </div>
              {sitePermissions.length === 0 ? (
                <div className="mt-2 rounded-lg bg-background/60 px-2.5 py-2 text-xs text-muted-foreground">
                  尚未记住任何网站权限
                </div>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {sitePermissions.map((entry) => (
                    <div
                      key={entry.origin}
                      className="flex items-center gap-2 rounded-lg bg-background/70 px-2.5 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-xs">
                        {entry.origin}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setBrowserAgentPermission(
                            entry.origin,
                            entry.permission === "allow" ? "block" : "allow",
                          )
                        }
                        className={cn(
                          "rounded-full px-2 py-0.5 text-micro font-medium",
                          entry.permission === "allow"
                            ? "bg-success/12 text-success"
                            : "bg-destructive/10 text-destructive",
                        )}
                      >
                        {entry.permission === "allow" ? "允许" : "阻止"}
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setBrowserAgentPermission(entry.origin, "ask")
                        }
                      >
                        重置
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="text-xs font-medium">
                  最近操作记录 · {agentAudit.length}
                </div>
                {agentAudit.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => clearBrowserAgentAudit()}
                  >
                    清空
                  </Button>
                )}
              </div>
              {agentAudit.length > 0 && (
                <div className="mt-1 max-h-32 space-y-1 overflow-y-auto rounded-lg bg-background/60 p-1.5">
                  {agentAudit.slice(0, 20).map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-2 rounded-md px-1.5 py-1 text-micro"
                    >
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          entry.outcome === "blocked" ||
                            entry.outcome === "failed"
                            ? "bg-destructive"
                            : "bg-success",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {entry.origin} · {entry.action}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        {new Date(entry.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className={cn(rowClass, "items-start")}>
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
              <KeyRoundIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-semibold">
                密码与自动填充
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-micro font-medium",
                    passwordAvailable
                      ? "bg-success/12 text-success"
                      : "bg-warning/12 text-warning-foreground",
                  )}
                >
                  {passwordAvailable ? "系统加密可用" : "当前环境不可用"}
                </span>
              </div>
              <div className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {passwordAvailable
                  ? "密码由系统加密保存，登录后会询问是否保存，只在域名完全匹配时由你点按填充。"
                  : "网页版不保存密码；请在桌面应用中使用。"}
              </div>
              {passwordAvailable && currentOrigin && (
                <div className="mt-3 space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                      placeholder="账号或邮箱"
                      autoComplete="off"
                    />
                    <Input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="密码"
                      autoComplete="new-password"
                    />
                  </div>
                  <Button
                    size="sm"
                    disabled={passwordBusy || !username.trim() || !password}
                    onClick={() => void savePassword()}
                  >
                    保存密码
                  </Button>
                  {passwordEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-2 rounded-lg bg-background/70 px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium">
                          {entry.username}
                        </div>
                        <div className="truncate text-micro text-muted-foreground">
                          {entry.origin}
                        </div>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={webContentsId == null}
                        onClick={() => void fillPassword(entry.id)}
                      >
                        填充
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void deletePassword(entry.id)}
                      >
                        删除
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {passwordAvailable ? (
                <PasswordNeverSitesInline
                  PasswordNeverSitesComponent={PasswordNeverSitesComponent}
                />
              ) : null}
            </div>
          </section>

          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-3">
            <div className="text-sm font-semibold">清除全部浏览数据</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">
              清除
              Cookie、缓存、网站存储、浏览历史和下载记录，并退出所有网站登录。
            </div>
            <Button
              variant="destructive"
              size="sm"
              className="mt-3"
              disabled={clearing}
              onClick={onClearAll}
            >
              {clearing ? "正在清除…" : "清除全部数据"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
