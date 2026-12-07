"""Foreground Windows folder picker and safe directory-only browser helpers."""

from __future__ import annotations

import base64
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from fastapi import HTTPException

_BROWSE_SKIP_DIRS_CASEFOLD = {
    "$recycle.bin",
    "system volume information",
    "recovery",
    "config.msi",
    "msocache",
    ".git",
    "node_modules",
    "__pycache__",
    ".venv",
    "venv",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
}
_MAX_BROWSE_ENTRIES = 300


def _resolve_existing_dir(raw_path: str | None) -> Path | None:
    if not raw_path or not raw_path.strip():
        return None
    cleaned = raw_path.strip()
    if os.name == "nt" and len(cleaned) == 2 and cleaned[1] == ":" and cleaned[0].isalpha():
        cleaned = f"{cleaned}\\"
    try:
        candidate = Path(cleaned).expanduser().resolve(strict=False)
        if candidate.exists() and candidate.is_dir():
            return candidate
    except (OSError, RuntimeError):
        return None
    return None


def pick_directory_windows(default_path: str | None) -> str | None:
    """Open the modern Explorer folder picker (or WinForms fallback) on top of the UI."""
    resolved = _resolve_existing_dir(default_path)
    selected_path = str(resolved) if resolved is not None else ""
    selected_path_b64 = base64.b64encode(selected_path.encode("utf-8")).decode("ascii")
    script = rf"""
Add-Type -AssemblyName System.Windows.Forms
$code = @'
using System;
using System.Runtime.InteropServices;
public static class EchoModernFolderPicker {{
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
    private class FileOpenDialog {{}}
    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOpenDialog {{
        [PreserveSig] int Show(IntPtr parent);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
        void SetOptions(uint fos); void GetOptions(out uint fos);
        void SetDefaultFolder(IShellItem psi); void SetFolder(IShellItem psi); void GetFolder(out IShellItem psi);
        void GetCurrentSelection(); void SetFileName(); void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
        void SetFileNameLabel(); void GetResult(out IShellItem ppsi);
    }}
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {{
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    }}
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);
    public static string Pick(IntPtr owner, string title, string initialDir) {{
        var dialog = (IFileOpenDialog)new FileOpenDialog();
        uint options;
        dialog.GetOptions(out options);
        dialog.SetOptions(options | 0x00000020 | 0x00000040 | 0x00000800);
        if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
        if (!string.IsNullOrEmpty(initialDir)) {{
            Guid iid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
            IShellItem folder;
            if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref iid, out folder) == 0 && folder != null) {{
                dialog.SetFolder(folder);
            }}
        }}
        int hr = dialog.Show(owner);
        if (hr != 0) return string.Empty;
        IShellItem item;
        dialog.GetResult(out item);
        string path;
        item.GetDisplayName(0x80058000, out path);
        return path ?? string.Empty;
    }}
}}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$selectedPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('{selected_path_b64}'))
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Show()
$owner.Activate()
try {{
  try {{
    Add-Type -Language CSharp -TypeDefinition $code -ErrorAction Stop
    $picked = [EchoModernFolderPicker]::Pick($owner.Handle, '选择工作区文件夹', $selectedPath)
    if ($picked) {{ [Console]::Out.Write($picked) }}
  }} catch {{
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = '选择工作区文件夹'
    $dialog.ShowNewFolderButton = $true
    if ($selectedPath) {{ $dialog.SelectedPath = $selectedPath }}
    if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{
      [Console]::Out.Write($dialog.SelectedPath)
    }}
  }}
}} finally {{
  $owner.Dispose()
}}
"""
    encoded_script = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    completed = subprocess.run(
        [
            "powershell",
            "-NoProfile",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            encoded_script,
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        check=False,
    )
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or "folder picker failed")
    value = completed.stdout.strip()
    return value or None


def _root_browse_entries() -> list[dict[str, Any]]:
    candidates: list[tuple[str, Path]] = []
    home = Path.home()
    if home.is_dir():
        candidates.append((home.name or str(home), home))
    for folder_name, label in (("Desktop", "Desktop"), ("Documents", "Documents")):
        sub = home / folder_name
        if sub.is_dir():
            candidates.append((label, sub))
    try:
        from runtime.platform.process.paths import project_root

        proj = project_root()
        if proj.is_dir():
            candidates.append((proj.name or str(proj), proj))
    except (ImportError, OSError, RuntimeError):
        cwd = Path.cwd().resolve()
        if cwd.is_dir():
            candidates.append((cwd.name or str(cwd), cwd))

    if sys.platform.startswith("win") or os.name == "nt":
        for code in range(ord("A"), ord("Z") + 1):
            drive = f"{chr(code)}:\\"
            if os.path.isdir(drive):
                candidates.append((f"{chr(code)}:", Path(drive)))
    else:
        candidates.append(("/", Path("/")))

    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for label, candidate in candidates:
        try:
            resolved = candidate.expanduser().resolve(strict=False)
        except (OSError, RuntimeError):
            continue
        if not resolved.exists() or not resolved.is_dir():
            continue
        key = str(resolved).casefold() if os.name == "nt" else str(resolved)
        if key in seen:
            continue
        seen.add(key)
        entries.append(
            {
                "name": label,
                "path": str(resolved),
                "type": "dir",
                "depth": 0,
                "size": None,
            }
        )
    return entries


def list_local_browse_dirs(path: str | None = None) -> dict[str, Any]:
    """Return local directories (never file contents) for interactive workspace selection."""
    if not path or not path.strip():
        return {"path": "", "parent": None, "entries": _root_browse_entries()}

    resolved = _resolve_existing_dir(path)
    if resolved is None:
        raise HTTPException(404, f"directory not found: {path}")

    entries: list[dict[str, Any]] = []
    try:
        with os.scandir(resolved) as it:
            for item in it:
                name = item.name
                if name.casefold() in _BROWSE_SKIP_DIRS_CASEFOLD:
                    continue
                try:
                    if not item.is_dir():
                        continue
                except OSError:
                    continue
                entries.append(
                    {
                        "name": name,
                        "path": item.path,
                        "type": "dir",
                        "depth": 0,
                        "size": None,
                    }
                )
    except OSError as exc:
        raise HTTPException(403, f"cannot list directory: {exc}") from exc

    entries.sort(key=lambda entry: str(entry["name"]).casefold())
    parent = "" if resolved.parent == resolved else str(resolved.parent)
    return {
        "path": str(resolved),
        "parent": parent,
        "entries": entries[:_MAX_BROWSE_ENTRIES],
    }
