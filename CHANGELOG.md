# Changelog

All notable changes in `echo-monorepo` are documented in this file.

## [Unreleased]

- Consolidated Python wheel/sdist builds, Electron desktop packaging (`build-ai.yml` / `build-os.yml`), and GitHub Release publishing into `echo-monorepo`.
- Synchronized recent Echo AI runtime and frontend improvements (including subagent delegation UX, Codex event normalization, and inline session follow-up) into the shared monorepo packages.

## [0.3.0] - 2026-11-25

- Unified `echo-ai` (`packages/echo-runtime`, `packages/web-shared`, `apps/echo-ai-web`) and `echo-os` (`packages/echo-appliance`, `apps/echo-os-desktop`, `packages/electron-shared`) into the `echo-monorepo` workspace.
- Added TV OS X-Ray vision, LAN remote control, native mpv IPC integration, and multimodal task runs.

## [0.2.0] - 2026-11-22

- Initial `echo-ai-runtime` (`0.2.0`) and `@echo/ai-web` (`0.2.0`) monorepo package baseline.
