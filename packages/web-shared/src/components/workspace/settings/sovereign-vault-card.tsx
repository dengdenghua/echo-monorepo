import {
  CheckCircle2Icon,
  DownloadIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
  UploadIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale, type Locale } from "@/core/i18n/locale";
import {
  arrayOf,
  isBoolean,
  isNumber,
  isRecord,
  isString,
  objectOf,
  optional,
} from "@/core/utils/guards";
import {
  ECHO_VAULT_SCHEMA,
  exportSovereignVault,
  importSovereignVault,
  type EchoVaultArchive,
  type EchoVaultCounts,
} from "@/core/vault/api";

const MERGE_NOTES = [
  "memory_duplicates",
  "memory_over_capacity",
  "prompt_conflicts",
  "automation_duplicates",
  "invalid_entries",
  "restricted",
  "mcp_updates",
] as const;
type MergeNote = (typeof MERGE_NOTES)[number];

const isVaultFile = objectOf({
  schema: isString,
  exported_at: optional(isString),
  host_name: optional(isString),
  secrets_redacted: optional(isBoolean),
  counts: optional(
    (value): value is EchoVaultCounts =>
      isRecord(value) && Object.values(value).every(isNumber),
  ),
  sections: objectOf({
    memory: optional(isRecord),
    prompts: optional(arrayOf(objectOf({ filename: isString, content: isString }))),
    mcp_servers: optional(isRecord),
    automations: optional(arrayOf(isRecord)),
    appearance: optional(
      objectOf({
        palette: optional(isString),
        density: optional(isString),
        cornerScale: optional(
          (value): value is string | number => isString(value) || isNumber(value),
        ),
        theme: optional(isString),
      }),
    ),
  }),
});

interface VaultCopy {
  title: string;
  subtitle: string;
  assets: readonly string[];
  redactLabel: string;
  redactHint: string;
  exportBtn: string;
  importBtn: string;
  confirmBtn: string;
  cancelBtn: string;
  previewTitle: string;
  previewLine: (counts: EchoVaultCounts) => string;
  mergeNotes: Record<MergeNote, (count: number) => string>;
  exportSuccess: string;
  importSuccess: string;
  invalidFile: string;
  actionFailed: string;
}

const COPY: Record<Locale, VaultCopy> = {
  "zh-CN": {
    title: "个人主权数字保险箱（.echovault）",
    subtitle:
      "一键打包导出你的长期记忆、Prompt 模板、MCP 配置、自动化规则与家族配色；换电脑、克隆到客厅 Echo OS NAS 或同步手机端 30 秒还原。",
    assets: ["长期记忆", "Prompt 模板", "MCP 服务", "自动化任务", "家族配色"],
    redactLabel: "导出时自动脱敏密钥（推荐）",
    redactHint: "隐藏 API Token / 密码等敏感字段，分享或跨机迁移更安全。",
    exportBtn: "一键导出 .echovault",
    importBtn: "导入还原",
    confirmBtn: "确认合并导入",
    cancelBtn: "取消",
    previewTitle: "预计导入的内容",
    previewLine: (c) =>
      `记忆 ${c.memory_facts ?? 0} 条 · Prompt ${c.prompts ?? 0} 份 · MCP ${c.mcp_servers ?? 0} 项 · 自动化 ${c.automations ?? 0} 项`,
    mergeNotes: {
      memory_duplicates: (n) => `跳过重复记忆 ${n} 条`,
      memory_over_capacity: (n) => `跳过超出容量的记忆 ${n} 条`,
      prompt_conflicts: (n) => `保留同名模板 ${n} 份`,
      automation_duplicates: (n) => `跳过重复自动化 ${n} 项`,
      invalid_entries: (n) => `跳过无效项目 ${n} 个`,
      restricted: (n) => `跳过受限项目 ${n} 个`,
      mcp_updates: (n) => `更新已有 MCP 配置 ${n} 项`,
    },
    exportSuccess: "已导出个人数字保险箱（.echovault）",
    importSuccess: "导入完成",
    invalidFile: "无效的 .echovault 文件格式或版本不受支持",
    actionFailed: "数字保险箱操作失败，请稍后重试",
  },
  "en-US": {
    title: "Sovereign Vault (.echovault)",
    subtitle:
      "Bundle long-term memory, Prompt templates, MCP configs, Automations, and Family Theme into a portable file for effortless PC ↔ Echo OS NAS ↔ Mobile migration.",
    assets: ["Memory", "Prompts", "MCP Servers", "Automations", "Family Theme"],
    redactLabel: "Redact secrets on export (recommended)",
    redactHint: "Masks API keys & tokens before writing the portable archive.",
    exportBtn: "Export .echovault",
    importBtn: "Import Vault",
    confirmBtn: "Merge Import",
    cancelBtn: "Cancel",
    previewTitle: "Planned import",
    previewLine: (c) =>
      `${c.memory_facts ?? 0} memories · ${c.prompts ?? 0} prompts · ${c.mcp_servers ?? 0} MCP · ${c.automations ?? 0} automations`,
    mergeNotes: {
      memory_duplicates: (n) => `Duplicate memories skipped · ${n}`,
      memory_over_capacity: (n) => `Memories over capacity skipped · ${n}`,
      prompt_conflicts: (n) => `Existing prompts preserved · ${n}`,
      automation_duplicates: (n) => `Duplicate automations skipped · ${n}`,
      invalid_entries: (n) => `Invalid items skipped · ${n}`,
      restricted: (n) => `Restricted items skipped · ${n}`,
      mcp_updates: (n) => `Existing MCP configurations updated · ${n}`,
    },
    exportSuccess: "Exported Sovereign Vault (.echovault)",
    importSuccess: "Import complete",
    invalidFile: "Invalid or unsupported .echovault archive",
    actionFailed: "Vault operation failed",
  },
  "ja-JP": {
    title: "個人ソブリン・ボールト (.echovault)",
    subtitle:
      "長期メモリ、Prompt テンプレート、MCP 設定、自動化ルール、家族テーマを一括エクスポートし、PC / Echo OS NAS / モバイル間ですばやく復元できます。",
    assets: ["長期メモリ", "Prompt", "MCP 設定", "自動化", "テーマ配色"],
    redactLabel: "エクスポート時にシークレットをマスク（推奨）",
    redactHint: "API キーやトークンを自動で伏せ字にして安全に移行します。",
    exportBtn: ".echovault をエクスポート",
    importBtn: "インポート",
    confirmBtn: "マージして復元",
    cancelBtn: "キャンセル",
    previewTitle: "インポート予定",
    previewLine: (c) =>
      `メモリ ${c.memory_facts ?? 0} 件 · Prompt ${c.prompts ?? 0} 件 · MCP ${c.mcp_servers ?? 0} 件 · 自動化 ${c.automations ?? 0} 件`,
    mergeNotes: {
      memory_duplicates: (n) => `重複メモリ ${n} 件をスキップ`,
      memory_over_capacity: (n) => `容量超過 ${n} 件をスキップ`,
      prompt_conflicts: (n) => `同名テンプレート ${n} 件を保持`,
      automation_duplicates: (n) => `重複自動化 ${n} 件をスキップ`,
      invalid_entries: (n) => `無効な項目 ${n} 件をスキップ`,
      restricted: (n) => `制限付き項目 ${n} 件をスキップ`,
      mcp_updates: (n) => `既存 MCP 設定 ${n} 件を更新`,
    },
    exportSuccess: ".echovault をエクスポートしました",
    importSuccess: "復元完了",
    invalidFile: "無効または未対応の .echovault ファイルです",
    actionFailed: "ボールト操作に失敗しました",
  },
  "ko-KR": {
    title: "개인 주권 볼트 (.echovault)",
    subtitle:
      "장기 기억, Prompt 템플릿, MCP 설정, 자동화 규칙, 패밀리 테마를 하나로 묶어 PC ↔ Echo OS NAS ↔ 모바일 간에 30초 만에 복원합니다.",
    assets: ["장기 기억", "Prompt", "MCP 서버", "자동화", "패밀리 테마"],
    redactLabel: "내보낼 때 비밀 키 마스킹 (권장)",
    redactHint: "API 토큰 및 비밀번호를 자동으로 가려 안전하게 백업합니다.",
    exportBtn: ".echovault 내보내기",
    importBtn: "가져오기",
    confirmBtn: "병합 가져오기 확인",
    cancelBtn: "취소",
    previewTitle: "가져올 항목",
    previewLine: (c) =>
      `기억 ${c.memory_facts ?? 0} · Prompt ${c.prompts ?? 0} · MCP ${c.mcp_servers ?? 0} · 자동화 ${c.automations ?? 0}`,
    mergeNotes: {
      memory_duplicates: (n) => `중복 기억 ${n}개 건너뜀`,
      memory_over_capacity: (n) => `용량 초과 기억 ${n}개 건너뜀`,
      prompt_conflicts: (n) => `같은 이름의 템플릿 ${n}개 유지`,
      automation_duplicates: (n) => `중복 자동화 ${n}개 건너뜀`,
      invalid_entries: (n) => `유효하지 않은 항목 ${n}개 건너뜀`,
      restricted: (n) => `제한된 항목 ${n}개 건너뜀`,
      mcp_updates: (n) => `기존 MCP 설정 ${n}개 업데이트`,
    },
    exportSuccess: ".echovault 백업 파일을 내보냈습니다",
    importSuccess: "가져오기 완료",
    invalidFile: "올바르지 않거나 지원되지 않는 .echovault 파일입니다",
    actionFailed: "볼트 작업에 실패했습니다",
  },
};

function mergeSummary(copy: VaultCopy, counts: EchoVaultCounts) {
  const lines = [copy.previewLine(counts)];
  for (const key of MERGE_NOTES) {
    const count = counts[key];
    if (count) lines.push(copy.mergeNotes[key](count));
  }
  return lines.join("\n");
}

export function SovereignVaultCard({
  onImported,
}: {
  onImported?: () => void;
}) {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingVault, setPendingVault] = useState<EchoVaultArchive | null>(
    null,
  );
  const [previewCounts, setPreviewCounts] = useState<EchoVaultCounts | null>(
    null,
  );

  async function handleExport() {
    setExporting(true);
    try {
      const archive = await exportSovereignVault(!redactSecrets);
      const day = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(archive, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `echo-vault-${day}.echovault`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      toast.success(copy.exportSuccess);
    } catch {
      toast.error(copy.actionFailed);
    } finally {
      setExporting(false);
    }
  }

  async function handleFilePicked(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPendingVault(null);
    setPreviewCounts(null);
    setImporting(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isVaultFile(parsed) || parsed.schema !== ECHO_VAULT_SCHEMA) {
        toast.error(copy.invalidFile);
        return;
      }
      const dry = await importSovereignVault(parsed, true);
      setPendingVault(parsed);
      setPreviewCounts(dry.preview ?? {});
    } catch {
      toast.error(copy.invalidFile);
    } finally {
      setImporting(false);
    }
  }

  async function handleConfirmImport() {
    if (!pendingVault) return;
    setImporting(true);
    try {
      const applied = await importSovereignVault(pendingVault, false);
      toast.success(copy.importSuccess, {
        description: mergeSummary(copy, applied.imported ?? {}),
      });
      setPendingVault(null);
      setPreviewCounts(null);
      onImported?.();
    } catch {
      toast.error(copy.actionFailed);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div
      data-testid="sovereign-vault-card"
      className="space-y-4 rounded-xl border border-border bg-card/80 p-4 shadow-xs"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheckIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              {copy.title}
            </h3>
            <p className="text-xs leading-5 text-muted-foreground">
              {copy.subtitle}
            </p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {copy.assets.map((asset) => (
                <Badge
                  key={asset}
                  variant="secondary"
                  className="text-micro font-normal"
                >
                  {asset}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            data-testid="vault-import-input"
            type="file"
            accept=".echovault,.json,application/json"
            className="hidden"
            onChange={(event) => void handleFilePicked(event)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="vault-import-btn"
            disabled={importing}
            onClick={() => fileRef.current?.click()}
          >
            <UploadIcon className="mr-1.5 size-3.5" aria-hidden="true" />
            {copy.importBtn}
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="vault-export-btn"
            disabled={exporting}
            onClick={() => void handleExport()}
          >
            <DownloadIcon className="mr-1.5 size-3.5" aria-hidden="true" />
            {copy.exportBtn}
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/25 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <KeyRoundIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <Label
              htmlFor="vault-redact-switch"
              className="text-xs font-medium"
            >
              {copy.redactLabel}
            </Label>
            <p className="text-micro text-muted-foreground">
              {copy.redactHint}
            </p>
          </div>
        </div>
        <input
          id="vault-redact-switch"
          type="checkbox"
          checked={redactSecrets}
          onChange={(e) => setRedactSecrets(e.target.checked)}
          className="size-4 shrink-0 cursor-pointer accent-primary rounded border-border"
        />
      </div>

      {pendingVault && previewCounts ? (
        <div
          data-testid="vault-import-preview"
          className="flex flex-col gap-2.5 rounded-lg border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2Icon
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <div>
              <div className="text-xs font-medium text-foreground">
                {copy.previewTitle}
              </div>
              <div className="whitespace-pre-line text-micro text-muted-foreground">
                {mergeSummary(copy, previewCounts)}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={importing}
              onClick={() => {
                setPendingVault(null);
                setPreviewCounts(null);
              }}
            >
              {copy.cancelBtn}
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="vault-confirm-import-btn"
              disabled={importing}
              onClick={() => void handleConfirmImport()}
            >
              {copy.confirmBtn}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
