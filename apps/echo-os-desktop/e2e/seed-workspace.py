"""Add one non-owner account to a newly prepared, isolated appliance."""

import os
from pathlib import Path

from appliance.agent_api.auth import hash_password
from appliance.auth import (
    ACCOUNTS_KEY,
    auth_store_path,
    load_or_bootstrap_auth,
    read_auth_store,
    write_auth_store,
)


def main() -> None:
    root = Path(__file__).resolve().parents[3] / "test-results"
    home = Path(os.environ["ECHO_HOME"]).resolve()
    if home == root or not home.is_relative_to(root):
        raise RuntimeError("Workspace fixtures require a disposable test-results subdirectory")
    path = auth_store_path()
    if path.resolve() != home / "data" / "appliance-auth.json" or path.exists():
        raise RuntimeError("Refusing to seed an existing or external appliance account store")
    if not os.environ.get("ECHO_ADMIN_PASSWORD") or not os.environ.get("ECHO_E2E_MEMBER_PASSWORD"):
        raise RuntimeError("Missing isolated workspace passwords")

    # The extension provisions the owner identity during normal startup.
    load_or_bootstrap_auth()
    payload = read_auth_store()
    payload[ACCOUNTS_KEY]["bob"] = {
        "display_name": "Bob",
        "role": "member",
        "password_hash": hash_password(os.environ["ECHO_E2E_MEMBER_PASSWORD"]),
        "omv_username": "bob",
        "active": True,
    }
    write_auth_store(payload)


if __name__ == "__main__":
    main()
