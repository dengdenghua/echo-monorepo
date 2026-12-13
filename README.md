# echo-monorepo

> Echo AI 与 Echo OS 的**唯一事实来源（SSOT）**。`uv` + `pnpm` workspace。
> 所有运行时、设备层、共享 UI、Electron 与应用功能都在这里开发。

**不要**在冻结的独立兄弟仓库 `E:\AGENT\echo-ai` / `E:\AGENT\echo-os` 里开发。它们是单向导出镜像，只由 `scripts/sync_standalone_repos.py` 更新。

---

## 30 分钟上手

### 1. 装依赖

```bash
# 后端（Python 3.11–3.14，uv 版本锁定为 0.11.25）
uv sync --locked --all-packages --extra serve --extra dev

# 前端（Node 22+，pnpm 由 corepack 提供）
corepack pnpm install --frozen-lockfile
```

### 2. 跑起来

```bash
pnpm.cmd dev:ai:full    # Echo AI：前端 http://127.0.0.1:13310  后端 :18310
pnpm.cmd dev:os:full    # Echo OS：前端 http://127.0.0.1:13000  后端 :18000
```

两个入口都是"先起后端 → 探活 → 再起前端 → 验证代理 → 打印 `Ready`"，任一环节失败会停掉本次进程树并报错，不会静默换端口。

### 3. 改点东西并验证

```bash
pnpm.cmd typecheck:ai                       # tsc --noEmit
pnpm.cmd test:ai:ci                         # vitest
cd packages/echo-runtime && uv run ruff check runtime && uv run pytest tests -q -m "not slow"
```

### 工作区协作端到端测试

在仓库根目录运行。需要已安装的 Playwright Chromium，或设置 `ECHO_E2E_BROWSER_CHANNEL=msedge` 使用本机 Edge。S3 用例使用官方 boto3 SDK（`>=1.35,<2`）向本机测试服务发请求，无需 AWS 账号。依赖单独安装到测试目录，运行脚本不会自动安装。

```sh
uv pip install --target test-results/workspace-collab/deps -r scripts/requirements-workspace-e2e.txt
pnpm test:e2e:workspace --list          # 仅列出用例，无需启动服务或安装 boto3
pnpm test:e2e:workspace                 # 前台依次运行 Echo AI、Echo OS
pnpm test:e2e:workspace ai --headed     # 单跑 AI
pnpm test:e2e:workspace os --grep lease # 单跑 OS，透传 Playwright 筛选条件
```

Windows PowerShell 可将 `pnpm` 换为 `pnpm.cmd`。两端分别使用 13571、13572 前端端口，18571、18572 网关端口和 17571、17572 设备端口。每次执行会重置 `test-results/workspace-collab/{ai,os}/` 下各自的测试状态和输出。禁止复用现有服务器或覆盖配置和输出路径。

### 4. 提交前跑门禁

```bash
cd packages/echo-runtime
uv run python -m tools.lint.run_ci_gates    # 本地跑齐 CI 跑的全部 Python 门禁
```

---

## 目录地图

| 路径 | 角色 | 规模（tracked） |
|---|---|---|
| `packages/echo-runtime/` | 共享 Python 多智能体运行时（`runtime/`、`agents/`、`tests/`、`tools/lint/`） | 3,542 文件 / 104 万行 |
| `packages/web-shared/` | 共享 React UI 与客户端状态（`src/`），两个 app 真实依赖 | 2,473 文件 / 64 万行 |
| `packages/echo-appliance/` | Echo OS 设备服务层（`appliance/`、`deploy/`、`tests/appliance/`） | 566 文件 / 23 万行 |
| `apps/echo-os-desktop/` | Echo OS 桌面 / TV 应用（`@echo/os-desktop`，Vite + Electron） | 652 文件 / 19 万行 |
| `apps/echo-ai-web/` | Echo AI 应用（`@echo/ai-web`，Vite + 后端启动器） | 203 文件 / 2 万行 |
| `packages/electron-shared/` | 共享 Electron 工具与伴随模块 | 43 文件 / 1 万行 |
| `scripts/` | SSOT 同步、收敛审计 | 25 文件 |
| `tools/` | 仓库级工具（`tools/eval/` 等） | 17 文件 |

### echo-runtime 内部

`runtime/` 下按职责分域，但**目录名不等于分层**——八个主要子包的实际 import 图近乎全连通（见下方"已知债务"）：

| 子域 | py 文件数 | 说明 |
|---|---|---|
| `sensing/` | 443 | 感知与网关；其中 `sensing/gateway/` 单目录 376 个文件 |
| `execution/` | 414 | 执行引擎，6 个外部后端适配器（codex / codebuddy / acp / dsh / antigravity / opencode；legacy gemini 已下线） |
| `platform/` | 304 | FastAPI 组装根、进程路径、UI 挂载 |
| `safety/` | 217 | 沙箱、权限、审计 |
| `memory/` | 182 | 记忆与 cowork 协调 |
| `core/` | 131 | cerebrum、规划、反应循环 |
| `tentacle/` | 71 | 设备链路 |
| `adapters/` | 61 | 外部适配 |

---

## 常用命令

| 目的 | 命令（仓库根） |
|---|---|
| 开发预览（AI） | `pnpm.cmd dev:ai:full` |
| 开发预览（OS） | `pnpm.cmd dev:os:full` |
| 类型检查 | `pnpm.cmd typecheck:ai` / `pnpm.cmd typecheck:os` |
| 前端测试 | `pnpm.cmd test:ai:ci` / `pnpm.cmd test:os:ci` |
| Electron 测试 | `pnpm.cmd test:electron-shared` / `pnpm.cmd test:ai:electron` / `pnpm.cmd test:os:electron` |
| 后端测试 | `cd packages/echo-runtime && uv run pytest tests -q -m "not slow"` |
| 全部门禁 | `cd packages/echo-runtime && uv run python -m tools.lint.run_ci_gates` |
| 单个门禁 | `... run_ci_gates.py --only orphan_module_check,exception_audit` |
| 打包 wheel/sdist | `pnpm.cmd package:wheels` |
| 桌面安装包 | `pnpm.cmd package:ai:win\|mac\|linux`、`pnpm.cmd package:os:win\|mac\|linux` |
| 免安装目录 | `pnpm.cmd package:portable:win:ai`、`pnpm.cmd package:portable:win:os` |
| 打包校验 | `pnpm.cmd verify:packaging` |
| 收敛审计 | `pnpm.cmd audit:convergence` |
| 运行时依赖环 | `uv run python scripts/runtime_dependency_graph.py --check` |
| 独立仓库 parity | `uv run python scripts/sync_standalone_repos.py --check` |

完整桌面包使用 Echo Shell。Windows x64 输出 Inno Setup EXE，Linux 输出 AppImage，macOS 输出 DMG 和 ZIP。请在目标平台和架构上构建。外部运行时、签名配置、依赖版本、校验和隔离试装步骤见[发行说明](packaging/desktop/RUNTIME.md)。便携客户端需要外部后端。

**发布 tag** `ai-vX.Y.Z`（Echo AI）、`os-vX.Y.Z`（Echo OS）、`vX.Y.Z`（联合发布），`-preview.N` 标记预发布。

---

## 质量门禁

[持续集成](.github/workflows/monorepo-ci.yml)与本地使用同一份[检查清单](packages/echo-runtime/tools/lint/run_ci_gates.py)。在 `packages/echo-runtime` 运行以下命令。

```bash
uv run python -m tools.lint.run_ci_gates --list
uv run python -m tools.lint.run_ci_gates --json gate-results.json
```

其中，文件和函数长度检查防止超长实现回流。内联语言分支与裸请求检查都覆盖共享前端和两款应用。测试收集出现错误时，计数检查会失败。各项通过仅表示满足对应条件。依赖方向和类型检查的范围以各检查器为准。

CI 还会单独扫描运行时模块的显式依赖图，纳入函数内导入并排除纯类型依赖。使用 `scripts/runtime_dependency_graph.py --json` 查看最大的强连通分量和跨包循环依赖。模块在同一个强连通分量内，表示它们之间存在往返的依赖路径。各个包之间有直接引用，本身不足以证明模块之间存在循环。

### 两个可复验的交付流程

真实人员试用时，按[试用验收手册](docs/ECHO_PILOT.md)分别记录正确性、中断恢复、耗时、人工帮助、单位成本及再次使用情况。

在仓库根目录执行。第一个用例在临时目录创建两份合成发货记录，并行读取、等待审批、重启工作进程，确认旧审批失效，再由测试账号确认正确版本。第二个用例在两个浏览器上下文中验证离线补收、实时投送、回执及草稿隔离。

```bash
uv run python scripts/verify_project_delivery.py
pnpm --filter @echo/os-desktop exec playwright install chromium
pnpm --filter @echo/os-desktop exec playwright test e2e/tv-handoff --workers=1 --reporter=list --retries=0
```

默认读取器使用 JSON 解析。若本机已有兼容 OpenAI 的推理服务，可加 `--local-port <端口> --model <模型名> --trials 20 --output <新目录>`。此时只有两份数据中的发货量由模型提取。审批、报告排版、差额计算与校验仍由程序执行。成功率分母包含所有尝试，耗时分位数只覆盖成功尝试，服务成本未采集。请将结果与自由规划、完整客户端和真机测试分开报告。

冻结模型和提示词后可用 `--start 40 --trials 20` 单独验证编号 40 至 59 的样本。留存完整结果目录，包括合成输入、审批数据库和报告。运行 `uv run python scripts/audit_project_delivery.py <结果目录> --require-all-passed` 后，验收器将重新计算差额、摘要和审批指纹，并核对重启记录。去掉 `--require-all-passed` 可单独审查包含失败样本的证据。若有完整批次费用，可提供 `--total-cost <金额> --currency <币种>`，分摊到成功交付的报告上。缺少计量时保留空值。

---

## 环境陷阱（踩过的坑，别再踩）

### 端口取决于仓库所在路径

`dev-instance.mjs` 用 `/^e:\/agent\//i` 判断仓库是否在 `E:\AGENT\` 下，端口默认值因此不同：

| 位置 | Echo AI（后端 / 前端 / tentacle） | Echo OS（后端 / 前端 / tentacle） |
|---|---|---|
| `E:\AGENT\...` | 18310 / 13310 / 18765 | 18000 / 13000 / 28765 |
| 其他路径 | 8310 / 3310 / 8765 | 8000 / 3000 / 8765 |

覆盖用环境变量：`GATEWAY_PORT`、`FRONTEND_PORT`、`ECHO_TENTACLE_WS_PORT`（OS 另认 `ECHO_DEVICE_LINK_PORT`）、`ECHO_BACKEND_URL`、`ELECTRON_START_URL`（AI 前端另认 `PORT`）。三个端口必须互不相同，否则启动即报错。

### Windows 工具链

- Python 用 `.venv\Scripts\python.exe` 或 `uv run ...`。**PATH 上的 `python` 是 Windows Store 空壳**。
- 包管理器用 `pnpm.cmd`（或 `corepack pnpm`）。OS 侧锁定 `pnpm@10.26.2`。
- 本地密钥 `config.local.yaml`、`.env`、`.env.local` 已被 `.gitignore` 排除。

### 全量后端测试必须按文件隔离跑

在 Windows 上运行大批后端测试时，请优先使用隔离脚本。anyio portal / 线程耗尽会让 WebSocket 与 asyncio IOCP 事件循环在几千个用例后卡死，`pytest-timeout` 随即 `os._exit`，后面的结果全部丢失。

```bash
cd packages/echo-runtime
bash tools/run_tests_isolated.sh /tmp/perfile.log /tmp/perfile_errors.log
```

脚本已内置两个必需设置，别绕过：

- `CODEBUDDY_SAFE_DELETE_ENABLED=0` —— WorkBuddy 注入的 `sitecustomize.py` 会把 `os.remove` / `shutil.rmtree` 重定向到回收站；已消失的路径在 Windows 上回收站移动会 fail-closed 抛 `OSError`，于是几百个用例在 teardown 报错而 body 其实通过。症状是"N errors in 0.5s"——快得不可能是真跑。
- basetemp 默认 `C:/echo-iso`（可用 `ECHO_ISOLATED_BASETEMP` 覆盖），**必须在仓库外且路径够短**。仓库内 basetemp 会造成两类假失败：`project_root()` 从 cwd 上溯，导致 `data_dir` 指向真实仓库 `data/`；以及 260 字符 Windows 路径上限被超出。

### 运行中不要改脚本

编辑正在执行的 bash 脚本会导致 `f: unbound variable` 之类的诡异错误。

### 临时探针别放 `tools/lint/`

`untracked_source_check` 会红。放 `C:/echo-iso/probes/`。

---

## 已知债务与文档现状

**债务**

- `sensing/gateway/` 单目录仍承载 360+ 个 py 文件与大量路由实现（已清除跨子包反向 import 与 `exception_audit`/`mypy` 债务，结构收敛仍在持续推进）。
- `import_direction_check` 已将基线清空至 **0 条**，并在 `core`/`safety`/`memory`/`execution`/`adapters`/`tentacle` 基础上补充了 `protocol`、`workspace` 与 `projectos` 的分层边界。
- 全仓历史上留存较多宽泛捕获；`exception_audit` 核心路径静态基线已降至 **0 条**，新增沉默吞异常会被严格拦截。
- `docs/openapi-snapshot.json` 已与当前 FastAPI 路由同步（`openapi-types.ts` 由 `pnpm --filter @echo/ai-web run generate-types` 从 snapshot 生成）。

**子包文档**

- 各子包 README（[`packages/echo-runtime/README.md`](packages/echo-runtime/README.md)、[`apps/echo-ai-web/README.md`](apps/echo-ai-web/README.md)、[`apps/echo-os-desktop/README.md`](apps/echo-os-desktop/README.md)）已按当前 Monorepo 实际目录、端口与启动命令同步。

**仓库卫生**

- `dist-release/echo-ai-win-x64/` 下 5 个文件（NSIS 脚本、`Install-EchoAI.cmd/.ps1`、`SHA256SUMS.txt`、`latest-win.json`）被 git 跟踪，未被 `.gitignore` 覆盖。发布产物与代码版本可能脱钩。
- 两款应用独立发版。核对安装包时使用目标应用的 `package.json` 版本和对应的发布标签。

---

## 许可证

Apache-2.0，见 `packages/echo-runtime/LICENSE`。
