"""Run the synthetic, local AI and TV comparison exercise using Echo's Python environment."""

import argparse
import hashlib
import json
import os
import secrets
import sys
import tempfile
from contextlib import chdir, closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIB = HERE / "packages"
WEB = HERE / "web"
TV = HERE / "receiver"
HOST = "127.0.0.1"


def check():
    manifest = json.loads((HERE / "manifest.json").read_text(encoding="utf-8"))
    if manifest["synthetic"] is not True:
        raise ValueError("A synthetic trial package is required")
    for name, expected in manifest["sha256"].items():
        file = (HERE / name).resolve()
        if (
            not file.is_relative_to(HERE)
            or hashlib.sha256(file.read_bytes()).hexdigest() != expected
        ):
            raise ValueError(f"Trial file changed: {name}")
    print("OK: package checksums and synthetic samples")


def isolate(root: Path, url: str, port: int):
    home = root / "home"
    data = home / "data"
    data.mkdir(parents=True, exist_ok=True)
    system = {
        key: os.environ[key]
        for key in ("SystemRoot", "WINDIR", "LANG", "COMSPEC")
        if key in os.environ
    }
    os.environ.clear()
    os.environ.update(system)
    os.environ.update(
        PATH=str(Path(system["SystemRoot"]) / "System32") if os.name == "nt" else "/bin:/usr/bin",
        TEMP=str(root),
        TMP=str(root),
        TMPDIR=str(root),
        HOME=str(home),
        USERPROFILE=str(home),
        APPDATA=str(home / "AppData/Roaming"),
        LOCALAPPDATA=str(home / "AppData/Local"),
        ECHO_ENV="development",
        ECHO_DEPLOYMENT_MODE="local",
        ECHO_HOME=str(home),
        ECHO_DATA_DIR=str(data),
        ECHO_CODEX_STATE_DIR=str(home / "codex"),
        CODEX_HOME=str(home / ".codex"),
        ECHO_CHANNEL_STATE=str(data / "channel_state.json"),
        ECHO_WEBUI_DIST=str(WEB),
        ECHO_INTERNAL_GATEWAY_BASE_URL=url,
        GATEWAY_PORT=str(port),
        ECHO_FF_REGENERATION_ENABLED="0",
        ECHO_FF_CAMOUFLAGE_ENABLED="0",
        ECHO_FF_UI_AMBIENT_SUGGESTIONS="0",
        DO_NOT_TRACK="1",
        HF_HUB_OFFLINE="1",
        PYTHON_DOTENV_DISABLED="1",
        PYTHONNOUSERSITE="1",
        PYTHONUTF8="1",
        ECHO_EMBED_URL="http://127.0.0.1:1/v1",
        HTTP_PROXY="http://127.0.0.1:1",
        HTTPS_PROXY="http://127.0.0.1:1",
        NO_PROXY="127.0.0.1,localhost,::1",
    )
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(LIB))
    tempfile.tempdir = str(root)
    os.chdir(root)


def trial_config(root: Path):
    from runtime.platform.config import load_from_dict

    key = root / "signing-key"
    if not key.exists():
        with open(os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
            file.write(secrets.token_urlsafe(32) + "Q8v!")
    return load_from_dict(
        {
            "planner": {"type": "static"},
            "oct": {"enabled": False},
            "execution": {"member_engine": "echo", "background_model_calls": False},
            "journal_file": "auto",
            "tentacle": {"enabled": False},
            "local_auth": {
                "enabled": True,
                "allow_any_username": False,
                "allowed_usernames": ["owner", "visitor"],
                "admin_usernames": ["owner"],
                "default_tenant_id": "probe",
                "jwt_secret": key.read_text(encoding="ascii"),
            },
        }
    )


def run(root: Path, port: int, *, check_only: bool = False):
    url = f"http://{HOST}:{port}"
    if check_only:
        check()
    if not all((path / "index.html").is_file() for path in (WEB, TV)):
        raise ValueError("Extract both web applications before running the trial")
    if not (LIB / "runtime/__init__.py").is_file():
        raise ValueError("Extract the packaged runtime before running the trial")
    isolate(root, url, port)

    import runtime
    from fastapi.staticfiles import StaticFiles
    from runtime.kernel import AgentKernel
    from runtime.platform.ui import create_app
    from runtime.platform.ui.server_options import run_uvicorn
    from runtime.sensing.gateway._comparison_handoffs import register_handoffs
    from starlette.middleware.trustedhost import TrustedHostMiddleware

    if Path(runtime.__file__).resolve().parents[1] != LIB or not callable(register_handoffs):
        raise RuntimeError("Another runtime shadows the trial")
    if check_only:
        print("OK: local runtime, web entries and handoff routes present")
        return

    cfg = trial_config(root)
    with closing(AgentKernel.from_config(cfg)) as kernel:
        app = create_app(
            kernel=kernel,
            local_auth_config=cfg.local_auth,
            cocoloop_require_auth=True,
            allow_local_workspace_access=False,
            tentacle_enabled=False,
            default_arm=cfg.default_arm_id,
            server_host=HOST,
            server_port=port,
        )
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=[HOST, "localhost"])
        app.mount("/receiver", StaticFiles(directory=TV, html=True))
        # The Vite module imports are relative. Home tiles and shared icons
        # still refer to these public paths from the root of the origin.
        for name in ("tv", "echo", "brands", "images", "companion-assets"):
            folder = (TV if name in {"tv", "echo"} else WEB) / name
            app.mount("/" + name, StaticFiles(directory=folder))
        print("Synthetic files only. Sign in as owner in two separate browser profiles.")
        print(url + "/ui/#/workspace/realtime/new")
        print(url + "/receiver/#/tv", flush=True)
        run_uvicorn(app, host=HOST, port=port, proxy_headers=False, access_log=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--port", type=int, default=15743)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("Choose a port from 1024 to 65535.")
    if args.check:
        with tempfile.TemporaryDirectory(prefix="echo-check-") as tmp, chdir(tmp):
            run(Path(tmp), args.port, check_only=True)
    else:
        run(HERE / "trial-data", args.port)
