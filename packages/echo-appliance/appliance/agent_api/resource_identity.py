"""Resource and photo identity compatibility surface consumed by Echo OS."""

from runtime.platform.resource_identity import (
    PhotoAssetReference,
    appliance_file_resource_id,
    parse_appliance_file_resource_id,
    photo_asset_reference,
    photo_library_id,
    photo_source,
    workspace_file_resource_id,
)

__all__ = [
    "PhotoAssetReference",
    "appliance_file_resource_id",
    "parse_appliance_file_resource_id",
    "photo_asset_reference",
    "photo_library_id",
    "photo_source",
    "workspace_file_resource_id",
]
