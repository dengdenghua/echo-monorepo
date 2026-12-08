"""Btrfs snapshot, RAID1, scrub, and replacement Pydantic request models."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from appliance.omv_protocol import (
    BTRFS_RAID1_DESIRED_SCHEMA,
    BTRFS_REPLACE_DESIRED_SCHEMA,
    BTRFS_SCRUB_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA,
    validate_btrfs_raid1_desired,
    validate_btrfs_replace_desired,
    validate_btrfs_scrub_desired,
    validate_btrfs_snapshot_delete_desired,
    validate_btrfs_snapshot_desired,
    validate_btrfs_snapshot_lock_desired,
    validate_btrfs_snapshot_restore_copy_desired,
    validate_omv_uuid,
)


class BtrfsSnapshotDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-snapshot-desired.v1"] = Field(
        default=BTRFS_SNAPSHOT_DESIRED_SCHEMA,
        alias="schema",
    )
    shared_folder_ref: str = Field(min_length=36, max_length=36, alias="sharedFolderRef")
    name: str = Field(min_length=1, max_length=32)

    @field_validator("shared_folder_ref", "name")
    @classmethod
    def validate_snapshot_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": BTRFS_SNAPSHOT_DESIRED_SCHEMA,
            "sharedFolderRef": (
                value
                if info.field_name == "shared_folder_ref"
                else "11111111-2222-4333-8444-555555555555"
            ),
            "name": value if info.field_name == "name" else "snapshot",
        }
        try:
            normalized = validate_btrfs_snapshot_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        return normalized["sharedFolderRef" if info.field_name == "shared_folder_ref" else "name"]


class BtrfsSnapshotApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsSnapshotDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsSnapshotDeleteDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-snapshot-delete-desired.v1"] = Field(
        default=BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA,
        alias="schema",
    )
    shared_folder_ref: str = Field(min_length=36, max_length=36, alias="sharedFolderRef")
    snapshot_id: str = Field(min_length=36, max_length=36, alias="snapshotId")

    @field_validator("shared_folder_ref", "snapshot_id")
    @classmethod
    def validate_snapshot_delete_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA,
            "sharedFolderRef": (
                value
                if info.field_name == "shared_folder_ref"
                else "11111111-2222-4333-8444-555555555555"
            ),
            "snapshotId": (
                value
                if info.field_name == "snapshot_id"
                else "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
            ),
        }
        try:
            normalized = validate_btrfs_snapshot_delete_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        key = "sharedFolderRef" if info.field_name == "shared_folder_ref" else "snapshotId"
        return normalized[key]


class BtrfsSnapshotDeleteApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsSnapshotDeleteDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsSnapshotLockDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.btrfs-snapshot-lock-desired.v1"] = Field(
        default=BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA,
        alias="schema",
    )
    shared_folder_ref: str = Field(min_length=36, max_length=36, alias="sharedFolderRef")
    snapshot_id: str = Field(min_length=36, max_length=36, alias="snapshotId")
    locked: bool = Field(strict=True)

    @field_validator("shared_folder_ref", "snapshot_id")
    @classmethod
    def validate_snapshot_lock_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA,
            "sharedFolderRef": (
                value
                if info.field_name == "shared_folder_ref"
                else "11111111-2222-4333-8444-555555555555"
            ),
            "snapshotId": (
                value
                if info.field_name == "snapshot_id"
                else "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
            ),
            "locked": True,
        }
        try:
            normalized = validate_btrfs_snapshot_lock_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        key = "sharedFolderRef" if info.field_name == "shared_folder_ref" else "snapshotId"
        return normalized[key]


class BtrfsSnapshotLockApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsSnapshotLockDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsSnapshotRestoreCopyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-snapshot-restore-copy-desired.v1"] = Field(
        default=BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA,
        alias="schema",
    )
    shared_folder_ref: str = Field(min_length=36, max_length=36, alias="sharedFolderRef")
    snapshot_id: str = Field(min_length=36, max_length=36, alias="snapshotId")
    name: str = Field(min_length=1, max_length=64)

    @field_validator("shared_folder_ref", "snapshot_id", "name")
    @classmethod
    def validate_restore_copy_field(cls, value: str, info: Any) -> str:
        payload = {
            "schema": BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA,
            "sharedFolderRef": (
                value
                if info.field_name == "shared_folder_ref"
                else "11111111-2222-4333-8444-555555555555"
            ),
            "snapshotId": (
                value
                if info.field_name == "snapshot_id"
                else "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
            ),
            "name": value if info.field_name == "name" else "recovered_share",
        }
        try:
            normalized = validate_btrfs_snapshot_restore_copy_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        key = {
            "shared_folder_ref": "sharedFolderRef",
            "snapshot_id": "snapshotId",
            "name": "name",
        }[info.field_name]
        return normalized[key]


class BtrfsSnapshotRestoreCopyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsSnapshotRestoreCopyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsSnapshotRetentionPolicy(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["latest", "days", "months"]
    value: int = Field(strict=True, ge=1, le=3650)

    @model_validator(mode="after")
    def validate_mode_limit(self) -> BtrfsSnapshotRetentionPolicy:
        maximum = {"latest": 64, "days": 3650, "months": 120}[self.mode]
        if self.value > maximum:
            raise ValueError(f"retention value for {self.mode} must not exceed {maximum}")
        return self


class BtrfsSnapshotSchedulePolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal[
        "echo.btrfs-snapshot-schedule-desired.v1",
        "echo.btrfs-snapshot-schedule-desired.v2",
    ] = Field(
        default="echo.btrfs-snapshot-schedule-desired.v2",
        alias="schema",
    )
    shared_folder_ref: str = Field(min_length=36, max_length=36, alias="sharedFolderRef")
    enabled: bool = Field(strict=True)
    keep_latest: int | None = Field(default=None, strict=True, ge=1, le=64, alias="keepLatest")
    retention: BtrfsSnapshotRetentionPolicy | None = None

    @field_validator("shared_folder_ref")
    @classmethod
    def validate_shared_folder_ref(cls, value: str) -> str:
        try:
            return validate_omv_uuid(value).lower()
        except ValueError as exc:
            raise ValueError("sharedFolderRef must be an OMV UUID") from exc

    @model_validator(mode="after")
    def validate_versioned_retention(self) -> BtrfsSnapshotSchedulePolicyDesiredState:
        if self.schema_name.endswith(".v1"):
            if self.keep_latest is None or self.retention is not None:
                raise ValueError("v1 schedule requires only keepLatest")
        elif self.retention is None or self.keep_latest is not None:
            raise ValueError("v2 schedule requires only retention")
        return self

    def normalized_retention(self) -> dict[str, Any]:
        if self.retention is not None:
            return self.retention.model_dump()
        assert self.keep_latest is not None
        return {"mode": "latest", "value": self.keep_latest}


class BtrfsSnapshotSchedulePolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsSnapshotSchedulePolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsRaid1DesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-raid1-desired.v1"] = Field(
        default=BTRFS_RAID1_DESIRED_SCHEMA,
        alias="schema",
    )
    name: str = Field(min_length=1, max_length=16)
    devices: list[str] = Field(min_length=2, max_length=2)
    data_loss_confirmed: Literal[True] = Field(alias="dataLossConfirmed")

    @field_validator("name", "devices")
    @classmethod
    def validate_btrfs_field(cls, value: Any, info: Any) -> Any:
        payload = {
            "schema": BTRFS_RAID1_DESIRED_SCHEMA,
            "name": value if info.field_name == "name" else "family",
            "devices": value if info.field_name == "devices" else ["/dev/sdb", "/dev/sdc"],
            "dataLossConfirmed": True,
        }
        try:
            return validate_btrfs_raid1_desired(payload)[info.field_name]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class BtrfsRaid1ApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsRaid1DesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsScrubDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-scrub-desired.v1"] = Field(
        default=BTRFS_SCRUB_DESIRED_SCHEMA,
        alias="schema",
    )
    filesystem_uuid: str = Field(alias="filesystemUuid")
    operation: Literal["start"] = "start"

    @field_validator("filesystem_uuid")
    @classmethod
    def validate_filesystem_uuid(cls, value: str) -> str:
        try:
            return validate_btrfs_scrub_desired(
                {
                    "schema": BTRFS_SCRUB_DESIRED_SCHEMA,
                    "filesystemUuid": value,
                    "operation": "start",
                }
            )["filesystemUuid"]
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


class BtrfsScrubApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsScrubDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsScrubSchedulePolicyDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.btrfs-scrub-schedule-desired.v1"] = Field(
        default="echo.btrfs-scrub-schedule-desired.v1",
        alias="schema",
    )
    enabled: bool = Field(strict=True)


class BtrfsScrubSchedulePolicyApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsScrubSchedulePolicyDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")


class BtrfsReplaceDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_name: Literal["echo.omv.btrfs-replace-desired.v1"] = Field(
        default=BTRFS_REPLACE_DESIRED_SCHEMA,
        alias="schema",
    )
    filesystem_uuid: str = Field(alias="filesystemUuid")
    missing_devid: int = Field(alias="missingDevid", strict=True, ge=1, le=2**32 - 1)
    replacement_device: str = Field(alias="replacementDevice")
    data_preserved: Literal[True] = Field(alias="dataPreserved")

    @field_validator("filesystem_uuid", "missing_devid", "replacement_device")
    @classmethod
    def validate_replacement_field(cls, value: Any, info: Any) -> Any:
        payload = {
            "schema": BTRFS_REPLACE_DESIRED_SCHEMA,
            "filesystemUuid": (
                value
                if info.field_name == "filesystem_uuid"
                else "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
            ),
            "missingDevid": value if info.field_name == "missing_devid" else 2,
            "replacementDevice": (value if info.field_name == "replacement_device" else "/dev/sdc"),
            "dataPreserved": True,
        }
        try:
            normalized = validate_btrfs_replace_desired(payload)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc
        aliases = {
            "filesystem_uuid": "filesystemUuid",
            "missing_devid": "missingDevid",
            "replacement_device": "replacementDevice",
        }
        return normalized[aliases[info.field_name]]


class BtrfsReplaceApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    desired: BtrfsReplaceDesiredState
    plan_id: str = Field(pattern=r"^[0-9a-f]{64}$", alias="planId")
