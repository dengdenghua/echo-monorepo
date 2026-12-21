import { useRef, useState } from "react";
import { PackagePlus, Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import {
  inspectOfflinePackageFile,
  installOfflinePackage,
  type OfflinePackageInspection,
} from "@/appliance/offline-package";
import { decodeCinemaPluginShareCode, importCinemaPlugin } from "@/core/tv/cinema";
import { TVTextField } from "./text-field";
import { useTVCompanionUrl } from "./use-tv-companion-url";
import { useTVDialogFocus } from "./use-tv-focus";

export function TVOfflinePackageImportDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (message: string) => Promise<void> | void;
}) {
  const root = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useTVDialogFocus(root);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<OfflinePackageInspection | null>(
    null,
  );
  const [shareCode, setShareCode] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { url: companionUrl, hint: addressHint } = useTVCompanionUrl({
    kind: "cinema",
    id: "offline-import",
  });

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setError(null);
    setSelectedFile(file);
    try {
      const result = await inspectOfflinePackageFile(file);
      setInspection(result);
    } catch (reason) {
      setInspection(null);
      setError(reason instanceof Error ? reason.message : "无法识别所选离线包");
    }
  };

  const handleInstallFile = async () => {
    if (!selectedFile || !inspection || !inspection.canImport) return;
    setBusy(true);
    setError(null);
    try {
      const result = await installOfflinePackage(selectedFile, inspection, {
        overwrite,
        autoConnect: true,
      });
      if (result.status === "already_installed") {
        setError(result.message);
        return;
      }
      await onImported(result.message);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "离线安装包导入失败");
    } finally {
      setBusy(false);
    }
  };

  const handleImportShareCode = async () => {
    const trimmed = shareCode.trim();
    if (!trimmed) return;
    const decoded = decodeCinemaPluginShareCode(trimmed);
    if (!decoded) {
      setError("无法识别该分享码，请粘贴完整的 echo-cinema://v1/... 或 JSON 清单");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await importCinemaPlugin({
        code: trimmed,
        auto_connect: true,
      });
      const name = result.plugin?.name || decoded.name;
      await onImported(`已导入影视/片源插件「${name}」`);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "导入影视插件失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="tv-store-detail-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={root}
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label="导入离线安装包"
        className="tv-store-detail tv-store-import-dialog"
      >
        <div className="tv-store-detail-head">
          <div className="tv-store-detail-meta">
            <h2 className="tv-store-import-heading">
              <PackagePlus aria-hidden="true" />
              导入本地离线安装包
            </h2>
            <p className="tv-muted">
              支持 <code>.echo-plugin.json</code>（影视/片源）、
              <code>.zip</code>（技能/插件包）、<code>.deb</code>（容器安装至桌面模式）及{" "}
              <code>.flatpak</code> 桌面包检测。
            </p>
          </div>
        </div>

        <div className="tv-store-import-block">
          <div className="tv-actions">
            <button
              type="button"
              data-tv-focus
              data-tv-initial
              className="tv-primary"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              选择本地离线包文件
            </button>
            <input
              ref={fileInputRef}
              hidden
              type="file"
              aria-label="选择本地离线包文件"
              accept=".zip,.json,.flatpak,.flatpakref,.flatpakrepo,.deb,.AppImage"
              onChange={(event) => {
                void handleFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
          </div>

          {inspection && (
            <div
              className="tv-store-import-preview"
              data-testid="tv-offline-import-preview"
            >
              <strong>{inspection.title}</strong>
              <p>{inspection.summary}</p>
              {inspection.kind === "deb-package" && (
                <small>
                  提示：.deb 桌面应用会安装到持久化 Debian 容器并在桌面模式中显示图标，A/B 系统升级后保留。
                </small>
              )}
              {inspection.kind === "flatpak" && (
                <code>{inspection.cliCommand}</code>
              )}
              {inspection.kind === "unsupported" && (
                <small>建议：{inspection.recommendation}</small>
              )}
              {inspection.canImport &&
                (inspection.kind === "skill-zip" ||
                  inspection.kind === "plugin-zip") && (
                  <label className="tv-store-import-check">
                    <input
                      type="checkbox"
                      checked={overwrite}
                      onChange={(event) => setOverwrite(event.target.checked)}
                    />
                    覆盖已存在的同名技能/插件
                  </label>
                )}
            </div>
          )}
        </div>

        <div className="tv-store-import-block">
          <TVTextField
            label="粘贴影视插件分享码（echo-cinema://v1/...）"
            value={shareCode}
            onChange={setShareCode}
            placeholder="echo-cinema://v1/..."
          />
          {shareCode.trim() && (
            <div className="tv-actions">
              <button
                type="button"
                data-tv-focus
                className="tv-primary"
                disabled={busy}
                onClick={() => void handleImportShareCode()}
              >
                导入该分享码
              </button>
            </div>
          )}
        </div>

        <div className="tv-store-qr-panel" data-testid="tv-import-qr-panel">
          {companionUrl && <div className="tv-store-qr-code" aria-hidden="true">
            <QRCodeSVG
              value={companionUrl}
              size={96}
              bgColor="#ffffff"
              fgColor="#0f172a"
            />
          </div>}
          <div className="tv-store-qr-copy">
            <strong>
              <Smartphone aria-hidden="true" />
              手机扫码推送离线包到电视
            </strong>
            {companionUrl ? <p>
              如果不方便插 U 盘，可直接用手机扫码上传 <code>.echo-plugin.json</code>{" "}
              或 <code>.zip</code> 技能包并自动同步到大屏。
            </p> : <p>{addressHint}</p>}
          </div>
        </div>

        {error && (
          <p role="alert" className="tv-plugin-error">
            {error}
          </p>
        )}

        <div className="tv-actions">
          <button
            type="button"
            data-tv-focus
            data-tv-back
            disabled={busy}
            onClick={onClose}
          >
            关闭
          </button>
          {inspection?.canImport && (
            <button
              type="button"
              data-tv-focus
              className="tv-primary"
              disabled={busy}
              onClick={() => void handleInstallFile()}
            >
              {busy
                ? inspection.kind === "deb-package"
                  ? "正在容器内安装…"
                  : "正在校验并导入…"
                : inspection.kind === "deb-package"
                  ? "安装到 Debian 容器"
                  : "确认导入并安装"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
