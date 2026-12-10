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
| `execution/` | 414 | 执行引擎，7 个后端适配器（codex / codebuddy / acp / dsh / gemini / antigravity / opencode） |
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
| 独立仓库 parity | `uv run python scripts/sync_standalone_repos.py --check` |

**发布 tag**：`ai-vX.Y.Z`（Echo AI）、`os-vX.Y.Z`（Echo OS）、`vX.Y.Z`（联合发布），`-preview.N` 标记预发布。

---

## 质量门禁

`packages/echo-runtime/tools/lint/` 下有 29 个 `.py`，`run_ci_gates.py` 暴露 27 个门禁名（`ruff_check` / `ruff_format` 走 ruff 本体）。CI 的 `--only` 列表跑其中 20 个。

**带 baseline 棘轮的门禁**（记录今日债务，只禁新增，修掉的条目报 STALE 提醒回收）：

| 门禁 | 当前债务条目 | 拦什么 |
|---|---|---|
| `god_file_check` | 前端 24 / 后端 0 | 超 1000 行的大文件继续增长 |
| `function_length_check` | 149 | 超长函数（**未进 CI**） |
| `raw_fetch_check` | 13 | 绕过统一 HTTP 客户端的裸 fetch（**未进 CI**） |
| `exception_audit` | 10 | 无理由的宽泛异常吞掉 |
| `orphan_module_baseline` | 6 | 无人引用的死模块 |
| `import_direction_check` | 1 | 跨包反向 import |
| `async_lock_check` / `feature_flag_consumption_check` / `sqlite_schema_check` | 各 1 | 异步锁、特性开关、SQLite schema |
| `async_blocking_check` / `inline_locale_check` / `mypy_baseline` | 0 | 异步阻塞调用、内联文案、类型错误 |

**其余门禁**：`untracked_source_check`、`root_hygiene`、`repo_url_check`、`invariant_check`、`fixture_visibility_check`、`skill_dedup_check`、`skill_cross_dir_check`、`protocol_method_drift`、`desktop_core_sync_check`、`count_tests`、`doc_claims_check`、`auth_actor_check`、`hardcoded_path_check`、`async_blocking_check`、`inline_locale_check`、`mypy_ratchet`。

**已知未进 CI 的门禁**：`function_length_check`、`inline_locale_check`、`raw_fetch_check`、`mypy_ratchet`，以及 `untracked_module_check`（存在于 `tools/lint/` 但未被任何 runner 调用）。写了不跑等于没有。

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

单进程跑不完 19,141 个用例。anyio portal / 线程耗尽会让 WebSocket 与 asyncio IOCP 事件循环在几千个用例后卡死，`pytest-timeout` 随即 `os._exit`，后面的结果全部丢失。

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

- `sensing/gateway/` 单目录 376 个 py 文件；全仓 595 个 `_` 前缀私有模块，多数是拆分残留而非设计。
- `import_direction_check` 的 docstring 明确写着"八个 runtime 子包近乎全连通，'分层'只存在于目录名，解开需要多人日"——所以策略是只阻止增长，不是假装干净。
- `except Exception` 全仓 2,021 处，bare `except` 6 处；`exception_audit` baseline 只 10 条，说明现有规则覆盖不到"宽泛捕获"这一类。
- `docs/openapi-snapshot.json` 已落后于实现（实测漂移 32 个新增端点，均有实现）。`openapi-types.ts`（57,910 行）是生成物，由 `pnpm generate-types` 从 snapshot 生成。

**文档死链（实测 MISS）**

- `packages/echo-runtime/README.md` 引用的 9 个路径全部不存在：`frontend/`、`docs/`、`QUICKSTART.md`、`docs/GOLDEN_PATH.md`、`docs/CONCEPTS.md`、`docs/guide/architecture.md`、`docs/RELEASING.md`、`README.en.md`、`scripts/`。它描述的还是合并前的独立仓库结构。
- `apps/echo-os-desktop/README.md` 引用的 `docs/ECHO_AGENT_INTEGRATION.md` 不存在，并要求"从 `frontend/` 执行"，实际目录是 `apps/echo-os-desktop/`。
- `apps/echo-ai-web/README.md` 写着 `frontend/`、`make frontend-*`、端口 3000/8000，均已不适用。

**仓库卫生**

- `dist-release/echo-ai-win-x64/` 下 5 个文件（NSIS 脚本、`Install-EchoAI.cmd/.ps1`、`SHA256SUMS.txt`、`latest-win.json`）被 git 跟踪，未被 `.gitignore` 覆盖。发布产物与代码版本可能脱钩。
- 版本号不一致：根 `0.3.0` / `echo-ai-web` `0.2.0` / `echo-os-desktop` `0.3.0` / `echo-runtime` README 写 `v0.2.0`。
- 提交历史 66 次、单一作者、git identity 未配置（`unknown <Administrator@DESKTOP-RBJANOE.dbad.com>`）。

---

## 许可证

Apache-2.0，见 `packages/echo-runtime/LICENSE`。
