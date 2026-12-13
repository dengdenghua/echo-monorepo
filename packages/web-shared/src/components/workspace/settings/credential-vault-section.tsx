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
import { settingsControlsCopy } from "@/core/i18n/locales/settings-controls";
import {
  deleteVaultCredential,
  listVaultCredentials,
  saveVaultCredential,
  type SaveVaultCredentialInput,
  type VaultCredentialEntry,
  type VaultCredentialKind,
} from "@/core/settings/credential-vault-api";

const VAULT_QUERY_KEY = ["credential-vault"] as const;

export function CredentialVaultSection() {
  const { locale } = useI18n();
  const labels = settingsControlsCopy(locale);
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
        labels.handleCopied(entry.handle),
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
        labels.credentialSaved(res.entry.handle),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (entry: VaultCredentialEntry) => {
    try {
      await deleteMutation.mutateAsync(entry.id);
      toast.success(
        labels.credentialRemoved(entry.label),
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
              {labels.vaultTitle}
            </p>
            <p className="text-muted-foreground">
              {labels.vaultDescription}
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
          <span>{labels.addCredential}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="vault-label" className="text-xs">
              {labels.credentialLabel}
            </Label>
            <Input
              id="vault-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={
                labels.credentialExample
              }
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vault-kind" className="text-xs">
              {labels.credentialKind}
            </Label>
            <Select
              value={kind}
              onValueChange={(value) =>
                hasOwnKey(labels.credentialKinds, value) && setKind(value)
              }
            >
              <SelectTrigger id="vault-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(labels.credentialKinds).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="vault-domain" className="text-xs">
              {labels.allowedDomain}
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
              {labels.credentialUsername}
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
            {labels.credentialSecret}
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
                ? labels.savingCredential
                : labels.saveCredential}
            </Button>
          </div>
        </div>
      </form>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {labels.storedHandles(entries.length)}
          </span>
        </div>

        {isLoading ? (
          <p className="py-4 text-xs text-muted-foreground">
            {labels.loadingCredentials}
          </p>
        ) : isError ? (
          <p role="alert" className="py-2 text-xs text-destructive">
            {error instanceof Error
              ? error.message
              : labels.loadCredentialsError}
          </p>
        ) : entries.length === 0 ? (
          <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
            {labels.emptyCredentials}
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
                    <Badge variant="outline" className="text-micro">
                      {hasOwnKey(labels.credentialKinds, entry.kind) ? labels.credentialKinds[entry.kind] : entry.kind}
                    </Badge>
                    {entry.domain ? (
                      <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
                        <GlobeIcon className="size-3" aria-hidden="true" />
                        {entry.domain}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <code className="rounded bg-muted/70 px-1.5 py-0.5 font-mono text-micro text-foreground">
                      {entry.handle}
                    </code>
                    {entry.username ? <span>{entry.username}</span> : null}
                    <span>
                      {!entry.secret_preview ||
                      entry.secret_preview === "[REDACTED]"
                        ? "••••••"
                        : entry.secret_preview}
                    </span>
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
                    {labels.copyHandle}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={
                      labels.removeCredential(entry.label)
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
