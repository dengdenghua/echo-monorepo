"""Shared-folder, privilege, SMB, and NFS controls for the host OMV bridge."""

from __future__ import annotations

from appliance._omv_sharing_folders import _OmvSharingFoldersMixin
from appliance._omv_sharing_nfs import _OmvSharingNfsMixin
from appliance._omv_sharing_smb import _OmvSharingSmbMixin


class OmvSharingControlMixin(
    _OmvSharingFoldersMixin,
    _OmvSharingSmbMixin,
    _OmvSharingNfsMixin,
):
    """Sharing control methods composed into the bridge service facade."""


__all__ = ["OmvSharingControlMixin"]
