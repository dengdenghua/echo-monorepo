# Echo AI · Web & Desktop UI (`apps/echo-ai-web`)

Vite + React 19 + TypeScript + Tailwind 的 Echo AI 前端与 Electron 桌面应用，核心共享 UI 与客户端状态位于 `../../packages/web-shared/` 与 `../../packages/electron-shared/`，生产构建产物默认输出至 `apps/echo-ai-web/dist/` 并由 FastAPI 运行时挂载到 `/ui/`（或通过 `ECHO_WEBUI_DIST` 指定）。

完整仓库说明见 [根目录 README](../../README.md) 与 [AGENTS.md](../../AGENTS.md)。

## 开发（在仓库根目录执行）

```powershell
corepack pnpm install --frozen-lockfile

# 全栈开发（E:\AGENT\ 路径下默认前端 http://127.0.0.1:13310，后端 18310；其余路径为 3310 / 8310）
pnpm.cmd dev:ai:full
```

仅运行前端开发 / Electron（确保后端已另行启动）：

```powershell
pnpm.cmd dev:ai
pnpm.cmd --filter @echo/ai-web run electron:dev
```

## 类型检查、测试与构建

```powershell
pnpm.cmd typecheck:ai
pnpm.cmd test:ai:ci
pnpm.cmd test:ai:electron
pnpm.cmd build:ai          # 产出 apps/echo-ai-web/dist/
```

## 路由

主要业务页面在 `/workspace` layout 下，由 `apps/echo-ai-web/src/router.tsx` 与共享 `packages/web-shared/src/router.tsx` 共同注册：

- `/workspace` 默认进入 `/workspace/realtime/new`（WebSocket `/api/realtime` JSON-RPC 协议）。
- `/workspace/chats/:threadId`、`/workspace/code*` 保留为兼容入口并收敛至 realtime 主面板。
- `/workspace/agents`、`/workspace/skills`、`/workspace/organizations`、`/workspace/assistant` 等分别挂载智能体、技能、组织与个人助理控制面。

## 设计与契约

- **Tailwind + Radix 原语**：轻量无头组件 + 自定义深浅色主题样式。
- **TypeScript 严格检查**：`tsc --noEmit`（`pnpm.cmd typecheck:ai`）。
- **OpenAPI 类型**：[`packages/web-shared/src/core/api/openapi-types.ts`](../../packages/web-shared/src/core/api/openapi-types.ts) 由 [`docs/openapi-snapshot.json`](../../docs/openapi-snapshot.json) 自动生成；修改后端路由后请先同步 snapshot，再运行对应生成脚本。
