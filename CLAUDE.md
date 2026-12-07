# CLAUDE.md (`echo-monorepo`)

**`E:\AGENT\echo-monorepo` is the unified Single Source of Truth (SSOT)** for Echo AI and Echo OS (`uv` + `pnpm` workspace).
Do all feature development, bugfixes, and local preview launches here. The sibling standalone directories `E:\AGENT\echo-ai` and `E:\AGENT\echo-os` are frozen one-way export targets.

## Directory Map

| Package / App | Role |
|---|---|
| `packages/echo-runtime` | Shared Python agent runtime (`runtime/`, `agents/`, `tests/`) |
| `packages/echo-appliance` | Echo OS appliance service layer (`appliance/`, `tests/appliance/`) |
| `packages/web-shared` | Shared React UI & client state (`src/`) |
| `packages/electron-shared` | Shared Electron helpers |
| `apps/echo-ai-web` | Echo AI app (`@echo/ai-web`, Vite + backend launcher) |
| `apps/echo-os-desktop` | Echo OS desktop & TV app (`@echo/os-desktop`, Vite + Electron + backend launcher) |
| `scripts/sync_standalone_repos.py` | One-way SSOT sync into `echo-os` / `echo-ai` |

## Windows Toolchain Facts

- Always use `E:\AGENT\echo-monorepo\.venv\Scripts\python.exe` (or `uv run ...`); `python` on PATH is a Windows Store stub.
- Use `pnpm.cmd` (or `corepack pnpm`) in PowerShell.
- Local secrets (`config.local.yaml`, `.env`, `.env.local`) are gitignored in `.gitignore`.

## Common Commands (from `E:\AGENT\echo-monorepo`)

```powershell
pnpm.cmd dev:ai:full
pnpm.cmd dev:os:full
pnpm.cmd typecheck:ai
pnpm.cmd typecheck:os
pnpm.cmd test:ai
pnpm.cmd test:os
pnpm.cmd test:electron-shared
pnpm.cmd package:wheels
pnpm.cmd package:ai:win
pnpm.cmd package:os:win
pnpm.cmd verify:packaging
pnpm.cmd audit:convergence
uv run python scripts/sync_standalone_repos.py --check
```

Release tags (`.github/workflows/release.yml`): `ai-v*` (`apps/echo-ai-web` / `echo-ai-runtime`), `os-v*` (`apps/echo-os-desktop` / `echo-os`), `v*` (combined), `-preview.*` (GitHub prerelease).

Backend pytest (from `E:\AGENT\echo-monorepo\packages\echo-runtime`):

```powershell
E:\AGENT\echo-monorepo\.venv\Scripts\python.exe -m pytest tests/... -q
```
