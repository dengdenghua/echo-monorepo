# AGENTS.md (`echo-monorepo`)

**`E:\AGENT\echo-monorepo` is the Single Source of Truth (SSOT)** for both **Echo AI** and **Echo OS**.

- Develop all runtime, appliance, shared UI, Echo Shell / desktop host, and app features here — never in the frozen standalone sibling repos `E:\AGENT\echo-ai` or `E:\AGENT\echo-os`.
- Standalone sibling repos (`../echo-ai`, `../echo-os`) are one-way export mirrors updated only via `scripts/sync_standalone_repos.py` (with `ECHO_ALLOW_STANDALONE_SYNC=1` on standalone commits).

## Workspace Layout

- `packages/echo-runtime/` — Shared FastAPI/Python multi-agent runtime (`runtime/`, `agents/`, `tests/`)
- `packages/echo-appliance/` — Echo OS appliance layer (`appliance/`, `tests/appliance/`)
- `packages/web-shared/` — Shared React UI components & core client modules
- `packages/electron-shared/` — Shared desktop host & companion modules (historical package name; active desktop runtime is zero-Electron Echo Shell in `echo-shell-host.mjs`, plus native helpers like `native-overlay.cjs`)
- `apps/echo-ai-web/` — Echo AI web/desktop application (`dev:ai:full`, `@echo/ai-web`)
- `apps/echo-os-desktop/` — Echo OS desktop/TV application (`dev:os:full`, `@echo/os-desktop`)
- `scripts/sync_standalone_repos.py` — One-way SSOT sync & parity checker

## Desktop Runtime (Zero-Electron Echo Shell)

- Active desktop entrypoint for both `apps/echo-ai-web` and `apps/echo-os-desktop` is `scripts/echo-shell-main.mjs` -> `packages/electron-shared/echo-shell-host.mjs` (zero Electron).
- `apps/*/electron/main.cjs` and `packages/electron-shared/automation-feedback.cjs` are legacy Electron-only files; never assume Electron `BrowserWindow` is active and never wire new desktop capabilities exclusively into `apps/*/electron/main.cjs`.
- For Windows click-through desktop overlays, use `packages/electron-shared/native-overlay.cjs` + `packages/echo-runtime/runtime/execution/suckers/computer_native_overlay.py`.

## Windows Toolchain & Verified Commands

- Python: use `.venv\Scripts\python.exe` or `uv run ...` (system `python` on PATH is a Windows Store stub).
- Package manager: `pnpm.cmd` (or `corepack pnpm ...`).
- Dev preview (Echo AI, ports 13310 / 18310): `pnpm.cmd dev:ai:full`
- Dev preview (Echo OS, ports 13000 / 18000): `pnpm.cmd dev:os:full`
- Typecheck: `pnpm.cmd typecheck:ai`, `pnpm.cmd typecheck:os`
- Frontend tests: `pnpm.cmd test:ai`, `pnpm.cmd test:os`
- Backend tests (from `packages\echo-runtime`): `..\..\.venv\Scripts\python.exe -m pytest <tests> -q`
- Python wheels & sdists: `pnpm.cmd package:wheels` (builds `echo-ai-runtime` and `echo-os` into `dist\wheels`)
- Desktop installers: `pnpm.cmd package:ai:win|mac|linux`, `pnpm.cmd package:os:win|mac|linux`
- Packaging verification: `pnpm.cmd verify:packaging`
- Release tags: `ai-vX.Y.Z` (Echo AI `0.2.0`), `os-vX.Y.Z` (Echo OS `0.3.0`), `vX.Y.Z` (combined release; `-preview.N` marks prerelease)
- Standalone parity check: `uv run python scripts/sync_standalone_repos.py --check`
