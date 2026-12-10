# Echo Runtime (`packages/echo-runtime`)

> Echo AI 与 Echo OS 的共享 Python 多智能体运行时包（`python -m runtime`）。

本包隶属 [`echo-monorepo`](../../README.md) 单一事实来源（SSOT）。前端、桌面壳与设备层分别位于仓库内的其他 workspace 包，请参阅：

- 仓库总览与命令说明：[根目录 README](../../README.md)
- 协作规范与构建规则：[AGENTS.md](../../AGENTS.md)
- Echo AI Web/桌面前端：[apps/echo-ai-web README](../../apps/echo-ai-web/README.md)
- Echo OS 桌面/TV 前端：[apps/echo-os-desktop README](../../apps/echo-os-desktop/README.md)

---

## 快速开始（在仓库根目录执行）

依赖由 `uv` 按根目录 `uv.lock` 锁定安装（Python 3.11–3.14）：

```powershell
# 安装全量运行与开发依赖
uv sync --locked --all-packages --extra serve --extra dev

# 在 E:\AGENT\... 下启动 Echo AI 全栈（前端 13310 / 后端 18310）
pnpm.cmd dev:ai:full

# 在 E:\AGENT\... 下启动 Echo OS 全栈（前端 13000 / 后端 18000）
pnpm.cmd dev:os:full
```

仅单独运行本包 CLI / 测试（需使用仓库 `.venv\Scripts\python.exe` 或 `uv run`）：

```powershell
Set-Location packages/echo-runtime
uv run python -m runtime quickstart --non-interactive
uv run ruff check runtime tests tools
uv run python -m tools.lint.run_ci_gates
```

Windows 全量单测请按文件隔离执行（避免单进程 Event Loop 耗尽）：

```bash
cd packages/echo-runtime
bash tools/run_tests_isolated.sh C:/echo-iso/perfile.log C:/echo-iso/perfile_errors.log
```

---

## 目录结构

| 路径 | 作用 |
|---|---|
| `runtime/` | 核心运行时：`core/`、`execution/`、`sensing/`、`platform/`、`safety/`、`memory/`、`workspace/`、`tentacle/`、`adapters/`、`projectos/`、`evals/` |
| `agents/` | 内置角色定义、人设与视觉资源 |
| `skills/` | 内置/公共技能包及元数据 |
| `protocols/` | 协议规范资产（含 `implementation_status` 校验） |
| `tests/` | 单元、集成、契约与安全回归测试 |
| `tools/` | `tools/lint/` 门禁脚本与评估工具 |

---

## License

Apache-2.0，见 [`LICENSE`](LICENSE)。
