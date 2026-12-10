import { hasOwnKey } from "@/core/utils/guards";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CopyIcon,
  GlobeIcon,
  KeyRoundIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/core/i18n/hooks";
import {
  deleteVaultCredential,
  listVaultCredentials,
  saveVaultCredential,
  type SaveVaultCredentialInput,
  type VaultCredentialEntry,
  type VaultCredentialKind,
} from "@/core/settings/credential-vault-api";

const VAULT_QUERY_KEY = ["credential-vault"] as const;

const KIND_LABELS: Record<VaultCredentialKind, { zh: string; en: string }> = {
  login: { zh: "网站登录账号", en: "Web Login" },
  api_token: { zh: "API 令牌", en: "API Token" },
  header: { zh: "请求头密钥", en: "HTTP Header" },
  cookie: { zh: "会话 Cookie", en: "Session Cookie" },
};

export function CredentialVaultSection() {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const qc = useQueryClient();

  const {
    data: entries = [],
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: VAULT_QUERY_KEY,
    queryFn: listVaultCredentials,
    staleTime: 30_000,
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: (input: SaveVaultCredentialInput) => saveVaultCredential(input),
    onSuccess: (res) => {
      qc.setQueryData(VAULT_QUERY_KEY, res.entries);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteVaultCredential(id),
    onSuccess: (nextEntries) => {
      qc.setQueryData(VAULT_QUERY_KEY, nextEntries);
    },
  });

  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<VaultCredentialKind>("login");
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");

  const copyHandle = async (entry: VaultCredentialEntry) => {
    try {
      await navigator.clipboard?.writeText(entry.handle);
      toast.success(
        isZh ? `已复制句柄 ${entry.handle}` : `Copied handle ${entry.handle}`,
      );
    } catch {
      toast.info(entry.handle);
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!label.trim() || !secret.trim()) return;
    try {
      const res = await saveMutation.mutateAsync({
        label: label.trim(),
        kind,
        domain: domain.trim(),
        username: username.trim(),
        secret,
      });
      setLabel("");
      setDomain("");
      setUsername("");
      setSecret("");
      toast.success(
        isZh
          ? `已加密存入保险箱，引用句柄：${res.entry.handle}`
          : `Encrypted in vault as ${res.entry.handle}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (entry: VaultCredentialEntry) => {
    try {
      await deleteMutation.mutateAsync(entry.id);
      toast.success(
        isZh ? `已移除凭据「${entry.label}」` : `Removed ${entry.label}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5 text-xs leading-5 text-foreground/90">
        <div className="flex items-start gap-2.5">
          <ShieldCheckIcon
            className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-medium">
              {isZh
                ? "零明文暴露凭据保险箱（Vault Handle 隔离）"
                : "Zero-Plaintext Credential Vault"}
            </p>
            <p className="text-muted-foreground">
              {isZh
                ? "在对话框中只需提及 `vault://...` 句柄，模型全程看不到明文密码；仅在匹配限定域名时由底层运行时安全注入。"
                : "Models only reference `vault://...` handles. Plaintext secrets stay encrypted at rest and are injected strictly on matching domains by the runtime."}
            </p>
          </div>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-3 rounded-xl border bg-card/70 p-4"
      >
        <div className="flex items-center gap-2 text-sm font-medium">
          <KeyRoundIcon className="size-4 text-primary" aria-hidden="true" />
          <span>{isZh ? "新增受保护凭据" : "Add protected credential"}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="vault-label" className="text-xs">
              {isZh ? "凭据名称" : "Label"}
            </Label>
            <Input
              id="vault-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={
                isZh ? "例如：GitHub PAT / 公司内网登录" : "e.g. GitHub PAT"
              }
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vault-kind" className="text-xs">
              {isZh ? "凭据类型" : "Type"}
            </Label>
            <Select
              value={kind}
              onValueChange={(value) =>
                hasOwnKey(KIND_LABELS, value) && setKind(value)
              }
            >
              <SelectTrigger id="vault-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(KIND_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {isZh ? label.zh : label.en}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="vault-domain" className="text-xs">
              {isZh ? "限定域名（强烈建议）" : "Allowed domain"}
            </Label>
            <Input
              id="vault-domain"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="github.com"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vault-username" className="text-xs">
              {isZh ? "用户名 / 邮箱（可选）" : "Username / Email (optional)"}
            </Label>
            <Input
              id="vault-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="alice@example.com"
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="vault-secret" className="text-xs">
            {isZh
              ? "密码或令牌明文（提交后即加密不可回显）"
              : "Secret / Password"}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="vault-secret"
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="••••••••••••••••"
              required
            />
            <Button
              type="submit"
              disabled={
                saveMutation.isPending || !label.trim() || !secret.trim()
              }
              className="shrink-0"
            >
              <PlusIcon className="mr-1.5 size-3.5" aria-hidden="true" />
              {saveMutation.isPending
                ? isZh
                  ? "加密保存中…"
                  : "Saving…"
                : isZh
                  ? "加密存入"
                  : "Save to Vault"}
            </Button>
          </div>
        </div>
      </form>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {isZh
              ? `已保存句柄（${entries.length}）`
              : `Stored vault handles (${entries.length})`}
          </span>
        </div>

        {isLoading ? (
          <p className="py-4 text-xs text-muted-foreground">
            {isZh ? "正在读取凭据保险箱…" : "Loading vault entries…"}
          </p>
        ) : isError ? (
          <p role="alert" className="py-2 text-xs text-destructive">
            {error instanceof Error
              ? error.message
              : isZh
                ? "暂时无法读取凭据保险箱"
                : "Failed to load vault entries"}
          </p>
        ) : entries.length === 0 ? (
          <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
            {isZh
              ? "暂未存入任何凭据。添加后可通过 vault:// 句柄让助手安全代填或调用接口。"
              : "No credentials stored yet. Add one to reference via vault:// handles."}
          </div>
        ) : (
          <div className="divide-y rounded-xl border bg-card/50">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{entry.label}</span>
                    <Badge variant="outline" className="text-[11px]">
                      {isZh
                        ? (KIND_LABELS[entry.kind]?.zh ?? entry.kind)
                        : (KIND_LABELS[entry.kind]?.en ?? entry.kind)}
                    </Badge>
                    {entry.domain ? (
                      <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <GlobeIcon className="size-3" aria-hidden="true" />
                        {entry.domain}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <code className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {entry.handle}
                    </code>
                    {entry.username ? <span>{entry.username}</span> : null}
                    <span>{entry.secret_preview}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyHandle(entry)}
                  >
                    <CopyIcon className="mr-1 size-3" aria-hidden="true" />
                    {isZh ? "复制句柄" : "Copy handle"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={
                      isZh ? `移除 ${entry.label}` : `Delete ${entry.label}`
                    }
                    disabled={deleteMutation.isPending}
                    onClick={() => void handleDelete(entry)}
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
