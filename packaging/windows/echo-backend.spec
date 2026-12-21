# -*- mode: python ; coding: utf-8 -*-

from importlib.util import find_spec
from pathlib import Path
import ssl
import sys

from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules


repo_root = Path(SPECPATH).parents[1]
_pkg_roots = [
    p
    for p in (
        repo_root / "packages" / "echo-runtime",
        repo_root / "packages" / "echo-appliance",
        repo_root,
    )
    if p.is_dir()
]
for _p in reversed(_pkg_roots):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))
entry = repo_root / "packaging" / "windows" / "echo_backend_entry.py"

# Optional imports are normally only warnings to PyInstaller. On Windows the
# installed backend has no package installer, so validate these at build time.
automation_modules = [
    "playwright.sync_api",
    "pythoncom",
    "pywintypes",
    "win32com.client.dynamic",
    "win32api",
    "win32event",
    "win32gui",
    "win32job",
    "win32process",
    "win32service",
    "win32timezone",
    "uiautomation",
]
missing = [name for name in automation_modules if find_spec(name.partition(".")[0]) is None]
if missing:
    raise RuntimeError(
        f"Missing Windows automation modules {missing}. Sync with --extra browser --extra desktop."
    )

hiddenimports = collect_submodules("runtime") + automation_modules + [
    "runtime.execution.misc.document_extraction",
    "runtime.execution.misc.document_worker",
    "runtime.execution.misc.document_process_limits",
    "runtime.execution.misc.document_text_extractor",
    "runtime.execution.misc.notebook_extractor",
    "pypdf",
    "defusedxml",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "multipart",
    "python_multipart",
    # Electron starts the packaged backend with
    # ECHO_APP_EXTENSIONS=appliance.native_extension and requires it
    # (frontend/electron/backend-runtime.cjs). It is imported by name at
    # runtime, so PyInstaller cannot discover it from the entry script.
    "appliance.native_extension",
    "appliance.agent_api.contract",
    "appliance.agent_api.storage",
    "appliance.agent_ui",
    "appliance.files",
    "appliance.security",
    "appliance.task_projection",
]

hiddenimports += collect_submodules("aiortc") + collect_submodules("av") + collect_submodules("mss")
hiddenimports += collect_submodules("pyaudiowpatch")
hiddenimports += ["pylibsrtp", "_cffi_backend", "pyautogui._pyautogui_win"]

datas = collect_data_files("runtime", include_py_files=False)
# Keep file-based skill helpers executable by path, just as on macOS and Linux.
datas += collect_data_files(
    "runtime",
    include_py_files=True,
    includes=["execution/all_skills/**/*.py", "sensing/gateway/agent_market_sources/**/*.py"],
)
# Some managed Python distributions load an additional CA policy file from
# beside ssl.py on every SSLContext construction. Preserve that policy in the
# frozen module directory; omitting it breaks even HTTP clients that eagerly
# create a TLS context. Never work around it by disabling certificate checks.
runtime_ca_policy = Path(ssl.__file__).with_name("codex-rejected-cas.pem")
if runtime_ca_policy.is_file():
    datas.append((str(runtime_ca_policy), "."))
reflex_rules = repo_root / "data" / "reflex_rules.yaml"
if reflex_rules.exists():
    datas.append((str(reflex_rules), "data"))

a = Analysis(
    [str(entry)],
    pathex=[str(p) for p in _pkg_roots],
    binaries=collect_dynamic_libs("pyaudiowpatch") + collect_dynamic_libs("av") + collect_dynamic_libs("pylibsrtp") + collect_dynamic_libs("uiautomation"),
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "pytest",
        "tests",
        "frontend",
        "torch",
        "torchvision",
        "torchaudio",
        "transformers",
        "diffusers",
        "accelerate",
        "scipy",
        "sklearn",
        "scikit-learn",
        "pandas",
        "onnxruntime",
        "onnx",
        "tensorboard",
        "tensorflow",
        "keras",
        "matplotlib",
        "seaborn",
        "statsmodels",
        "sympy",
        "nltk",
        "spacy",
        "gensim",
        "xgboost",
        "lightgbm",
        "catboost",
        "cv2",
        "opencv-python",
    ],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="echo-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
