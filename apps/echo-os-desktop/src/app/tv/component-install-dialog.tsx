import { useState } from "react";
import { Download, X } from "lucide-react";
import type { OSComponentItem } from "@/core/appliance/profile";

interface TVComponentInstallDialogProps {
  component: OSComponentItem;
  onInstall: () => Promise<void>;
  onClose: () => void;
}

export function TVComponentInstallDialog({
  component,
  onInstall,
  onClose,
}: TVComponentInstallDialogProps) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  const handleConfirm = async () => {
    setInstalling(true);
    setError("");
    try {
      await onInstall();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "下载安装失败，请稍后重试。",
      );
      setInstalling(false);
    }
  };

  return (
    <div
      className="tv-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`安装${component.name}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !installing) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="tv-dialog">
        <div className="tv-dialog-header">
          <h2>需要按需安装「{component.name}」</h2>
          <button
            type="button"
            data-tv-focus
            aria-label="关闭"
            disabled={installing}
            onClick={onClose}
          >
            <X />
          </button>
        </div>
        <p>{component.description}</p>
        <p className="tv-muted">
          当前设备为轻量 TV 出厂模式，预计下载约 {component.estimatedMb} MB；
          后续可随时卸载，个人数据将保留在本机。
        </p>
        {error && (
          <p role="alert" className="tv-error">
            {error}
          </p>
        )}
        <div className="tv-actions">
          <button
            type="button"
            data-tv-focus
            disabled={installing}
            onClick={() => void handleConfirm()}
          >
            <Download />
            {installing ? "正在下载安装…" : "立即下载并进入"}
          </button>
          <button
            type="button"
            data-tv-focus
            disabled={installing}
            onClick={onClose}
          >
            暂不安装
          </button>
        </div>
      </div>
    </div>
  );
}
