# Echo OS 前端 (`apps/echo-os-desktop`)

Vite + React 19 + TypeScript 的 Echo OS 用户界面，同时支持浏览器、Electron 和原生整机镜像。桌面、系统设置、文件/照片、Hub 以及内建 Agent 工作台共用统一路由树，并复用 `../../packages/web-shared/` 与 `../../packages/electron-shared/`。

完整仓库环境与安装说明见 [根目录 README](../../README.md) 与 [AGENTS.md](../../AGENTS.md)。

## 开发

本仓锁定 `pnpm@10.26.2`。构建脚本许可统一放在根目录 [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml)；Windows 发布使用 NSIS。

在仓库根目录执行（位于 `E:\AGENT\...` 下时，默认前端 `http://127.0.0.1:13000/#/desktop`，后端 `18000`；其余路径为 `3000 / 8000`）：

```powershell
pnpm.cmd dev:os:full
```

或在 `apps/echo-os-desktop/` 下运行工作台预检查与启动器：

```powershell
node scripts/dev-appliance-backend.mjs --check
pnpm dev:with-agent
```

工作台是 OS 内建 React 内容，没有第二个 Agent UI 服务。开发时 `/api/*` 与 `/v1/*` 由 Vite 代理到后端。在启动终端输入 `rs` 可重启本次前后台，输入 `quit` 或按 `Ctrl+C` 停止整棵进程树；端口冲突会明确报错而不会静默换端口。

## 质量门（在仓库根目录执行）

```powershell
pnpm.cmd typecheck:os
pnpm.cmd test:os:ci
pnpm.cmd test:os:electron
pnpm.cmd build:os          # 产出 apps/echo-os-desktop/dist/
```

## 主要产品面

- `/desktop`：桌面、Dock、窗口和系统入口；
- `/workspace/realtime/:threadId`：内建 Agent 对话与任务执行；
- `/workspace/tasks`：任务投影与中断恢复；
- `/workspace/capabilities`：Agent 能力目录和状态；
- `/workspace/observability`：运行日志与可观测信息；
- `/workspace/storage`：文件智能入口。

OS 业务页不直接依赖 Agent 私有前端实现；共享边界由 `scripts/convergence_audit.py --verify-monorepo` 持续校验。
