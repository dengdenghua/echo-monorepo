"""SMB share controls for the host OMV bridge."""

from __future__ import annotations

from typing import Any

from appliance.omv_bridge_contract import (
    _OMV_UUID_PATTERN,
    _PLAN_ID_PATTERN,
    _SHARE_LIST_PARAMS,
    OMV_CONFIGOBJECT_NEW_UUID,
    SMB_PLAN_SCHEMA,
    _boolean,
    _canonical_hash,
    _uuid_from_plan,
    _validated_smb_desired,
    _validated_smb_share,
)
from appliance.omv_bridge_errors import (
    OmvBridgeConflict,
    OmvBridgeError,
    OmvBridgeValidationError,
)


class _OmvSharingSmbMixin:
    """SMB share controls composed into the bridge service facade."""

    def _smb_share_list(self) -> list[dict[str, Any]]:
        payload = self._runner("SMB", "getShareList", dict(_SHARE_LIST_PARAMS))
        result: list[dict[str, Any]] = []
        for item in self._share_list_data(payload, "SMB share list"):
            if not isinstance(item, dict):
                continue
            share_uuid = item.get("uuid")
            folder_ref = item.get("sharedfolderref")
            if (
                isinstance(share_uuid, str)
                and _OMV_UUID_PATTERN.fullmatch(share_uuid)
                and isinstance(folder_ref, str)
                and _OMV_UUID_PATTERN.fullmatch(folder_ref)
            ):
                result.append(
                    {
                        "uuid": share_uuid.lower(),
                        "sharedFolderRef": folder_ref.lower(),
                    }
                )
        return result

    def _assert_smb_clean(self) -> None:
        dirty = self._runner("Config", "isDirty", {"modules": ["samba"]})
        if not isinstance(dirty, bool):
            raise OmvBridgeError("OMV dirty-state response must be boolean")
        if dirty:
            raise OmvBridgeConflict(
                "OMV has unapplied SMB changes; apply or revert them in OMV first"
            )

    @staticmethod
    def _controlled_values(share: dict[str, Any] | None) -> dict[str, Any] | None:
        if share is None:
            return None
        return {
            "enabled": share["enable"],
            "readOnly": share["readonly"],
            "browseable": share["browseable"],
            "recycleBin": share["recyclebin"],
            "comment": share["comment"],
        }

    @staticmethod
    def _desired_values(desired: dict[str, Any]) -> dict[str, Any]:
        return {
            "enabled": desired["enabled"],
            "readOnly": desired["readOnly"],
            "browseable": desired["browseable"],
            "recycleBin": desired["recycleBin"],
            "comment": desired["comment"],
        }

    @staticmethod
    def _assert_simple_private_share(share: dict[str, Any]) -> None:
        if (
            share["guest"] != "no"
            or share["hostsallow"]
            or share["hostsdeny"]
            or share["extraoptions"]
        ):
            raise OmvBridgeConflict(
                "existing SMB share uses advanced or guest settings; manage it in OMV"
            )

    def _smb_context(
        self,
        desired: dict[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any] | None]:
        settings = self._runner("SMB", "getSettings", {})
        if not isinstance(settings, dict) or not _boolean(settings.get("enable")):
            raise OmvBridgeConflict("the OMV SMB service must be enabled first")

        folders = self.shared_folders()
        folder = next(
            (item for item in folders if item["uuid"].lower() == desired["sharedFolderRef"]),
            None,
        )
        if folder is None:
            raise OmvBridgeValidationError("shared folder is not enumerated by OMV")
        if folder["status"].casefold() not in {"ok", "online"}:
            raise OmvBridgeConflict("shared folder is not online")

        matching = [
            item
            for item in self._smb_share_list()
            if item["sharedFolderRef"] == desired["sharedFolderRef"]
        ]
        if len(matching) > 1:
            raise OmvBridgeConflict("OMV returned duplicate SMB shares for one folder")
        existing = None
        if matching:
            payload = self._runner("SMB", "getShare", {"uuid": matching[0]["uuid"]})
            existing = _validated_smb_share(payload)
            if existing["sharedfolderref"] != desired["sharedFolderRef"]:
                raise OmvBridgeConflict("OMV SMB share changed during planning")
            self._assert_simple_private_share(existing)
        return folder, existing

    def plan_smb_share(self, desired_state: Any) -> dict[str, Any]:
        desired = _validated_smb_desired(desired_state)
        with self._control_lock:
            self._assert_smb_clean()
            folder, existing = self._smb_context(desired)
            current = self._controlled_values(existing)
            wanted = self._desired_values(desired)
            base_revision = _canonical_hash(
                {
                    "folder": {
                        "uuid": folder["uuid"].lower(),
                        "name": folder["name"],
                        "status": folder["status"],
                    },
                    "share": existing,
                }
            )
            plan_id = _canonical_hash(
                {
                    "schema": SMB_PLAN_SCHEMA,
                    "baseRevision": base_revision,
                    "desired": desired,
                }
            )
            changes = [
                {
                    "field": field,
                    "before": None if current is None else current[field],
                    "after": after,
                }
                for field, after in wanted.items()
                if current is None or current[field] != after
            ]
            operation = "create" if existing is None else ("update" if changes else "none")
            return {
                "schema": SMB_PLAN_SCHEMA,
                "planId": plan_id,
                "baseRevision": base_revision,
                "operation": operation,
                "requiresApproval": operation != "none",
                "shareUuid": existing["uuid"] if existing else _uuid_from_plan(plan_id),
                "sharedFolder": {
                    "uuid": folder["uuid"].lower(),
                    "name": folder["name"],
                    "status": folder["status"],
                },
                "desired": desired,
                "changes": changes,
                "safety": {
                    "guestAccess": "disabled",
                    "advancedOptions": "notManaged",
                    "acl": "notManaged",
                },
            }

    @staticmethod
    def _new_smb_share(plan: dict[str, Any]) -> dict[str, Any]:
        desired = plan["desired"]
        return {
            # OMV does not accept a caller-selected UUID for new config
            # objects. Its well-known sentinel selects the create path and
            # OMV returns the generated UUID from SMB.setShare.
            "uuid": OMV_CONFIGOBJECT_NEW_UUID,
            "enable": desired["enabled"],
            "sharedfolderref": desired["sharedFolderRef"],
            "comment": desired["comment"],
            "guest": "no",
            "readonly": desired["readOnly"],
            "browseable": desired["browseable"],
            "recyclebin": desired["recycleBin"],
            "recyclemaxsize": 0,
            "recyclemaxage": 0,
            "hidedotfiles": True,
            "inheritacls": True,
            "inheritpermissions": False,
            "easupport": True,
            "storedosattributes": True,
            "hostsallow": "",
            "hostsdeny": "",
            "audit": False,
            "timemachine": False,
            "extraoptions": "",
        }

    def _apply_smb_config(self) -> None:
        result = self._runner(
            "Config",
            "applyChanges",
            {"modules": ["samba"], "force": False},
        )
        if not isinstance(result, list) or any(not isinstance(item, str) for item in result):
            raise OmvBridgeError("OMV apply response must be a module list")
        if "samba" not in result:
            raise OmvBridgeError("OMV did not deploy the Samba configuration")

    def apply_smb_share(self, desired_state: Any, plan_id: Any) -> dict[str, Any]:
        desired = _validated_smb_desired(desired_state)
        if not isinstance(plan_id, str) or _PLAN_ID_PATTERN.fullmatch(plan_id) is None:
            raise OmvBridgeValidationError("SMB plan ID is invalid")
        with self._control_lock:
            plan = self.plan_smb_share(desired)
            if plan["planId"] != plan_id:
                raise OmvBridgeConflict("SMB plan is stale; preview the change again")
            if plan["operation"] == "none":
                return {**plan, "applied": False, "verified": True}

            original = None
            if plan["operation"] == "update":
                original = _validated_smb_share(
                    self._runner("SMB", "getShare", {"uuid": plan["shareUuid"]})
                )
                self._assert_simple_private_share(original)
                desired_share = dict(original)
                desired_share.update(
                    {
                        "enable": desired["enabled"],
                        "comment": desired["comment"],
                        "readonly": desired["readOnly"],
                        "browseable": desired["browseable"],
                        "recyclebin": desired["recycleBin"],
                    }
                )
            else:
                desired_share = self._new_smb_share(plan)
            desired_share = _validated_smb_share(desired_share)

            mutation_started = False
            created_share_uuid: str | None = None
            try:
                set_result = self._runner("SMB", "setShare", desired_share)
                mutation_started = True
                if original is None:
                    created_share = _validated_smb_share(set_result)
                    self._assert_simple_private_share(created_share)
                    created_share_uuid = created_share["uuid"]
                    if created_share_uuid == OMV_CONFIGOBJECT_NEW_UUID:
                        raise OmvBridgeError("OMV did not allocate an SMB share UUID")
                self._apply_smb_config()
                observed_share_uuid = created_share_uuid or plan["shareUuid"]
                observed = _validated_smb_share(
                    self._runner("SMB", "getShare", {"uuid": observed_share_uuid})
                )
                if (
                    observed["sharedfolderref"] != desired["sharedFolderRef"]
                    or self._controlled_values(observed) != self._desired_values(desired)
                    or observed["guest"] != "no"
                ):
                    raise OmvBridgeError("OMV did not persist the requested SMB state")
            except Exception as exc:
                if mutation_started:
                    try:
                        if original is None:
                            rollback_uuid = created_share_uuid
                            if rollback_uuid is None:
                                matches = [
                                    item["uuid"]
                                    for item in self._smb_share_list()
                                    if item["sharedFolderRef"] == desired["sharedFolderRef"]
                                ]
                                if len(matches) != 1:
                                    raise OmvBridgeError(
                                        "the newly created SMB share could not be identified"
                                    )
                                rollback_uuid = matches[0]
                            self._runner("SMB", "deleteShare", {"uuid": rollback_uuid})
                        else:
                            self._runner("SMB", "setShare", original)
                        self._apply_smb_config()
                    except Exception as rollback_exc:
                        raise OmvBridgeError(
                            "OMV SMB apply failed and rollback also failed; inspect OMV immediately"
                        ) from rollback_exc
                if isinstance(exc, OmvBridgeError):
                    raise
                raise OmvBridgeError("OMV SMB apply failed") from exc
            return {
                **plan,
                "shareUuid": observed["uuid"],
                "applied": True,
                "verified": True,
            }
