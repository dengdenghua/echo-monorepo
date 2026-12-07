"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from appliance import native_dlna, native_time_machine, native_webdav_control
from appliance import native_storage as _ns
from appliance.native_storage_pool import zfs_scan_snapshot
from appliance.native_storage_probe import Probe
from appliance.omv_protocol import (
    BTRFS_SNAPSHOT_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_DELETE_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_LOCK_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_RESTORE_COPY_CONTROL_CAPABILITY,
    SHARED_FOLDER_DELETE_CONTROL_CAPABILITY,
    SHARED_FOLDER_RENAME_CONTROL_CAPABILITY,
)


def block_devices() -> list[dict[str, Any]]:
    """Enumerate physical disks via ``lsblk`` (kernel is the authority)."""
    return _ns._probe_block_devices().value


def _probe_block_devices() -> Probe:
    out = _ns._run(
        "lsblk",
        "-J",
        "-b",
        "-o",
        "NAME,SIZE,TYPE,MOUNTPOINT,FSTYPE,MODEL,SERIAL,ROTA,PKNAME",
    )
    probe_evidence = _ns.evidence("block-devices", _ns._now(), out)
    try:
        payload = json.loads(out or getattr(out, "partial_stdout", ""))
    except json.JSONDecodeError:
        payload = None
    if not isinstance(payload, dict) or not isinstance(payload.get("blockdevices"), list):
        _ns.parsed(probe_evidence, 0, invalid=True)
        return _ns.Probe([], probe_evidence)

    devices: list[dict[str, Any]] = []
    invalid = False
    has_btrfs = False
    has_md = False
    has_zfs = False

    def walk(node: Any) -> None:
        nonlocal invalid, has_btrfs, has_md, has_zfs
        if not isinstance(node, dict):
            invalid = True
            return
        name = node.get("name")
        node_type = node.get("type")
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_.!+-]+", name):
            invalid = True
            return
        if not isinstance(node_type, str) or _ns._int(node.get("size")) is None:
            invalid = True
            return
        has_md = has_md or node_type == "md" or node_type.startswith("raid")
        filesystem_type = node.get("fstype")
        if filesystem_type is not None and not isinstance(filesystem_type, str):
            invalid = True
            filesystem_type = None
        has_zfs = has_zfs or filesystem_type in {"zfs", "zfs_member"}
        has_btrfs = has_btrfs or filesystem_type == "btrfs"
        if (
            node_type
            in {"disk", "rom", "part", "lvm", "md", "raid0", "raid1", "raid5", "raid6", "raid10"}
            and node_type == "disk"
            and (_ns._int(node.get("size")) or 0) >= _ns._MIN_DISK_BYTES
        ):
            devices.append(
                {
                    "devicefile": f"/dev/{name}",
                    "type": node_type,
                    "sizeBytes": _ns._int(node.get("size")),
                    "filesystemType": filesystem_type or None,
                    "rotational": None
                    if node.get("rota") is None
                    else bool(node.get("rota") == "1" or node.get("rota") is True),
                    "model": str(node.get("model") or "").strip() or None,
                    "serial": str(node.get("serial") or "").strip() or None,
                    "parentDevicefiles": [],
                }
            )
        children = node.get("children") or []
        if not isinstance(children, list):
            invalid = True
            return
        for child in children:
            walk(child)

    for node in payload.get("blockdevices") or []:
        walk(node)
    _ns.parsed(probe_evidence, len(devices), invalid=invalid)
    probe_evidence["mdraidPresent"] = has_md
    probe_evidence["zfsPresent"] = has_zfs
    probe_evidence["btrfsPresent"] = has_btrfs
    return _ns.Probe(devices, probe_evidence)


def md_arrays() -> list[dict[str, Any]]:
    """Parse ``/proc/mdstat`` into the OMV RAID array shape."""
    return _ns._probe_md_arrays().value


def _probe_md_arrays(*, expected: bool = False) -> Probe:
    probe_evidence = _ns.evidence("mdraid", _ns._now(), required=expected)
    try:
        with open("/proc/mdstat", encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except FileNotFoundError:
        probe_evidence.update(
            state="unavailable" if expected else "not-applicable", code="not_present"
        )
        return _ns.Probe([], probe_evidence)
    except OSError as exc:
        probe_evidence.update(
            state="error",
            required=True,
            code="permission_denied" if isinstance(exc, PermissionError) else "read_failed",
        )
        return _ns.Probe([], probe_evidence)

    arrays: list[dict[str, Any]] = []
    invalid = not bool(re.search(r"^Personalities\s*:", text, re.MULTILINE))
    for match in re.finditer(r"^(md\S+)\s*:\s*(.*(?:\n[ \t]+.*)*)", text, re.MULTILINE):
        name, body = match.groups()
        level = "unknown"
        for candidate in ("raid0", "raid10", "raid1", "raid5", "raid6", "linear"):
            if candidate in body:
                level = candidate
                break
        status = "unknown"
        for token, mapped in _ns._MD_STATE_MAP.items():
            if re.search(rf"\b{re.escape(token)}\b", body):
                status = mapped
                break
        # "[UU]" / "[U_]" patterns describe member states
        member_block = re.search(r"\[([U_]+)\]", body)
        total = active = None
        if member_block:
            slots = member_block.group(1)
            total = len(slots)
            active = slots.count("U")
            if active < total:
                status = "degraded"
        progress = None
        progress_match = re.search(r"=\s*(\d+(?:\.\d+)?)%", body)
        if progress_match:
            progress = int(float(progress_match.group(1)))
        operation = None
        for token in ("recovery", "resync", "check", "reshape"):
            if token in body:
                operation = token
                break
        arrays.append(
            {
                "devicefile": f"/dev/{name}",
                "level": level,
                "status": status,
                "totalDevices": total,
                "activeDevices": active,
                "operation": operation,
                "operationPercent": progress,
            }
        )
        invalid = invalid or status == "unknown"
    _ns.parsed(probe_evidence, len(arrays), invalid=invalid)
    if arrays or invalid or expected:
        probe_evidence["required"] = True
    if not arrays and not invalid and not expected:
        probe_evidence.update(state="not-applicable", code="not_present")
    return _ns.Probe(arrays, probe_evidence)


def zfs_pools() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (arrays, alerts) derived from ``zpool list``/``zpool status``."""
    return _ns._probe_zfs_pools().value


def _probe_zfs_pools(*, expected: bool = False) -> Probe:
    out = _ns._run("zpool", "list", "-H", "-p", "-o", "name,size,alloc,free,health,cap,frag")
    probe_evidence = _ns.evidence("zfs", _ns._now(), out, required=expected)
    raw_output = out or getattr(out, "partial_stdout", "")
    if probe_evidence["state"] != "ok" and not raw_output:
        if probe_evidence.get("code") == "tool_missing" and not expected:
            probe_evidence["state"] = "not-applicable"
        else:
            probe_evidence["required"] = True
        return _ns.Probe(([], []), probe_evidence)
    out = raw_output
    if not out:
        probe_evidence.update(
            state="empty" if expected else "not-applicable",
            code="empty_inventory" if expected else "not_present",
        )
        return _ns.Probe(([], []), probe_evidence)
    if out.strip() == "no pools available" and not expected:
        probe_evidence.update(state="not-applicable", code="not_present")
        return _ns.Probe(([], []), probe_evidence)

    arrays: list[dict[str, Any]] = []
    alerts: list[dict[str, Any]] = []
    invalid = False
    for line in out.strip().splitlines():
        parts = line.split("\t")
        if len(parts) < 5:
            invalid = True
            continue
        name, size, _alloc, _free, health = parts[0], parts[1], parts[2], parts[3], parts[4]
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]*", name) or _ns._int(size) is None:
            invalid = True
            continue
        detail = _ns._run("zpool", "status", name, timeout=10.0)
        if getattr(detail, "state", "ok") != "ok" and probe_evidence["state"] == "ok":
            probe_evidence.update(state="partial", code=getattr(detail, "code", "read_failed"))
        elif not re.search(r"^\s*state:\s*\S+", detail, re.MULTILINE):
            invalid = True
        detail_state = re.search(r"^\s*state:\s*(\S+)", detail, re.MULTILINE)
        if detail_state and detail_state.group(1) != health:
            current_health = detail_state.group(1)
            # Inventory and detail are not an atomic snapshot. Preserve a known
            # fault from either read; a later positive read cannot erase it.
            severity = {"healthy": 0, "warning": 1, "degraded": 2, "critical": 3}
            if severity.get(
                _ns._ZFS_HEALTH_TO_STATE.get(current_health, "unknown"), -1
            ) > severity.get(_ns._ZFS_HEALTH_TO_STATE.get(health, "unknown"), -1):
                health = current_health
            if probe_evidence["state"] == "ok":
                probe_evidence.update(state="partial", code="conflicting_health")
        level = _ns._zfs_level(name, detail)
        status = _ns._ZFS_HEALTH_TO_STATE.get(health, "unknown")
        operation, operation_percent = _ns._zfs_maintenance_operation(name, detail)
        arrays.append(
            {
                "devicefile": name,
                "level": level,
                "status": status,
                "totalDevices": None,
                "activeDevices": None,
                "operation": operation,
                "operationPercent": operation_percent,
                "sizeBytes": _ns._int(size),
                "health": health,
                "kind": "zfs",
            }
        )
        invalid = invalid or status == "unknown"
        if status in {"degraded", "critical", "warning"}:
            severity = "critical" if status == "critical" else "warning"
            alerts.append(
                {
                    "id": f"zfs:{name}",
                    "code": f"zfs.{health.lower()}",
                    "severity": severity,
                    "resource": name,
                    "message": f"ZFS 存储池 {name} 状态: {health}",
                }
            )
    probe_evidence["required"] = True
    _ns.parsed(probe_evidence, len(arrays), invalid=invalid)
    return _ns.Probe((arrays, alerts), probe_evidence)


def _zfs_level(pool: str, status: str | None = None) -> str:
    if status is None:
        status = _ns._run("zpool", "status", pool, timeout=10.0)
    match = re.search(
        r"^\s*(\S+)-\d+\s+(ONLINE|DEGRADED|FAULTED|OFFLINE|UNAVAIL)", status, re.MULTILINE
    )
    if match:
        return match.group(1)
    if "raidz2" in status:
        return "raidz2"
    if "raidz1" in status or "raidz" in status:
        return "raidz1"
    if "mirror" in status:
        return "mirror"
    return "zfs"


def _zfs_maintenance_operation(
    pool: str, status: str | None = None
) -> tuple[str | None, int | None]:
    if status is None:
        status = _ns._run("zpool", "status", pool, timeout=10.0)
    try:
        scan = zfs_scan_snapshot(status)
    except OSError:
        return None, None
    if scan["state"] != "inProgress" or scan["kind"] not in {"scrub", "resilver"}:
        return None, None
    progress = scan["progressPercent"]
    return scan["kind"], int(progress) if progress is not None else None


def storage_topology() -> dict[str, Any]:
    """Devices + arrays (mdraid, Btrfs, and ZFS) in the OMV topology shape."""
    device_probe = _ns._probe_block_devices()
    md_probe = _ns._probe_md_arrays(expected=device_probe.evidence.get("mdraidPresent", False))
    zfs_probe = _ns._probe_zfs_pools(expected=device_probe.evidence.get("zfsPresent", False))
    zfs, _alerts = zfs_probe.value
    btrfs_probe = _ns._probe_btrfs_filesystems(
        expected=device_probe.evidence.get("btrfsPresent", False),
        runner=_ns._run,
        checked_at=_ns._now(),
    )
    return {
        "devices": device_probe.value,
        "arrays": [*md_probe.value, *btrfs_probe.value, *zfs],
        "readOnly": True,
        **_ns.observation(
            [device_probe.evidence, md_probe.evidence, btrfs_probe.evidence, zfs_probe.evidence]
        ),
    }


def filesystems() -> list[dict[str, Any]]:
    """Mounted filesystems with capacity, in the OMV filesystem shape."""
    return _ns._probe_filesystems().value


def _probe_filesystems() -> Probe:
    out = _ns._run("df", "-B1", "-P", "-T")
    probe_evidence = _ns.evidence("filesystems", _ns._now(), out)
    out = out or getattr(out, "partial_stdout", "")
    if not out:
        _ns.parsed(probe_evidence, 0, invalid=True)
        return _ns.Probe([], probe_evidence)
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    quota_tools_available = _ns._native_quota_tools_available()
    invalid = not out.splitlines()[0].startswith("Filesystem")
    for line in out.strip().splitlines()[1:]:
        parts = line.split()
        if len(parts) < 7:
            invalid = True
            continue
        devicefile, fstype, size, used, available, _used_percent, mountpoint = (
            parts[0],
            parts[1],
            parts[2],
            parts[3],
            parts[4],
            parts[5],
            " ".join(parts[6:]),
        )
        if fstype in _ns._PSEUDO_FS or devicefile in seen:
            continue
        seen.add(devicefile)
        size_i = _ns._int(size)
        used_i = _ns._int(used)
        available_i = _ns._int(available)
        if size_i is None or size_i <= 0 or available_i is None or used_i is None or used_i < 0:
            invalid = True
            continue
        if _ns.shutil.which("findmnt") is None:
            mount_known = False
            read_only = False
            if probe_evidence["state"] == "ok":
                probe_evidence.update(state="partial", code="tool_missing")
        else:
            mount_options = _ns._run(
                "findmnt", "-n", "-o", "OPTIONS", "-T", mountpoint, timeout=10.0
            )
            mount_tokens = {
                item.strip().casefold() for item in mount_options.split(",") if item.strip()
            }
            mount_known = getattr(mount_options, "state", "ok") == "ok" and bool(
                mount_tokens & {"ro", "rw"}
            )
            read_only = "ro" in mount_tokens and "rw" not in mount_tokens
            if not mount_known and probe_evidence["state"] == "ok":
                probe_evidence.update(
                    state="partial", code=getattr(mount_options, "code", None) or "parse_failed"
                )
        supports_quota = _ns._native_data_mountpoint(mountpoint) and (
            fstype == "zfs"
            or fstype in _ns._NATIVE_KERNEL_QUOTA_FILESYSTEMS
            and quota_tools_available
        )
        entries.append(
            {
                "devicefile": devicefile,
                "parentdevicefile": None,
                # Native Linux tooling does not expose an OMV UUID for every
                # mounted dataset (notably ZFS). Keep a stable provider-local
                # identity so quota and shared-folder plans can bind without
                # returning a host path to the browser.
                "uuid": _ns._filesystem_uuid(devicefile, mountpoint),
                "label": mountpoint.split("/")[-1] or mountpoint,
                "type": fstype,
                "mountpoint": mountpoint,
                "sizeBytes": size_i,
                "availableBytes": available_i,
                "usedPercent": _ns._percent(used_i, size_i),
                "readOnly": read_only,
                "mountOptionsKnown": mount_known,
                "supportsAcl": False,
                # ZFS uses native userquota/groupquota properties. ext2/3/4
                # and XFS use the standard kernel quota tools when installed;
                # the plan path still verifies that quotas are enabled.
                "supportsQuota": supports_quota,
            }
        )
    _ns.parsed(probe_evidence, len(entries), invalid=invalid)
    return _ns.Probe(entries, probe_evidence)


def _smart_json(devicefile: str, extra: tuple[str, ...] = ("-H",)) -> dict[str, Any]:
    return _ns._run_json("smartctl", "-j", *extra, devicefile)


def smart_report(devicefile: str) -> dict[str, Any]:
    """Full SMART report for one device (OVM ``OmvSmart`` shape)."""
    return _ns._probe_smart_device(devicefile, extra=("-H", "-A", "-i")).value


def _probe_smart_device(
    devicefile: str,
    *,
    size_bytes: int | None = None,
    extra: tuple[str, ...] = ("-H", "-i"),
    preserve_standby: bool = False,
) -> Probe:
    arguments = ("-n", "standby,0", *extra) if preserve_standby else extra
    payload = _ns._smart_json(devicefile, arguments)
    probe_evidence = dict(
        getattr(payload, "probe_evidence", _ns.evidence("smart", _ns._now(), target=devicefile))
    )
    # Malformed nested JSON is an observation failure, never an endpoint 500.
    nested_names = ("smart_status", "smart_support", "temperature", "power_on_time", "smartctl")
    invalid = any(name in payload and not isinstance(payload[name], dict) for name in nested_names)

    def field(name: str, key: str) -> Any:
        value = payload.get(name)
        return value.get(key) if isinstance(value, dict) else None

    raw_power_mode = payload.get("power_mode")
    if isinstance(raw_power_mode, dict):
        raw_power_mode = raw_power_mode.get("string")
    power_mode = (
        raw_power_mode.strip().split(maxsplit=1)[0].casefold()
        if isinstance(raw_power_mode, str) and raw_power_mode.strip()
        else None
    )
    if preserve_standby and power_mode in {"sleep", "standby"}:
        # A sleeping HDD is intentionally not a failed SMART read. Excluding
        # this one deferred probe from aggregate coverage prevents the health
        # poll itself from defeating the configured idle policy.
        probe_evidence.update(
            state="not-applicable",
            code="device_standby",
            required=False,
            count=0,
        )
        result = {
            "devicefile": devicefile,
            "model": payload.get("model_name") or None,
            "health": "UNKNOWN",
            "temperatureC": None,
            "powerOnHours": None,
            "powerCycles": None,
            "powerState": power_mode,
            **_ns.observation([probe_evidence]),
        }
        if size_bytes is not None:
            result["sizeBytes"] = size_bytes
        return _ns.Probe(result, probe_evidence)

    passed = field("smart_status", "passed")
    exit_code = probe_evidence.get("exitCode", 0)
    # Negative subprocess codes mean signals, not smartctl health bits.
    exit_code = exit_code if isinstance(exit_code, int) and 0 <= exit_code <= 255 else 0
    # Even when -H passes, bits 4-7 convey threshold/log evidence worth showing.
    health = (
        "FAILED"
        if passed is False or exit_code & 24
        else "WARNING"
        if exit_code & 224
        else "PASSED"
        if passed is True
        else "UNKNOWN"
    )
    if probe_evidence["state"] in {"error", "unavailable"}:
        # A failed command cannot provide a fresh positive health conclusion.
        if health == "PASSED":
            health = "UNKNOWN"
    elif invalid:
        probe_evidence.update(
            state="partial" if passed in (True, False) else "error", code="parse_failed"
        )
    elif passed is not True and passed is not False and not exit_code & 248:
        probe_evidence.update(
            state="unavailable",
            code="unsupported"
            if field("smart_support", "available") is False
            else "health_unreported",
        )
    probe_evidence["count"] = int(
        health != "UNKNOWN" or field("temperature", "current") is not None
    )
    result = {
        "devicefile": devicefile,
        "model": payload.get("model_name") or None,
        "health": health,
        "temperatureC": _ns._int(field("temperature", "current")),
        "powerOnHours": _ns._int(field("power_on_time", "hours")),
        "powerCycles": _ns._int(payload.get("power_cycle_count") or 0) or None,
        **_ns.observation([probe_evidence]),
    }
    if size_bytes is not None:
        result["sizeBytes"] = size_bytes
    return _ns.Probe(result, probe_evidence)


def smart_devices() -> list[dict[str, Any]]:
    """Quick SMART health for every physical disk (parallel, bounded)."""
    return [probe.value for probe in _ns._probe_smart_devices(_ns.block_devices())]


def _probe_smart_devices(known: list[dict[str, Any]]) -> list[Probe]:
    def probe(device: dict[str, Any]) -> Probe:
        return _ns._probe_smart_device(
            device["devicefile"],
            size_bytes=device.get("sizeBytes"),
            preserve_standby=device.get("rotational") is True,
        )

    if not known:
        return []
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(probe, known))


def _usage_alerts(fs_entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    alerts: list[dict[str, Any]] = []
    for entry in fs_entries:
        used = entry.get("usedPercent")
        if used is None:
            continue
        if used >= _ns._USAGE_CRITICAL_PERCENT:
            severity = "critical"
        elif used >= _ns._USAGE_WARN_PERCENT:
            severity = "warning"
        else:
            continue
        alerts.append(
            {
                "id": f"usage:{entry['devicefile']}",
                "code": "filesystem.usage",
                "severity": severity,
                "resource": entry["mountpoint"],
                "message": f"{entry['mountpoint']} 已用 {used}%",
            }
        )
    return alerts


def _native_health_alert(
    *, code: str, severity: str, resource: str, message: str, at: str
) -> dict[str, Any]:
    """Build a deterministic alert without claiming a failed probe is healthy."""
    alert_id = hashlib.sha256(f"{code}\0{resource}".encode()).hexdigest()[:24]
    return {
        "id": alert_id,
        "code": code,
        "severity": severity,
        "resource": resource,
        "message": message,
        "firstSeenAt": at,
        "lastSeenAt": at,
        "occurrences": 1,
    }


def storage_health() -> dict[str, Any]:
    """Aggregate current observations without inventing a successful monitor run."""
    checked_at = _ns._now()
    filesystem_probe = _ns._probe_filesystems()
    device_probe = _ns._probe_block_devices()
    fs_entries = filesystem_probe.value
    zfs_probe = _ns._probe_zfs_pools(
        expected=(
            device_probe.evidence.get("zfsPresent", False)
            or any(item.get("type") == "zfs" for item in fs_entries)
        )
    )
    zfs, zfs_alerts = zfs_probe.value
    md_probe = _ns._probe_md_arrays(expected=device_probe.evidence.get("mdraidPresent", False))
    arrays = md_probe.value
    btrfs_probe = _ns._probe_btrfs_filesystems(
        expected=(
            device_probe.evidence.get("btrfsPresent", False)
            or any(item.get("type") == "btrfs" for item in fs_entries)
        ),
        runner=_ns._run,
        checked_at=checked_at,
    )
    btrfs = btrfs_probe.value
    smart_probes = _ns._probe_smart_devices(device_probe.value)
    probes = [
        device_probe.evidence,
        filesystem_probe.evidence,
        md_probe.evidence,
        btrfs_probe.evidence,
        zfs_probe.evidence,
        *(probe.evidence for probe in smart_probes),
    ]
    alerts = [*zfs_alerts, *_ns._usage_alerts(fs_entries)]
    for array in arrays:
        if array.get("status") in {"degraded", "critical", "inactive"}:
            alerts.append(
                _ns._native_health_alert(
                    code="raid.degraded",
                    severity="critical" if array["status"] == "critical" else "warning",
                    resource=array["devicefile"],
                    message=f"软阵列 {array['devicefile']} 未处于健康状态",
                    at=checked_at,
                )
            )
    for filesystem in btrfs:
        if filesystem["status"] in {"degraded", "critical", "warning"}:
            if filesystem["status"] == "degraded":
                code = "btrfs.device.missing"
                message = f"Btrfs 卷 {filesystem['mountpoint']} 缺少成员设备"
            elif filesystem["readOnly"]:
                code = "btrfs.mount.read-only"
                message = f"Btrfs 卷 {filesystem['mountpoint']} 当前为只读挂载"
            else:
                code = "btrfs.device.errors"
                message = (
                    f"Btrfs 卷 {filesystem['mountpoint']} 累计设备或校验错误 "
                    f"{filesystem['deviceErrorCount']} 次"
                )
            alerts.append(
                _ns._native_health_alert(
                    code=code,
                    severity="critical" if filesystem["status"] == "critical" else "warning",
                    resource=filesystem["mountpoint"],
                    message=message,
                    at=checked_at,
                )
            )
    for probe in smart_probes:
        device = probe.value
        if device["health"] in {"FAILED", "WARNING"}:
            failed = device["health"] == "FAILED"
            alerts.append(
                _ns._native_health_alert(
                    code="smart.failed" if failed else "smart.history",
                    severity="critical" if failed else "warning",
                    resource=device["devicefile"],
                    message=(
                        f"{device['devicefile']} SMART 报告当前健康或阈值异常，请检查并保护数据"
                        if failed
                        else f"{device['devicefile']} SMART 报告历史阈值、错误或自检记录，请检查详情"
                    ),
                    at=checked_at,
                )
            )
    return {
        "schemaVersion": _ns.SCHEMA_VERSION,
        **_ns.health_observation(probes, alerts, checked_at=checked_at),
        "readOnly": True,
        "source": "native",
        "pools": len(zfs) + len(btrfs),
        "arrays": len(arrays) + len(btrfs) + len(zfs),
        "filesystems": len(fs_entries),
        "devices": len(device_probe.value),
    }


_NATIVE_WRITE_CAPABILITIES = (
    "shared-folder.create.simple.v1",
    SHARED_FOLDER_RENAME_CONTROL_CAPABILITY,
    "shared-folder.detach.safe.v1",
    SHARED_FOLDER_DELETE_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_DELETE_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_LOCK_CONTROL_CAPABILITY,
    BTRFS_SNAPSHOT_RESTORE_COPY_CONTROL_CAPABILITY,
    "shared-folder.snapshot.schedule.latest.v1",
    "shared-folder.snapshot.schedule.retention.v2",
    "account.group.create.v1",
    "account.user.create.v1",
    "account.user.password.reset.v1",
    "shared-folder.privilege.simple.v1",
    "smb.share.desired.v1",
    native_time_machine.TIME_MACHINE_CAPABILITY,
    native_dlna.DLNA_CAPABILITY,
    native_webdav_control.WEBDAV_CAPABILITY,
    "nfs.share.private-network.v1",
    "nfs.share.remove.safe.v1",
    "filesystem.quota.user-group.v1",
    "storage.pool.zfs-mirror.create.v1",
    "storage.array.mdraid1.create.v1",
    "storage.array.mdraid1.replace-failed.blank.v1",
    "storage.array.mdraid.check.start.v1",
    "storage.array.mdraid.check.schedule.v1",
    "storage.volume.ext4.create-mount.v1",
    "storage.volume.ext4.offline-check.v1",
    "storage.volume.btrfs-raid1.create-mount.v1",
    "storage.volume.btrfs-raid1.replace-missing.blank.v1",
    "storage.volume.btrfs.scrub.start.v1",
    "storage.volume.btrfs.scrub.schedule.v1",
    "storage.disk.idle.configure.v1",
    "storage.pool.zfs-mirror.replace.blank.v1",
    "storage.pool.zfs.export.safe.v1",
    "storage.pool.zfs.import.echo-root.v1",
    "storage.pool.zfs.scrub.start.v1",
    "power.ups-shutdown-policy.v1",
    "power.ups.local-usb.configure.v1",
    "storage.smart.self-test.start.v1",
    "storage.smart.self-test.schedule.v1",
)


def _native_write_capabilities() -> list[str]:
    """Publish only write slices whose host-side prerequisites are present.

    Capability discovery is part of the UI contract: a missing optional host
    package should disable its control instead of advertising a button that
    can only fail later during ``plan``.  The shared-folder slice itself uses
    Python/POSIX primitives and remains available; it still requires a
    mounted writable NAS target at plan time.
    """
    unavailable: set[str] = set()
    if not _ns._native_command_tools_available("groupadd"):
        unavailable.add("account.group.create.v1")
    if not _ns._native_command_tools_available("useradd", "chpasswd", "smbpasswd"):
        unavailable.add("account.user.create.v1")
    if not _ns._native_command_tools_available("chpasswd", "smbpasswd"):
        unavailable.add("account.user.password.reset.v1")
    if not _ns._native_command_tools_available("getfacl", "setfacl"):
        unavailable.add("shared-folder.privilege.simple.v1")
    if not _ns._native_command_tools_available("btrfs"):
        unavailable.add(BTRFS_SNAPSHOT_CONTROL_CAPABILITY)
        unavailable.add(BTRFS_SNAPSHOT_DELETE_CONTROL_CAPABILITY)
        unavailable.add(BTRFS_SNAPSHOT_LOCK_CONTROL_CAPABILITY)
        unavailable.add(BTRFS_SNAPSHOT_RESTORE_COPY_CONTROL_CAPABILITY)
        unavailable.add("shared-folder.snapshot.schedule.latest.v1")
        unavailable.add("shared-folder.snapshot.schedule.retention.v2")
    elif not _ns._native_btrfs_snapshot_scheduler_available():
        unavailable.add("shared-folder.snapshot.schedule.latest.v1")
        unavailable.add("shared-folder.snapshot.schedule.retention.v2")
    if (
        not _ns._native_command_tools_available("net", "smbd", "firewall-cmd")
        or not _ns._native_smb_users_group_available()
    ):
        unavailable.add("smb.share.desired.v1")
    if not _ns.native_time_machine.capability_available():
        unavailable.add(_ns.native_time_machine.TIME_MACHINE_CAPABILITY)
    if not _ns.native_dlna.capability_available():
        unavailable.add(_ns.native_dlna.DLNA_CAPABILITY)
    if not _ns.native_webdav_control.capability_available():
        unavailable.add(_ns.native_webdav_control.WEBDAV_CAPABILITY)
    if not _ns._native_command_tools_available("exportfs", "firewall-cmd"):
        unavailable.add("nfs.share.private-network.v1")
        unavailable.add("nfs.share.remove.safe.v1")
    if not (_ns._native_command_tools_available("zfs") or _ns._native_quota_tools_available()):
        unavailable.add("filesystem.quota.user-group.v1")
    if not _ns._native_command_tools_available("zpool", "zfs", "lsblk", "wipefs"):
        unavailable.add("storage.pool.zfs-mirror.create.v1")
        unavailable.add("storage.pool.zfs-mirror.replace.blank.v1")
    if not _ns._native_command_tools_available("mdadm", "lsblk", "wipefs", "update-initramfs"):
        unavailable.add("storage.array.mdraid1.create.v1")
    if not _ns._native_command_tools_available("mdadm", "lsblk", "wipefs"):
        unavailable.add("storage.array.mdraid1.replace-failed.blank.v1")
    if not _ns._native_command_tools_available("mdadm", "lsblk"):
        unavailable.add("storage.array.mdraid.check.start.v1")
    if (
        not _ns._native_command_tools_available("mdadm", "lsblk", "systemctl")
        or not _ns._native_mdraid_check_scheduler_available()
    ):
        unavailable.add("storage.array.mdraid.check.schedule.v1")
    if not _ns._native_command_tools_available(
        "mdadm",
        "blkid",
        "findmnt",
        "mkfs.ext4",
        "mount",
        "systemctl",
        "umount",
        "wipefs",
    ):
        unavailable.add("storage.volume.ext4.create-mount.v1")
    if not _ns._native_command_tools_available(
        "blkid", "e2fsck", "findmnt", "mdadm", "systemctl", "systemd-escape"
    ):
        unavailable.add("storage.volume.ext4.offline-check.v1")
    if not _ns._native_command_tools_available(
        "blkid",
        "btrfs",
        "findmnt",
        "lsblk",
        "mkfs.btrfs",
        "mount",
        "systemctl",
        "umount",
        "wipefs",
    ):
        unavailable.add("storage.volume.btrfs-raid1.create-mount.v1")
    if not _ns._native_command_tools_available("btrfs", "findmnt"):
        unavailable.add("storage.volume.btrfs.scrub.start.v1")
    if (
        not _ns._native_command_tools_available("btrfs", "findmnt", "systemctl")
        or not _ns._native_btrfs_scrub_scheduler_available()
    ):
        unavailable.add("storage.volume.btrfs.scrub.schedule.v1")
    if not _ns._native_command_tools_available("btrfs", "findmnt", "lsblk", "wipefs"):
        unavailable.add("storage.volume.btrfs-raid1.replace-missing.blank.v1")
    if not _ns._native_command_tools_available("zpool", "zfs"):
        unavailable.add("storage.pool.zfs.export.safe.v1")
        unavailable.add("storage.pool.zfs.import.echo-root.v1")
        unavailable.add("storage.pool.zfs.scrub.start.v1")
    if not _ns._native_command_tools_available("upsc", "systemctl"):
        unavailable.add("power.ups-shutdown-policy.v1")
    if (
        not _ns._native_command_tools_available("upsc", "systemctl")
        or not _ns._native_nut_usb_driver_available()
    ):
        unavailable.add("power.ups.local-usb.configure.v1")
    if not _ns._native_command_tools_available("smartctl"):
        unavailable.add("storage.smart.self-test.start.v1")
        unavailable.add("storage.smart.self-test.schedule.v1")
    if (
        not _ns._native_command_tools_available("hdparm", "lsblk")
        or not _ns._native_disk_idle_service_available()
    ):
        unavailable.add("storage.disk.idle.configure.v1")
    return [
        capability for capability in _NATIVE_WRITE_CAPABILITIES if capability not in unavailable
    ]


def status() -> dict[str, Any]:
    """The native plane is always 'configured' — it needs no external panel."""
    device_probe = _ns._probe_block_devices()
    observed = _ns.observation([device_probe.evidence])
    return {
        "configured": True,
        "readOnly": False,
        "adminUrl": None,
        "capabilities": _ns._native_write_capabilities(),
        "source": "native",
        "devices": len(device_probe.value),
        "state": "ready"
        if observed["coverage"] == "complete"
        else "degraded"
        if observed["available"]
        else "unknown",
        **observed,
    }
