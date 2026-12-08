"""NFS share controls for the host OMV bridge."""

from __future__ import annotations

from typing import Any

from appliance.omv_bridge_contract import (
    _NFS_MANAGED_EXTRA_OPTIONS,
    _OMV_UUID_PATTERN,
    _PLAN_ID_PATTERN,
    _SHARE_LIST_PARAMS,
    NFS_PLAN_SCHEMA,
    OMV_CONFIGOBJECT_NEW_UUID,
    _boolean,
    _canonical_hash,
    _uuid_from_plan,
    _validated_nfs_desired,
    _validated_nfs_share,
)
from appliance.omv_bridge_errors import (
    OmvBridgeConflict,
    OmvBridgeError,
    OmvBridgeValidationError,
)


class _OmvSharingNfsMixin:
    """NFS share controls composed into the bridge service facade."""

    def _nfs_share_list(self) -> list[dict[str, str]]:
        payload = self._runner("NFS", "getShareList", dict(_SHARE_LIST_PARAMS))
        result: list[dict[str, str]] = []
        for item in self._share_list_data(payload, "NFS share list"):
            if not isinstance(item, dict):
                continue
            share_uuid = item.get("uuid")
            folder_ref = item.get("sharedfolderref")
            client = item.get("client")
            if (
                isinstance(share_uuid, str)
                and _OMV_UUID_PATTERN.fullmatch(share_uuid)
                and isinstance(folder_ref, str)
                and _OMV_UUID_PATTERN.fullmatch(folder_ref)
                and isinstance(client, str)
                and len(client) <= 512
            ):
                result.append(
                    {
                        "uuid": share_uuid.lower(),
                        "sharedFolderRef": folder_ref.lower(),
                        "client": client,
                    }
                )
        return result

    def _assert_nfs_clean(self) -> None:
        dirty = self._runner("Config", "isDirty", {"modules": ["nfs"]})
        if not isinstance(dirty, bool):
            raise OmvBridgeError("OMV NFS dirty-state response must be boolean")
        if dirty:
            raise OmvBridgeConflict(
                "OMV has unapplied NFS changes; apply or revert them in OMV first"
            )

    @staticmethod
    def _assert_managed_nfs_share(share: dict[str, Any], desired: dict[str, Any]) -> None:
        if (
            share["client"] != desired["clientCidr"]
            or share["options"] not in {"ro", "rw"}
            or share["extraoptions"] != _NFS_MANAGED_EXTRA_OPTIONS
        ):
            raise OmvBridgeConflict(
                "existing NFS share uses a different client or advanced options; manage it in OMV"
            )

    def _nfs_context(
        self,
        desired: dict[str, Any],
    ) -> tuple[dict[str, Any], dict[str, Any] | None]:
        settings = self._runner("NFS", "getSettings", {})
        if not isinstance(settings, dict) or not _boolean(settings.get("enable")):
            raise OmvBridgeConflict("the OMV NFS service must be enabled first")
        folder = next(
            (
                item
                for item in self.shared_folders()
                if item["uuid"].lower() == desired["sharedFolderRef"]
            ),
            None,
        )
        if folder is None:
            raise OmvBridgeValidationError("shared folder is not enumerated by OMV")
        if folder["status"].casefold() not in {"ok", "online"}:
            raise OmvBridgeConflict("shared folder is not online")
        if " " in folder["relativePath"]:
            raise OmvBridgeConflict("NFS cannot publish a shared-folder path containing spaces")

        matching = [
            item
            for item in self._nfs_share_list()
            if item["sharedFolderRef"] == desired["sharedFolderRef"]
            and item["client"] == desired["clientCidr"]
        ]
        if len(matching) > 1:
            raise OmvBridgeConflict("OMV returned duplicate NFS shares for one client network")
        existing = None
        if matching:
            existing = _validated_nfs_share(
                self._runner("NFS", "getShare", {"uuid": matching[0]["uuid"]})
            )
            if existing["sharedfolderref"] != desired["sharedFolderRef"]:
                raise OmvBridgeConflict("OMV NFS share changed during planning")
            self._assert_managed_nfs_share(existing, desired)
        return folder, existing

    @staticmethod
    def _nfs_controlled_values(share: dict[str, Any] | None) -> dict[str, Any] | None:
        if share is None:
            return None
        return {
            "readOnly": share["options"] == "ro",
            "comment": share["comment"],
        }

    def plan_nfs_share(self, desired_state: Any) -> dict[str, Any]:
        desired = _validated_nfs_desired(desired_state)
        with self._control_lock:
            self._assert_nfs_clean()
            folder, existing = self._nfs_context(desired)
            current = self._nfs_controlled_values(existing)
            wanted = {"readOnly": desired["readOnly"], "comment": desired["comment"]}
            base_revision = _canonical_hash(
                {
                    "folder": {
                        "uuid": folder["uuid"].lower(),
                        "name": folder["name"],
                        "relativePath": folder["relativePath"],
                        "status": folder["status"],
                    },
                    "share": existing,
                }
            )
            plan_id = _canonical_hash(
                {
                    "schema": NFS_PLAN_SCHEMA,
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
                "schema": NFS_PLAN_SCHEMA,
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
                    "clientScope": "privateCidrOnly",
                    "rootSquash": "required",
                    "syncWrites": "required",
                    "advancedOptions": "notManaged",
                    "delete": "notManaged",
                },
            }

    @staticmethod
    def _new_nfs_share(plan: dict[str, Any]) -> dict[str, Any]:
        desired = plan["desired"]
        return {
            "uuid": OMV_CONFIGOBJECT_NEW_UUID,
            "sharedfolderref": desired["sharedFolderRef"],
            "mntentref": OMV_CONFIGOBJECT_NEW_UUID,
            "client": desired["clientCidr"],
            "options": "ro" if desired["readOnly"] else "rw",
            "extraoptions": _NFS_MANAGED_EXTRA_OPTIONS,
            "comment": desired["comment"],
        }

    def _apply_nfs_config(self) -> None:
        result = self._runner(
            "Config",
            "applyChanges",
            {"modules": ["nfs"], "force": False},
        )
        if (
            not isinstance(result, list)
            or any(not isinstance(item, str) for item in result)
            or "nfs" not in result
        ):
            raise OmvBridgeError("OMV did not deploy the NFS configuration")

    def apply_nfs_share(self, desired_state: Any, plan_id: Any) -> dict[str, Any]:
        desired = _validated_nfs_desired(desired_state)
        if not isinstance(plan_id, str) or _PLAN_ID_PATTERN.fullmatch(plan_id) is None:
            raise OmvBridgeValidationError("NFS plan ID is invalid")
        with self._control_lock:
            plan = self.plan_nfs_share(desired)
            if plan["planId"] != plan_id:
                raise OmvBridgeConflict("NFS plan is stale; preview the change again")
            if plan["operation"] == "none":
                return {**plan, "applied": False, "verified": True}

            original = None
            if plan["operation"] == "update":
                original = _validated_nfs_share(
                    self._runner("NFS", "getShare", {"uuid": plan["shareUuid"]})
                )
                self._assert_managed_nfs_share(original, desired)
                desired_share = dict(original)
                desired_share.update(
                    {
                        "options": "ro" if desired["readOnly"] else "rw",
                        "comment": desired["comment"],
                    }
                )
            else:
                desired_share = self._new_nfs_share(plan)
            desired_share = _validated_nfs_share(desired_share)

            mutation_started = False
            created_share_uuid: str | None = None
            try:
                set_result = self._runner("NFS", "setShare", desired_share)
                mutation_started = True
                if original is None:
                    created_share = _validated_nfs_share(set_result)
                    self._assert_managed_nfs_share(created_share, desired)
                    created_share_uuid = created_share["uuid"]
                    if created_share_uuid == OMV_CONFIGOBJECT_NEW_UUID:
                        raise OmvBridgeError("OMV did not allocate an NFS share UUID")
                self._apply_nfs_config()
                observed_uuid = created_share_uuid or plan["shareUuid"]
                observed = _validated_nfs_share(
                    self._runner("NFS", "getShare", {"uuid": observed_uuid})
                )
                self._assert_managed_nfs_share(observed, desired)
                if observed["sharedfolderref"] != desired[
                    "sharedFolderRef"
                ] or self._nfs_controlled_values(observed) != {
                    "readOnly": desired["readOnly"],
                    "comment": desired["comment"],
                }:
                    raise OmvBridgeError("OMV did not persist the requested NFS state")
            except Exception as exc:
                if mutation_started:
                    try:
                        if original is None:
                            rollback_uuid = created_share_uuid
                            if rollback_uuid is None:
                                matches = [
                                    item["uuid"]
                                    for item in self._nfs_share_list()
                                    if item["sharedFolderRef"] == desired["sharedFolderRef"]
                                    and item["client"] == desired["clientCidr"]
                                ]
                                if len(matches) != 1:
                                    raise OmvBridgeError(
                                        "the newly created NFS share could not be identified"
                                    )
                                rollback_uuid = matches[0]
                            self._runner("NFS", "deleteShare", {"uuid": rollback_uuid})
                        else:
                            self._runner("NFS", "setShare", original)
                        self._apply_nfs_config()
                    except Exception as rollback_exc:
                        raise OmvBridgeError(
                            "OMV NFS apply failed and rollback also failed; inspect OMV immediately"
                        ) from rollback_exc
                if isinstance(exc, OmvBridgeError):
                    raise
                raise OmvBridgeError("OMV NFS apply failed") from exc
            return {
                **plan,
                "shareUuid": observed["uuid"],
                "applied": True,
                "verified": True,
            }
