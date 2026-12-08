"""ZFS, md RAID1, EXT4, UPS, SMART, and disk-idle Pydantic request models."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from appliance.omv_protocol import (
    EXT4_CHECK_DESIRED_SCHEMA,
    EXT4_VOLUME_DESIRED_SCHEMA,
    MDRAID1_DESIRED_SCHEMA,
    MDRAID1_REPLACE_DESIRED_SCHEMA,
    MDRAID_CHECK_DESIRED_SCHEMA,
    SMART_SELF_TEST_DESIRED_SCHEMA,
    ZFS_MIRROR_DESIRED_SCHEMA,
    ZFS_MIRROR_REPLACE_DESIRED_SCHEMA,
    ZFS_POOL_EXPORT_DESIRED_SCHEMA,
    ZFS_POOL_IMPORT_DESIRED_SCHEMA,
    ZFS_SCRUB_DESIRED_SCHEMA,
    validate_ext4_check_desired,
    validate_ext4_volume_desired,
    validate_mdraid1_desired,
    validate_mdraid1_replace_desired,
    validate_mdraid_check_desired,
    validate_smart_self_test_desired,
    validate_zfs_mirror_desired,
    validate_zfs_mirror_replace_desired,
    validate_zfs_pool_export_desired,
    validate_zfs_pool_import_desired,
    validate_zfs_scrub_desired,
)


class ZfsMirrorDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.zfs-mirror-desired.v1"] = Field(
        default=ZFS_MIRROR_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=32)
    devices: list[str] = Field(min_length=2, max_length=2)
    data_loss_confirmed: Literal[True] = Field(alias="dataLossConfirmed")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        try:
            return validate_zfs_mirror_desired(
                {
                    "schema": ZFS_MIRROR_DESIRED_SCHEMA,
                    "name": value,
                    "devices": ["/dev/sdb", "/dev/sdc"],
                    "dataLossConfirmed": True,
                }
            )["name"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("devices")
    @classmethod
    def validate_devices(cls, value: list[str]) -> list[str]:
        try:
            return validate_zfs_mirror_desired(
                {
                    "schema": ZFS_MIRROR_DESIRED_SCHEMA,
                    "name": "tank",
                    "devices": value,
                    "dataLossConfirmed": True,
                }
            )["devices"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class ZfsMirrorApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: ZfsMirrorDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class MdRaid1DesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.mdraid1-desired.v1"] = Field(
        default=MDRAID1_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=27)
    devices: list[str] = Field(min_length=2, max_length=2)
    data_loss_confirmed: Literal[True] = Field(alias="dataLossConfirmed")

    @field_validator("name", "devices")
    @classmethod
    def validate_mdraid_field(cls, value: Any, info: Any) -> Any:
        payload = {
            "schema": MDRAID1_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "data",
            "devices": value if info.field_name == "devices" else ["/dev/sdb", "/dev/sdc"],
            "dataLossConfirmed": True,
        }
        try:
            return validate_mdraid1_desired(payload)[info.field_name]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class MdRaid1ApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: MdRaid1DesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class MdRaid1ReplaceDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.mdraid1-replace-desired.v1"] = Field(
        default=MDRAID1_REPLACE_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=27)
    array_uuid: str = Field(alias="arrayUuid")
    replacement_device: str = Field(min_length=8, max_length=128, alias="replacementDevice")
    data_preserved: Literal[True] = Field(alias="dataPreserved")

    @field_validator("name", "array_uuid", "replacement_device")
    @classmethod
    def validate_mdraid_replace_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": MDRAID1_REPLACE_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "data",
            "arrayUuid": (
                value if info.field_name == "array_uuid" else "11111111:22222222:33333333:44444444"
            ),
            "replacementDevice": (value if info.field_name == "replacement_device" else "/dev/sdb"),
            "dataPreserved": True,
        }
        try:
            normalized = validate_mdraid1_replace_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        field = {
            "name": "name",
            "array_uuid": "arrayUuid",
            "replacement_device": "replacementDevice",
        }[info.field_name]
        return normalized[field]


class MdRaid1ReplaceApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: MdRaid1ReplaceDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class MdRaidCheckDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.mdraid-check-desired.v1"] = Field(
        default=MDRAID_CHECK_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=27)
    array_uuid: str = Field(alias="arrayUuid")
    operation: Literal["start"] = "start"

    @field_validator("name", "array_uuid")
    @classmethod
    def validate_mdraid_check_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": MDRAID_CHECK_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "data",
            "arrayUuid": (
                value if info.field_name == "array_uuid" else "11111111:22222222:33333333:44444444"
            ),
            "operation": "start",
        }
        try:
            normalized = validate_mdraid_check_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        return normalized["name" if info.field_name == "name" else "arrayUuid"]


class MdRaidCheckApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: MdRaidCheckDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class MdRaidCheckSchedulePolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.mdraid-check-schedule-desired.v1"] = Field(
        default="echo.mdraid-check-schedule-desired.v1",
        alias="schema",
    )
    enabled: bool


class MdRaidCheckSchedulePolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: MdRaidCheckSchedulePolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class Ext4VolumeDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.ext4-volume-desired.v1"] = Field(
        default=EXT4_VOLUME_DESIRED_SCHEMA,
        alias="schema",
    )
    array_uuid: str = Field(alias="arrayUuid")
    name: str = Field(min_length=1, max_length=16)
    data_loss_confirmed: Literal[True] = Field(alias="dataLossConfirmed")

    @field_validator("array_uuid", "name")
    @classmethod
    def validate_ext4_volume_field(cls, value: Any, info: Any) -> Any:
        payload = {
            "schema": EXT4_VOLUME_DESIRED_SCHEMA,
            "arrayUuid": (
                value if info.field_name == "array_uuid" else "11111111:22222222:33333333:44444444"
            ),
            "name": value if info.field_name == "name" else "family",
            "dataLossConfirmed": True,
        }
        try:
            return validate_ext4_volume_desired(payload)[
                "arrayUuid" if info.field_name == "array_uuid" else "name"
            ]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class Ext4VolumeApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: Ext4VolumeDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class Ext4CheckDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.ext4-check-desired.v1"] = Field(
        default=EXT4_CHECK_DESIRED_SCHEMA,
        alias="schema",
    )
    filesystem_uuid: str = Field(min_length=36, max_length=36, alias="filesystemUuid")
    operation: Literal["check"] = "check"

    @field_validator("filesystem_uuid")
    @classmethod
    def validate_filesystem_uuid(cls, value: str) -> str:
        try:
            return validate_ext4_check_desired(
                {
                    "schema": EXT4_CHECK_DESIRED_SCHEMA,
                    "filesystemUuid": value,
                    "operation": "check",
                }
            )["filesystemUuid"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class Ext4CheckApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: Ext4CheckDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class ZfsMirrorReplaceDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.zfs-mirror-replace-desired.v1"] = Field(
        default=ZFS_MIRROR_REPLACE_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=32)
    pool_guid: str = Field(min_length=1, max_length=20, alias="poolGuid")
    old_vdev_guid: str = Field(min_length=1, max_length=20, alias="oldVdevGuid")
    replacement_device: str = Field(min_length=8, max_length=128, alias="replacementDevice")
    data_preserved: Literal[True] = Field(alias="dataPreserved")

    @field_validator("name", "pool_guid", "old_vdev_guid", "replacement_device")
    @classmethod
    def validate_identity_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": ZFS_MIRROR_REPLACE_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "tank",
            "poolGuid": value if info.field_name == "pool_guid" else "1",
            "oldVdevGuid": value if info.field_name == "old_vdev_guid" else "2",
            "replacementDevice": (value if info.field_name == "replacement_device" else "/dev/sdb"),
            "dataPreserved": True,
        }
        try:
            normalized = validate_zfs_mirror_replace_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        field = {
            "name": "name",
            "pool_guid": "poolGuid",
            "old_vdev_guid": "oldVdevGuid",
            "replacement_device": "replacementDevice",
        }[info.field_name]
        return normalized[field]


class ZfsMirrorReplaceApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: ZfsMirrorReplaceDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class ZfsPoolExportDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.zfs-pool-export-desired.v1"] = Field(
        default=ZFS_POOL_EXPORT_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=32)
    pool_guid: str = Field(min_length=1, max_length=20, alias="poolGuid")
    data_preserved: Literal[True] = Field(alias="dataPreserved")

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        try:
            return validate_zfs_pool_export_desired(
                {
                    "schema": ZFS_POOL_EXPORT_DESIRED_SCHEMA,
                    "name": value,
                    "poolGuid": "1",
                    "dataPreserved": True,
                }
            )["name"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("pool_guid")
    @classmethod
    def validate_pool_guid(cls, value: str) -> str:
        try:
            return validate_zfs_pool_export_desired(
                {
                    "schema": ZFS_POOL_EXPORT_DESIRED_SCHEMA,
                    "name": "tank",
                    "poolGuid": value,
                    "dataPreserved": True,
                }
            )["poolGuid"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class ZfsPoolExportApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: ZfsPoolExportDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class ZfsPoolImportDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.zfs-pool-import-desired.v1"] = Field(
        default=ZFS_POOL_IMPORT_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=32)
    pool_guid: str = Field(min_length=1, max_length=20, alias="poolGuid")
    mount_policy: Literal["echoDataRootOnly"] = Field(alias="mountPolicy")

    @field_validator("name", "pool_guid")
    @classmethod
    def validate_identity_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": ZFS_POOL_IMPORT_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "tank",
            "poolGuid": value if info.field_name == "pool_guid" else "1",
            "mountPolicy": "echoDataRootOnly",
        }
        try:
            normalized = validate_zfs_pool_import_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        return normalized["name" if info.field_name == "name" else "poolGuid"]


class ZfsPoolImportApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: ZfsPoolImportDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class ZfsScrubDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.zfs-scrub-desired.v1"] = Field(
        default=ZFS_SCRUB_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=32)
    pool_guid: str = Field(min_length=1, max_length=20, alias="poolGuid")
    operation: Literal["start"] = "start"

    @field_validator("name", "pool_guid")
    @classmethod
    def validate_identity_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": ZFS_SCRUB_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "tank",
            "poolGuid": value if info.field_name == "pool_guid" else "1",
            "operation": "start",
        }
        try:
            normalized = validate_zfs_scrub_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        return normalized["name" if info.field_name == "name" else "poolGuid"]


class ZfsScrubApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: ZfsScrubDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class UpsShutdownPolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.ups-shutdown-policy-desired.v1"] = Field(
        default="echo.ups-shutdown-policy-desired.v1",
        alias="schema",
    )
    enabled: bool
    required_consecutive_samples: int = Field(
        default=3,
        ge=2,
        le=12,
        alias="requiredConsecutiveSamples",
    )


class UpsShutdownPolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: UpsShutdownPolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class NutLocalUpsDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.nut-local-ups-desired.v1"] = Field(
        default="echo.nut-local-ups-desired.v1",
        alias="schema",
    )
    enabled: bool
    driver: Literal[
        "usbhid-ups",
        "blazer_usb",
        "nutdrv_qx",
        "bcmxcp_usb",
        "richcomm_usb",
        "tripplite_usb",
    ] = "usbhid-ups"


class NutLocalUpsApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: NutLocalUpsDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class SmartSelfTestDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.smart-self-test-desired.v1"] = Field(
        default=SMART_SELF_TEST_DESIRED_SCHEMA,
        alias="schema",
    )
    devicefile: str = Field(min_length=5, max_length=256)
    test: Literal["short", "long"]

    @field_validator("devicefile")
    @classmethod
    def validate_device(cls, value: str) -> str:
        try:
            return validate_smart_self_test_desired(
                {
                    "schema": SMART_SELF_TEST_DESIRED_SCHEMA,
                    "devicefile": value,
                    "test": "short",
                }
            )["devicefile"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class SmartSelfTestApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: SmartSelfTestDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class SmartSchedulePolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.smart-self-test-schedule-desired.v1"] = Field(
        default="echo.smart-self-test-schedule-desired.v1",
        alias="schema",
    )
    enabled: bool


class SmartSchedulePolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: SmartSchedulePolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class DiskIdlePolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.disk-idle-policy-desired.v1"] = Field(
        default="echo.disk-idle-policy-desired.v1",
        alias="schema",
    )
    idle_minutes: int = Field(strict=True, alias="idleMinutes")

    @field_validator("idle_minutes")
    @classmethod
    def validate_idle_minutes(cls, value: int) -> int:
        if value not in {0, 30, 60, 120, 240}:
            raise ValueError("idleMinutes must be one of 0, 30, 60, 120, or 240")
        return value


class DiskIdlePolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: DiskIdlePolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")
