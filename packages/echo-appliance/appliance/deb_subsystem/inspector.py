"""Pure-Python Debian (.deb) package archive inspector and safety validator.

Parses the standard Unix ``ar`` envelope (``!<arch>\\n``), validates the
``debian-binary`` member (format ``2.0``), extracts ``control.tar.*``, and
parses RFC822-style ``DEBIAN/control`` fields without executing any external
binary or maintainer script.
"""

from __future__ import annotations

import hashlib
import io
import mmap
import platform
import re
import tarfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

MAX_DEB_PACKAGE_BYTES = 256 * 1024 * 1024
MAX_CONTROL_ARCHIVE_BYTES = 8 * 1024 * 1024
MAX_CONTROL_FILE_BYTES = 256 * 1024

_AR_MAGIC = b"!<arch>\n"
_PACKAGE_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9+.-]{0,127}$")
_VERSION_RE = re.compile(r"^[0-9A-Za-z.+:~-]{1,128}$")
_ARCH_RE = re.compile(r"^[a-z0-9-]{1,32}$")


class DebInspectionError(ValueError):
    """Raised when an uploaded or local .deb file is malformed or unsafe."""


@dataclass(frozen=True)
class DebPackageMetadata:
    package: str
    version: str
    architecture: str
    summary: str
    description: str
    maintainer: str
    section: str
    depends: tuple[str, ...]
    installed_size_kb: int | None
    size_bytes: int
    sha256: str
    filename: str
    host_architecture: str
    compatible: bool
    warnings: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "package": self.package,
            "version": self.version,
            "architecture": self.architecture,
            "summary": self.summary,
            "description": self.description,
            "maintainer": self.maintainer,
            "section": self.section,
            "depends": list(self.depends),
            "installedSizeKb": self.installed_size_kb,
            "sizeBytes": self.size_bytes,
            "sha256": self.sha256,
            "filename": self.filename,
            "hostArchitecture": self.host_architecture,
            "compatible": self.compatible,
            "warnings": list(self.warnings),
        }


def current_debian_architecture(machine: str | None = None) -> str:
    raw = (machine or platform.machine() or "x86_64").strip().lower()
    mapping = {
        "x86_64": "amd64",
        "amd64": "amd64",
        "aarch64": "arm64",
        "arm64": "arm64",
        "armv7l": "armhf",
        "i386": "i386",
        "i686": "i386",
        "riscv64": "riscv64",
    }
    return mapping.get(raw, raw or "amd64")


def _iter_ar_members(data: bytes | mmap.mmap) -> list[tuple[str, bytes]]:
    if len(data) < len(_AR_MAGIC) or data[: len(_AR_MAGIC)] != _AR_MAGIC:
        raise DebInspectionError("文件不是有效的 Debian (.deb) 安装包（缺少 ar 文件头）")

    offset = len(_AR_MAGIC)
    members: list[tuple[str, bytes]] = []
    # A valid .deb has 3-4 top-level ar members (debian-binary, control.tar.*, data.tar.*, optional _gpg*).
    while offset < len(data) and len(members) < 16:
        if offset + 60 > len(data):
            raise DebInspectionError("Debian (.deb) 归档头被截断")
        header = data[offset : offset + 60]
        if header[58:60] != b"`\n":
            raise DebInspectionError("Debian (.deb) 归档头校验失败")
        raw_name = header[0:16].decode("ascii", errors="replace").strip()
        if raw_name.endswith("/"):
            raw_name = raw_name[:-1]
        raw_size = header[48:58].decode("ascii", errors="replace").strip()
        try:
            size = int(raw_size)
        except ValueError as exc:
            raise DebInspectionError(f"Debian (.deb) 成员长度非法: {raw_name}") from exc
        if size < 0 or offset + 60 + size > len(data):
            raise DebInspectionError(f"Debian (.deb) 成员数据越界: {raw_name}")

        body_start = offset + 60
        body_end = body_start + size
        # Only retain small metadata members in memory; skip huge data.tar.* payload copies.
        if raw_name == "debian-binary" or raw_name.startswith("control.tar"):
            if size > MAX_CONTROL_ARCHIVE_BYTES:
                raise DebInspectionError("Debian control 归档超过 8 MiB 安全上限")
            members.append((raw_name, data[body_start:body_end]))
        else:
            members.append((raw_name, b""))

        offset = body_end + (size % 2)
    return members


def _extract_control_text(member_name: str, payload: bytes) -> str:
    compression_mode: str
    if member_name == "control.tar":
        compression_mode = "r:"
    elif member_name == "control.tar.gz":
        compression_mode = "r:gz"
    elif member_name == "control.tar.xz":
        compression_mode = "r:xz"
    elif member_name == "control.tar.bz2":
        compression_mode = "r:bz2"
    elif member_name == "control.tar.zst":
        try:
            import zstandard  # type: ignore[import-not-found]
        except ImportError as exc:
            raise DebInspectionError(
                "该 .deb 使用 zstd 压缩的 control 归档，当前 Python 运行时缺少 zstandard 解压库"
            ) from exc
        decompressor = zstandard.ZstdDecompressor()
        with decompressor.stream_reader(io.BytesIO(payload)) as reader:
            raw_tar = reader.read(MAX_CONTROL_ARCHIVE_BYTES + 1)
        if len(raw_tar) > MAX_CONTROL_ARCHIVE_BYTES:
            raise DebInspectionError("解压后的 control.tar 超过安全上限")
        payload = raw_tar
        compression_mode = "r:"
    else:
        raise DebInspectionError(f"不支持的 control 归档格式: {member_name}")

    try:
        with tarfile.open(fileobj=io.BytesIO(payload), mode=compression_mode) as archive:
            for info in archive.getmembers():
                normalized = info.name.lstrip("./")
                if normalized == "control" and info.isfile():
                    if info.size > MAX_CONTROL_FILE_BYTES:
                        raise DebInspectionError("DEBIAN/control 文件超过大小上限")
                    extracted = archive.extractfile(info)
                    if extracted is None:
                        continue
                    return extracted.read(MAX_CONTROL_FILE_BYTES).decode("utf-8", errors="replace")
    except tarfile.TarError as exc:
        raise DebInspectionError(f"无法解析 {member_name}: {exc}") from exc

    raise DebInspectionError("Debian (.deb) 缺少 DEBIAN/control 元数据文件")


def _parse_control_fields(control_text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    current_key: str | None = None
    for raw_line in control_text.splitlines():
        if not raw_line.strip():
            continue
        if raw_line.startswith((" ", "\t")) and current_key is not None:
            continuation = raw_line.strip()
            fields[current_key] = (
                f"{fields[current_key]}\n{'' if continuation == '.' else continuation}"
            )
            continue
        if ":" not in raw_line:
            continue
        key, value = raw_line.split(":", 1)
        clean_key = key.strip().lower()
        if clean_key:
            fields[clean_key] = value.strip()
            current_key = clean_key
    return fields


def inspect_deb_bytes(
    data: bytes,
    *,
    filename: str = "",
    host_arch: str | None = None,
) -> DebPackageMetadata:
    """Validate and inspect raw ``.deb`` bytes without executing package scripts."""
    if not data:
        raise DebInspectionError("Debian (.deb) 文件为空")
    if len(data) > MAX_DEB_PACKAGE_BYTES:
        raise DebInspectionError(
            f"Debian (.deb) 文件超过最大限制 ({MAX_DEB_PACKAGE_BYTES // (1024 * 1024)} MiB)"
        )

    return _inspect_archive(data, filename=filename, host_arch=host_arch)


def _inspect_archive(
    data: bytes | mmap.mmap, *, filename: str, host_arch: str | None
) -> DebPackageMetadata:
    members = _iter_ar_members(data)
    by_name = {name: body for name, body in members}

    debian_binary = by_name.get("debian-binary")
    if debian_binary is None:
        raise DebInspectionError("Debian (.deb) 缺少 debian-binary 标识")
    format_ver = debian_binary.decode("ascii", errors="replace").strip()
    if not format_ver.startswith("2."):
        raise DebInspectionError(f"不支持的 Debian 包格式版本: {format_ver}")

    control_member = next(
        ((name, body) for name, body in members if name.startswith("control.tar")),
        None,
    )
    if control_member is None:
        raise DebInspectionError("Debian (.deb) 缺少 control.tar 归档")

    has_data_member = any(name.startswith("data.tar") for name, _ in members)
    if not has_data_member:
        raise DebInspectionError("Debian (.deb) 缺少 data.tar 安装内容")

    control_text = _extract_control_text(control_member[0], control_member[1])
    fields = _parse_control_fields(control_text)

    package = fields.get("package", "").strip()
    version = fields.get("version", "").strip()
    architecture = fields.get("architecture", "").strip().lower()
    if not _PACKAGE_NAME_RE.fullmatch(package):
        raise DebInspectionError(f"非法的 Debian 包名: {package or '(空)'}")
    if not _VERSION_RE.fullmatch(version):
        raise DebInspectionError(f"非法的 Debian 版本号: {version or '(空)'}")
    if not _ARCH_RE.fullmatch(architecture):
        raise DebInspectionError(f"非法的 Debian 架构字段: {architecture or '(空)'}")

    raw_desc = fields.get("description", "").strip()
    desc_lines = raw_desc.splitlines()
    summary = desc_lines[0].strip() if desc_lines else package
    description = (
        "\n".join(line.strip() for line in desc_lines[1:]).strip()
        if len(desc_lines) > 1
        else summary
    )

    raw_depends = fields.get("depends", "")
    depends = tuple(item.strip() for item in raw_depends.split(",") if item.strip())[:64]

    installed_size_kb: int | None = None
    if fields.get("installed-size", "").isdigit():
        installed_size_kb = int(fields["installed-size"])

    resolved_host_arch = current_debian_architecture(host_arch)
    compatible = architecture in ("all", resolved_host_arch)
    warnings: list[str] = []
    if not compatible:
        warnings.append(
            f"包架构为 {architecture}，当前 Echo OS 主机架构为 {resolved_host_arch}，可能无法直接运行。"
        )
    if depends:
        warnings.append(
            f"包含 {len(depends)} 项 Debian 依赖，安装时将在隔离的 Debian 容器内自动解析（离线环境下需自带完整依赖）。"
        )

    return DebPackageMetadata(
        package=package,
        version=version,
        architecture=architecture,
        summary=summary[:240],
        description=description[:2000],
        maintainer=fields.get("maintainer", "").strip()[:240],
        section=fields.get("section", "").strip()[:64],
        depends=depends,
        installed_size_kb=installed_size_kb,
        size_bytes=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        filename=Path(filename).name if filename else f"{package}_{version}_{architecture}.deb",
        host_architecture=resolved_host_arch,
        compatible=compatible,
        warnings=tuple(warnings),
    )


def inspect_deb_file(
    path: str | Path, *, host_arch: str | None = None, local_cli: bool = False
) -> DebPackageMetadata:
    target = Path(path)
    if not target.is_file() or target.is_symlink():
        raise DebInspectionError(f"无法读取 .deb 文件（不存在或为符号链接）: {target}")
    size = target.stat().st_size
    if not size:
        raise DebInspectionError("Debian (.deb) 文件为空")
    if not local_cli and size > MAX_DEB_PACKAGE_BYTES:
        raise DebInspectionError(
            f"Debian (.deb) 文件超过最大限制 ({MAX_DEB_PACKAGE_BYTES // (1024 * 1024)} MiB)"
        )
    # Local CLI packages can exceed the HTTP upload budget. Map the archive so
    # that hashing and metadata inspection do not need a second full-size copy.
    with (
        target.open("rb") as stream,
        mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data,
    ):
        return _inspect_archive(data, filename=target.name, host_arch=host_arch)
